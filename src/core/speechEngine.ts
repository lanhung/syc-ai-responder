export type SpeechLanguage = 'zh-CN' | 'en-US';
export type SpeechStatus = 'idle' | 'starting' | 'listening';

export interface SpeechEngineCallbacks {
  onFinalSegment: (text: string) => void;
  onInterimText: (text: string) => void;
  onStateChange: (status: SpeechStatus, error?: string) => void;
}

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
}

export interface SpeechRecognitionInstance {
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

export type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

const MAX_CONSECUTIVE_ERRORS = 3;
const RETRY_DELAYS_MS = [450, 900, 1600];

function getDefaultSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/**
 * Single-session browser SpeechRecognition wrapper.
 * - Uses a monotonic sessionId to guarantee zero overlapping recognitions or late writes after stop().
 * - Intentionally omits secondary getUserMedia/AudioContext volume capture so only one audio path is held.
 */
export class SpeechEngine {
  private recognition: SpeechRecognitionInstance | null = null;
  private status: SpeechStatus = 'idle';
  private sessionId = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveErrors = 0;
  private language: SpeechLanguage = 'zh-CN';
  private callbacks: SpeechEngineCallbacks;
  private ctorProvider: () => SpeechRecognitionCtor | null;

  constructor(
    callbacks: SpeechEngineCallbacks,
    ctorProvider: () => SpeechRecognitionCtor | null = getDefaultSpeechRecognitionCtor,
  ) {
    this.callbacks = callbacks;
    this.ctorProvider = ctorProvider;
  }

  public static isSupported(): boolean {
    return Boolean(getDefaultSpeechRecognitionCtor());
  }

  public getStatus(): SpeechStatus {
    return this.status;
  }

  public setLanguage(lang: SpeechLanguage): void {
    this.language = lang;
    if (this.status === 'listening' && this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // onend will restart with the new language under the same sessionId
      }
    }
  }

  public start(): boolean {
    // Guard against duplicate start clicks while already starting or listening
    if (this.status !== 'idle') {
      return true;
    }

    const Ctor = this.ctorProvider();
    if (!Ctor) {
      this.callbacks.onStateChange(
        'idle',
        '当前浏览器不支持 Web Speech 麦克风转写（建议使用桌面 Chrome / Edge），可使用下方手动补录框输入对话。',
      );
      return false;
    }

    const mySession = ++this.sessionId;
    this.consecutiveErrors = 0;
    this.status = 'starting';
    this.callbacks.onStateChange('starting');

    return this.spawnRecognition(Ctor, mySession);
  }

  public stop(errorMessage?: string): void {
    this.sessionId += 1;
    this.status = 'idle';
    this.clearRestartTimer();
    this.teardownRecognition();
    this.callbacks.onInterimText('');
    this.callbacks.onStateChange('idle', errorMessage);
  }

  private clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private teardownRecognition(): void {
    const rec = this.recognition;
    this.recognition = null;
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.stop();
    } catch {
      // ignore stop errors on already-ended instances
    }
  }

  private spawnRecognition(Ctor: SpeechRecognitionCtor, mySession: number): boolean {
    if (mySession !== this.sessionId) return false;
    this.teardownRecognition();

    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = this.language;

      rec.onstart = () => {
        if (mySession !== this.sessionId) return;
        this.status = 'listening';
        this.callbacks.onStateChange('listening');
      };

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        if (mySession !== this.sessionId) return;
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
        if (mySession !== this.sessionId) return;
        const code = event.error;

        if (code === 'not-allowed' || code === 'service-not-allowed') {
          this.stop('麦克风或浏览器语音服务权限被拒绝，请允许权限后重试，或直接使用下方手动补录。');
          return;
        }

        if (code === 'audio-capture') {
          this.stop('未检测到可用麦克风设备，请检查输入源或直接使用下方手动补录。');
          return;
        }

        if (code === 'no-speech') {
          return;
        }

        this.consecutiveErrors += 1;
        if (this.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          const msg =
            code === 'network'
              ? '浏览器语音识别服务连接持续失败（network），已自动停止重试。请检查网络，或改用下方手动补录。'
              : `语音识别连续异常（${code}），已停止自动重试。可改用下方手动补录。`;
          this.stop(msg);
        } else {
          this.status = 'starting';
          this.callbacks.onStateChange('starting');
        }
      };

      rec.onend = () => {
        if (mySession !== this.sessionId) return;
        this.callbacks.onInterimText('');
        this.teardownRecognition();

        const delayMs =
          this.consecutiveErrors > 0
            ? RETRY_DELAYS_MS[Math.min(this.consecutiveErrors - 1, RETRY_DELAYS_MS.length - 1)]
            : 300;

        this.clearRestartTimer();
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          if (mySession !== this.sessionId) return;
          const NextCtor = this.ctorProvider();
          if (NextCtor) {
            this.spawnRecognition(NextCtor, mySession);
          } else {
            this.stop();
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
}
