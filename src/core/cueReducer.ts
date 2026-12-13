import type { PromptMode } from '../shared/types';

export type CueStatus = 'streaming' | 'done' | 'aborted' | 'error' | 'empty';

export interface CueRecord {
  id: string;
  createdAt: number;
  mode: PromptMode;
  status: CueStatus;
  text: string;
  errorMessage?: string;
  note?: string;
  truncated?: boolean;
  model: string;
  thinkingLevel: string;
  /** End-to-end browser-measured TTFT starting from button/key press */
  ttftMs: number | null;
  /** End-to-end browser-measured total duration starting from button/key press */
  totalMs: number | null;
  frameCount: number;
  docCount: number;
  isDemo: boolean;
  usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
}

export interface CueState {
  history: CueRecord[];
  activeCueId: string | null;
  isStreaming: boolean;
}

export const INITIAL_CUE_STATE: CueState = {
  history: [],
  activeCueId: null,
  isStreaming: false,
};

export type CueAction =
  | { type: 'START'; cue: CueRecord }
  | {
      type: 'META';
      id: string;
      model: string;
      thinkingLevel: string;
      frameCount: number;
      docCount: number;
      isDemo: boolean;
      note?: string;
    }
  | { type: 'DELTA'; id: string; delta: string; ttftMs: number | null }
  | {
      type: 'DONE';
      id: string;
      totalMs: number;
      ttftMs: number | null;
      truncated?: boolean;
      usage?: { inputTokens?: number; outputTokens?: number; cachedTokens?: number };
    }
  | { type: 'ABORT'; id?: string }
  | { type: 'ERROR'; id: string; message: string }
  | { type: 'SELECT'; id: string }
  | { type: 'CLEAR_DEMO' };

function finalizeActiveStreaming(list: CueRecord[], targetId?: string): CueRecord[] {
  const next: CueRecord[] = [];
  for (const item of list) {
    const matches = targetId ? item.id === targetId : item.status === 'streaming';
    if (matches && item.status === 'streaming') {
      if (item.text.trim()) {
        next.push({ ...item, status: 'aborted' });
      }
      // Empty canceled placeholder is dropped
    } else {
      next.push(item);
    }
  }
  return next;
}

export function cueReducer(state: CueState, action: CueAction): CueState {
  switch (action.type) {
    case 'START': {
      // Mark any prior partial streaming item as aborted and drop empty placeholders
      const cleaned = finalizeActiveStreaming(state.history);
      return {
        history: [action.cue, ...cleaned].slice(0, 20),
        activeCueId: action.cue.id,
        isStreaming: true,
      };
    }

    case 'META':
      return {
        ...state,
        history: state.history.map((item) =>
          item.id === action.id
            ? {
                ...item,
                model: action.model,
                thinkingLevel: action.thinkingLevel,
                frameCount: action.frameCount,
                docCount: action.docCount,
                isDemo: action.isDemo,
                note: action.note || item.note,
              }
            : item,
        ),
      };

    case 'DELTA':
      return {
        ...state,
        history: state.history.map((item) =>
          item.id === action.id
            ? {
                ...item,
                text: item.text + action.delta,
                ttftMs: item.ttftMs ?? action.ttftMs,
              }
            : item,
        ),
      };

    case 'DONE':
      return {
        ...state,
        isStreaming: false,
        history: state.history.map((item) =>
          item.id === action.id
            ? {
                ...item,
                status: item.text.trim() ? 'done' : 'empty',
                ttftMs: action.ttftMs ?? item.ttftMs,
                totalMs: action.totalMs,
                truncated: Boolean(action.truncated),
                usage: action.usage,
              }
            : item,
        ),
      };

    case 'ABORT': {
      const nextHistory = finalizeActiveStreaming(state.history, action.id);
      const activeStillExists = nextHistory.some((c) => c.id === state.activeCueId);
      return {
        history: nextHistory,
        activeCueId: activeStillExists ? state.activeCueId : nextHistory[0]?.id ?? null,
        isStreaming: false,
      };
    }

    case 'ERROR': {
      const target = state.history.find((i) => i.id === action.id);
      if (!target) {
        return { ...state, isStreaming: false };
      }

      // If no meaningful text arrived and we have a prior valid cue, preserve the prior cue
      if (!target.text.trim()) {
        const others = state.history.filter((i) => i.id !== action.id);
        if (others.length > 0) {
          return {
            history: others,
            activeCueId: others[0].id,
            isStreaming: false,
          };
        }
        return {
          ...state,
          isStreaming: false,
          history: state.history.map((i) =>
            i.id === action.id
              ? { ...i, status: 'error', errorMessage: action.message }
              : i,
          ),
        };
      }

      // Partial text arrived before error: preserve text and mark incomplete
      return {
        ...state,
        isStreaming: false,
        history: state.history.map((i) =>
          i.id === action.id
            ? { ...i, status: 'aborted', errorMessage: action.message }
            : i,
        ),
      };
    }

    case 'SELECT':
      return { ...state, activeCueId: action.id };

    case 'CLEAR_DEMO': {
      const nextHistory = state.history.filter((c) => !c.isDemo);
      const activeStillExists = nextHistory.some((c) => c.id === state.activeCueId);
      return {
        history: nextHistory,
        activeCueId: activeStillExists ? state.activeCueId : nextHistory[0]?.id ?? null,
        isStreaming: false,
      };
    }
  }
}
