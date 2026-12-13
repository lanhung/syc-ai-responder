export type ModelId =
  | 'gemini-3.5-flash-lite'
  | 'deepseek-chat'
  | 'gemini-4-hydrogen'
  | 'gemini-4-neon';

export type ThinkingLevelOption = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export type PromptMode = 'reply' | 'deepen' | 'question' | 'recap';

export interface PrepDocument {
  id: string;
  name: string;
  mimeType: string;
  /** Plain text content for text/markdown/json/csv files or pasted notes */
  textContent?: string;
  /** Base64 payload (without data URL prefix) for native multimodal docs (PDF/images/Office) */
  base64Data?: string;
  sizeBytes: number;
  addedAt: number;
  enabled: boolean;
}

export interface TranscriptSegment {
  id: string;
  text: string;
  timestamp: number;
  source: 'mic' | 'manual' | 'demo';
  speaker?: string;
}

export interface ScreenFrame {
  id: string;
  timestamp: number;
  /** Base64 JPEG payload without data URL prefix */
  base64Jpeg: string;
  width: number;
  height: number;
  reason: 'interval' | 'change' | 'trigger';
}

export interface RespondRequest {
  apiKey?: string;
  model: ModelId;
  thinkingLevel: ThinkingLevelOption;
  mode: PromptMode;
  demoMode?: boolean;
  /** User's role / meeting goal context */
  userRole?: string;
  /** Preferred reply language: auto | zh | en */
  replyLanguage?: 'auto' | 'zh' | 'en';
  /** Pre-loaded meeting materials (enabled docs only; placed first for implicit prefix caching) */
  prepDocs: PrepDocument[];
  /** Recent rolling conversation transcript */
  transcript: TranscriptSegment[];
  /** Optional custom quick focus instruction */
  customFocus?: string;
  /** Optional rolling / snapshot screen frames from active shared display */
  screenFrames: ScreenFrame[];
}

export type StreamChunkEvent =
  | {
      type: 'meta';
      model: string;
      thinkingLevel: string;
      frameCount: number;
      docCount: number;
      isDemo: boolean;
      note?: string;
    }
  | { type: 'text'; delta: string }
  | {
      type: 'done';
      totalMs: number;
      ttftMs: number | null;
      usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
    }
  | { type: 'error'; message: string };
