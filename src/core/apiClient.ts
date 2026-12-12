import type { RespondRequest, StreamChunkEvent } from '../shared/types';

export interface ParsedCue {
  leadIn: string;
  bullets: string[];
  grounding: string[];
  raw: string;
}

/**
 * Incrementally parses the structured 3-section markdown teleprompter output
 * so the UI can highlight the immediate spoken lead-in while tokens stream in.
 */
export function parseTeleprompterMarkdown(raw: string): ParsedCue {
  const leadInLines: string[] = [];
  const bullets: string[] = [];
  const grounding: string[] = [];

  type Section = 'none' | 'lead' | 'bullets' | 'grounding';
  let section: Section = 'none';

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,4}\s*(立刻开口|直接接话|直接回答|Lead|Spoken)/i.test(line)) {
      section = 'lead';
      continue;
    }
    if (/^#{1,4}\s*(核心要点|要点|Key Points|Bullets)/i.test(line)) {
      section = 'bullets';
      continue;
    }
    if (/^#{1,4}\s*(资料|屏幕|依据|参考|Grounding|Reference)/i.test(line)) {
      section = 'grounding';
      continue;
    }

    if (section === 'lead') {
      leadInLines.push(line.replace(/^>\s*/, ''));
    } else if (section === 'bullets') {
      bullets.push(line.replace(/^[-*•]\s*/, ''));
    } else if (section === 'grounding') {
      grounding.push(line.replace(/^[-*•]\s*/, ''));
    }
  }

  return {
    leadIn: leadInLines.join(' ').trim(),
    bullets,
    grounding,
    raw,
  };
}

export interface ServerHealth {
  ok: boolean;
  hasServerApiKey: boolean;
  defaultModel: string;
}

export async function fetchServerHealth(): Promise<ServerHealth | null> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return null;
    return (await res.json()) as ServerHealth;
  } catch {
    return null;
  }
}

export async function streamTeleprompterCue(
  request: RespondRequest,
  onEvent: (event: StreamChunkEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    onEvent({ type: 'error', message: errText || `请求失败 (${res.status})` });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const block of events) {
      const line = block
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;
      try {
        const parsed = JSON.parse(line.slice(6)) as StreamChunkEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}
