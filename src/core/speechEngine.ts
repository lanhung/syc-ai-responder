export type SpeechLanguage = 'zh-CN' | 'en-US';

export interface SpeechEngineCallbacks {
  onFinalSegment: (text: string) => void;
  onInterimText: (text: string) => void;
  onAudioLevel: (level: number) => void; // 0..1
  onStateChange: (listening: boolean, error?: string) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

const MAX_CONSECUTIVE_ERRORS = 3;
const RETRY_DELAYS_MS = [450, 900, 1600];

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export class SpeechEngine {
  private recognition: SpeechRecognitionInstance | null = null;
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private levelRafId: number | null = null;
  private shouldRun = false;
  private restartTimer: number | null = null;
  private consecutiveErrors = 0;
  private lastFatalError: string | null = null;
  private language: SpeechLanguage = 'zh-CN';
  private callbacks: SpeechEngineCallbacks;

  constructor(callbacks: SpeechEngineCallbacks) {
    this.callbacks = callbacks;
  }

  public static isSupported(): boolean {
    return typeof window !== 'undefined' && Boolean(getSpeechRecognitionCtor());
  }

  public setLanguage(lang: SpeechLanguage): void {
    this.language = lang;
    if (this.shouldRun) {
      this.restartRecognition();
    }
  }

  public async start(): Promise<boolean> {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      this.callbacks.onStateChange(
        false,
        '当前浏览器不支持 Web Speech 麦克风转写（建议使用桌面 Chrome / Edge），可使用下方手动补录框输入对话。',
      );
      return false;
    }

    this.shouldRun = true;
    this.consecutiveErrors = 0;
    this.lastFatalError = null;

    // Best-effort Web Audio level meter
    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.audioContext = new AudioContext();
      const source = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);
      this.startLevelLoop();
    } catch {
      // Recognition itself will surface permission error if mic is blocked
    }

    return this.startRecognition(Ctor);
  }

  public stop(errorMessage?: string): void {
    this.shouldRun = false;
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.recognition) {
      try {
        this.recognition.onstart = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    if (this.levelRafId !== null) {
      cancelAnimationFrame(this.levelRafId);
      this.levelRafId = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioContext) {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
    this.callbacks.onInterimText('');
    this.callbacks.onAudioLevel(0);
    this.callbacks.onStateChange(false, errorMessage);
  }

  private startRecognition(Ctor: SpeechRecognitionCtor): boolean {
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = this.language;

      rec.onstart = () => {
        if (!this.shouldRun) return;
        this.callbacks.onStateChange(true);
      };

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        this.consecutiveErrors = 0;
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript?.trim() || '';
          if (!text) continue;
          if (res.isFinal) {
            this.callbacks.onFinalSegment(text);
          } else {
            interim += (interim ? ' ' : '') + text;
          }
        }
        this.callbacks.onInterimText(interim);
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        const code = event.error;

        if (code === 'not-allowed' || code === 'service-not-allowed') {
          this.lastFatalError = '麦克风或浏览器语音服务权限被拒绝，请允许权限后重试，或直接使用下方手动补录。';
          this.stop(this.lastFatalError);
          return;
        }

        if (code === 'audio-capture') {
          this.lastFatalError = '未检测到可用麦克风设备，请检查输入源或直接使用下方手动补录。';
          this.stop(this.lastFatalError);
          return;
        }

        if (code === 'no-speech') {
          // Normal silence timeout; let onend reconnect quietly
          return;
        }

        // Network or unknown service errors: count consecutive failures and stop retrying after threshold
        this.consecutiveErrors += 1;
        if (this.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          this.lastFatalError =
            code === 'network'
              ? '浏览器语音识别服务连接持续失败（network），已自动停止重试。请检查网络，或直接用下方手动补录框输入对方问题。'
              : `语音识别连续异常（${code}），已停止自动重试。可改用下方手动补录。`;
          this.stop(this.lastFatalError);
        } else {
          // Immediately reflect disconnected state while backing off
          this.callbacks.onStateChange(false);
        }
      };

      rec.onend = () => {
        this.callbacks.onInterimText('');
        if (!this.shouldRun) return;

        const delayMs =
          this.consecutiveErrors > 0
            ? RETRY_DELAYS_MS[Math.min(this.consecutiveErrors - 1, RETRY_DELAYS_MS.length - 1)]
            : 300;

        this.restartTimer = window.setTimeout(() => {
          this.restartTimer = null;
          if (!this.shouldRun) return;
          const NextCtor = getSpeechRecognitionCtor();
          if (NextCtor) {
            this.startRecognition(NextCtor);
          }
        }, delayMs);
      };

      this.recognition = rec;
      rec.start();
      return true;
    } catch (err) {
      this.stop(err instanceof Error ? err.message : '无法启动麦克风语音转写');
      return false;
    }
  }

  private restartRecognition(): void {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // onend will restart with new language
      }
    }
  }

  private startLevelLoop(): void {
    if (!this.analyser) return;
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    const tick = () => {
      if (!this.analyser || !this.shouldRun) return;
      this.analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i++) {
        const normalized = (data[i] - 128) / 128;
        sumSq += normalized * normalized;
      }
      const rms = Math.sqrt(sumSq / data.length);
      const scaled = Math.min(1, rms * 3.8);
      this.callbacks.onAudioLevel(scaled);
      this.levelRafId = requestAnimationFrame(tick);
    };
    this.levelRafId = requestAnimationFrame(tick);
  }
}
