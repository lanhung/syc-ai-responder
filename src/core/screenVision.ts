import type { ScreenFrame } from '../shared/types';

export interface ScreenVisionCallbacks {
  onFrameCaptured: (frame: ScreenFrame) => void;
  onStateChange: (active: boolean, error?: string) => void;
}

export interface ScreenVisionOptions {
  /** Sampling interval in ms when auto-sampling is enabled */
  intervalMs: number;
  /** Maximum width for compressed JPEG frames */
  maxWidth: number;
  /** JPEG quality (0.1 - 0.95) */
  jpegQuality: number;
  /** Mean pixel diff threshold (0..255) to skip identical static frames */
  changeThreshold: number;
}

const DEFAULT_OPTIONS: ScreenVisionOptions = {
  intervalMs: 4500,
  maxWidth: 1024,
  jpegQuality: 0.72,
  changeThreshold: 4.5,
};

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
    return Boolean(this.stream && this.stream.active);
  }

  public updateOptions(partial: Partial<ScreenVisionOptions>): void {
    const prevInterval = this.options.intervalMs;
    this.options = { ...this.options, ...partial };
    if (this.isActive() && partial.intervalMs !== undefined && partial.intervalMs !== prevInterval) {
      this.resetInterval();
    }
  }

  public async start(): Promise<boolean> {
    if (!ScreenVisionEngine.isSupported()) {
      this.callbacks.onStateChange(false, '当前浏览器不支持屏幕共享视觉捕获（getDisplayMedia）。');
      return false;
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
      // Capture initial frame immediately once video metadata is ready
      window.setTimeout(() => {
        this.captureFrame('interval', true);
      }, 250);
      this.resetInterval();
      return true;
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? undefined // user canceled picker
          : err instanceof Error
            ? err.message
            : '无法启动屏幕视觉捕获';
      this.stop();
      this.callbacks.onStateChange(false, msg);
      return false;
    }
  }

  public stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.prevSignature = null;
    this.callbacks.onStateChange(false);
  }

  /**
   * Forces a fresh frame capture (e.g. right when the user presses the trigger button).
   */
  public captureFrame(
    reason: ScreenFrame['reason'] = 'trigger',
    force = false,
  ): ScreenFrame | null {
    if (!this.videoEl || !this.captureCanvas || !this.diffCanvas) return null;
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (!vw || !vh) return null;

    // 1. Check perceptual change unless forced
    const diffCtx = this.diffCanvas.getContext('2d', { willReadFrequently: true });
    if (!diffCtx) return null;
    diffCtx.drawImage(this.videoEl, 0, 0, 32, 18);
    const smallData = diffCtx.getImageData(0, 0, 32, 18).data;
    const signature = new Uint8Array(32 * 18);
    for (let i = 0, p = 0; i < signature.length; i++, p += 4) {
      signature[i] = (smallData[p] * 77 + smallData[p + 1] * 150 + smallData[p + 2] * 29) >> 8;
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

    // 2. Render compressed JPEG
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
    if (this.options.intervalMs <= 0) return; // "on-trigger only" mode
    this.timerId = window.setInterval(() => {
      if (this.isActive()) {
        this.captureFrame('interval', false);
      }
    }, this.options.intervalMs);
  }
}
