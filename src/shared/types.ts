import type { ModelId, ThinkingLevelOption } from './models.js';

export type { ModelId, ModelProvider, ModelSpec, ThinkingLevelOption } from './models.js';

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
  /** Pre-loaded meeting materials (already filtered by client to enabled & compatible docs) */
  prepDocs: PrepDocument[];
  /** Recent rolling conversation transcript */
  transcript: TranscriptSegment[];
  /** Optional custom quick focus instruction */
  customFocus?: string;
  /** Optional active screen frames (only sent for multimodal models while sharing is live) */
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
      truncated?: boolean;
      finishReason?: string;
      usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
    }
  | { type: 'error'; message: string };
