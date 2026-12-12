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
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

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
        '当前浏览器不支持 Web Speech 实时转写（建议使用桌面 Chrome / Edge），你仍可使用下方手动输入或「模拟会议」测试。',
      );
      return false;
    }

    this.shouldRun = true;

    // Start microphone volume meter via Web Audio API (best-effort)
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
      // Even if volume meter fails, speech recognition may still request mic or surface permission error
    }

    return this.startRecognition(Ctor);
  }

  public stop(): void {
    this.shouldRun = false;
    if (this.restartTimer !== null) {
      window.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (this.recognition) {
      try {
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
    this.callbacks.onStateChange(false);
  }

  private startRecognition(Ctor: SpeechRecognitionCtor): boolean {
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = this.language;

      rec.onresult = (event: SpeechRecognitionEventLike) => {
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
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          this.stop();
          this.callbacks.onStateChange(
            false,
            '麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问。',
          );
          return;
        }
        // 'no-speech' and 'network' are transient; onend will smoothly reconnect
      };

      rec.onend = () => {
        this.callbacks.onInterimText('');
        if (this.shouldRun) {
          this.restartTimer = window.setTimeout(() => {
            if (this.shouldRun) {
              const NextCtor = getSpeechRecognitionCtor();
              if (NextCtor) this.startRecognition(NextCtor);
            }
          }, 220);
        }
      };

      this.recognition = rec;
      rec.start();
      this.callbacks.onStateChange(true);
      return true;
    } catch (err) {
      this.stop();
      this.callbacks.onStateChange(
        false,
        err instanceof Error ? err.message : '无法启动语音识别引擎',
      );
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
