import type { ScreenFrame } from '../shared/types';

export interface ScreenVisionCallbacks {
  onFrameCaptured: (frame: ScreenFrame) => void;
  onStateChange: (active: boolean, error?: string) => void;
}

export interface ScreenVisionOptions {
  /** Sampling interval in ms when auto-sampling is enabled; 0 means capture on trigger only */
  intervalMs: number;
  /** Maximum width for compressed JPEG frames */
  maxWidth: number;
  /** JPEG quality (0.1 - 0.95) */
  jpegQuality: number;
  /** Mean pixel diff threshold (0..255) to skip identical static frames */
  changeThreshold: number;
}

const DEFAULT_OPTIONS: ScreenVisionOptions = {
  intervalMs: 5000,
  maxWidth: 1024,
  jpegQuality: 0.72,
  changeThreshold: 4.5,
};

/**
 * Deduplicates frames by exact JPEG payload while keeping the most recent occurrence
 * of each unique frame, then caps to `maxFrames` (default 1).
 */
export function dedupeScreenFrames(
  frames: ScreenFrame[],
  maxFrames: number,
): ScreenFrame[] {
  if (frames.length === 0 || maxFrames <= 0) return [];
  const seen = new Set<string>();
  const reversedUnique: ScreenFrame[] = [];

  for (let i = frames.length - 1; i >= 0; i -= 1) {
    const frame = frames[i];
    if (!frame.base64Jpeg || seen.has(frame.base64Jpeg)) continue;
    seen.add(frame.base64Jpeg);
    reversedUnique.push(frame);
    if (reversedUnique.length >= maxFrames) break;
  }

  return reversedUnique.reverse();
}

/**
 * Captures shared screen / meeting window frames into the unified multimodal stream.
 * Uses fast 32x18 grayscale diffing so static slides don't waste tokens.
 */
export class ScreenVisionEngine {
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private captureCanvas: HTMLCanvasElement | null = null;
  private diffCanvas: HTMLCanvasElement | null = null;
  private prevSignature: Uint8Array | null = null;
  private timerId: number | null = null;
  private initialTimerId: number | null = null;
  private options: ScreenVisionOptions;
  private callbacks: ScreenVisionCallbacks;

  constructor(
    callbacks: ScreenVisionCallbacks,
    options?: Partial<ScreenVisionOptions>,
  ) {
    this.callbacks = callbacks;
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  public static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getDisplayMedia)
    );
  }

  public isActive(): boolean {
    if (!this.stream || !this.stream.active) return false;
    const tracks = this.stream.getVideoTracks();
    return tracks.length > 0 && tracks.some((t) => t.readyState === 'live');
  }

  public updateOptions(partial: Partial<ScreenVisionOptions>): void {
    const prevInterval = this.options.intervalMs;
    this.options = { ...this.options, ...partial };
    if (
      this.isActive() &&
      partial.intervalMs !== undefined &&
      partial.intervalMs !== prevInterval
    ) {
      this.resetInterval();
    }
  }

  public async start(): Promise<boolean> {
    if (!ScreenVisionEngine.isSupported()) {
      this.callbacks.onStateChange(
        false,
        '当前浏览器不支持屏幕共享视觉捕获（getDisplayMedia）。',
      );
      return false;
    }

    // Ensure any previous session is completely torn down first
    if (this.stream) {
      this.stop();
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 2, max: 5 },
          width: { ideal: 1280 },
        },
        audio: false,
      });

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();

      this.stream = stream;
      this.videoEl = video;
      this.captureCanvas = document.createElement('canvas');
      this.diffCanvas = document.createElement('canvas');
      this.diffCanvas.width = 32;
      this.diffCanvas.height = 18;
      this.prevSignature = null;

      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => {
          this.stop();
        };
      }

      this.callbacks.onStateChange(true);

      // Only pre-capture a frame when periodic auto-sampling is enabled.
      // When intervalMs === 0 ("capture on trigger only"), stay at 0 frames until triggered.
      if (this.options.intervalMs > 0) {
        this.initialTimerId = window.setTimeout(() => {
          this.initialTimerId = null;
          if (this.isActive()) {
            this.captureFrame('interval', true);
          }
        }, 250);
      }

      this.resetInterval();
      return true;
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? undefined
          : err instanceof Error
            ? err.message
            : '无法启动屏幕视觉捕获';
      this.stop();
      this.callbacks.onStateChange(false, msg);
      return false;
    }
  }

  public stop(): void {
    if (this.initialTimerId !== null) {
      window.clearTimeout(this.initialTimerId);
      this.initialTimerId = null;
    }
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.prevSignature = null;
    this.callbacks.onStateChange(false);
  }

  public captureFrame(
    reason: ScreenFrame['reason'] = 'trigger',
    force = false,
  ): ScreenFrame | null {
    if (!this.isActive() || !this.videoEl || !this.captureCanvas || !this.diffCanvas) {
      return null;
    }
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return null;

    const diffCtx = this.diffCanvas.getContext('2d', { willReadFrequently: true });
    if (!diffCtx) return null;
    diffCtx.drawImage(this.videoEl, 0, 0, 32, 18);
    const smallData = diffCtx.getImageData(0, 0, 32, 18).data;
    const signature = new Uint8Array(32 * 18);
    for (let i = 0, p = 0; i < signature.length; i++, p += 4) {
      signature[i] =
        (smallData[p] * 77 + smallData[p + 1] * 150 + smallData[p + 2] * 29) >> 8;
    }

    let changed = true;
    if (!force && this.prevSignature) {
      let totalDiff = 0;
      for (let i = 0; i < signature.length; i++) {
        totalDiff += Math.abs(signature[i] - this.prevSignature[i]);
      }
      const meanDiff = totalDiff / signature.length;
      changed = meanDiff >= this.options.changeThreshold;
    }

    if (!changed) return null;
    this.prevSignature = signature;

    const scale = Math.min(1, this.options.maxWidth / vw);
    const outW = Math.round(vw * scale);
    const outH = Math.round(vh * scale);
    this.captureCanvas.width = outW;
    this.captureCanvas.height = outH;

    const ctx = this.captureCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(this.videoEl, 0, 0, outW, outH);

    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', this.options.jpegQuality);
    const base64Jpeg = dataUrl.replace(/^data:image\/jpeg;base64,/, '');

    const frame: ScreenFrame = {
      id: `frame-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      base64Jpeg,
      width: outW,
      height: outH,
      reason: reason === 'interval' && !force ? 'change' : reason,
    };

    this.callbacks.onFrameCaptured(frame);
    return frame;
  }

  private resetInterval(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.options.intervalMs <= 0) return;
    this.timerId = window.setInterval(() => {
      if (this.isActive()) {
        this.captureFrame('interval', false);
      }
    }, this.options.intervalMs);
  }
}
