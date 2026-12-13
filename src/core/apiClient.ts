import type { ModelId, RespondRequest, StreamChunkEvent } from '../shared/types';

export interface ParsedCue {
  leadIn: string;
  bullets: string[];
  grounding: string[];
  raw: string;
  /** True only when parsed sections cover all meaningful content without dropping the opening */
  isReliableStructured: boolean;
}

const LEAD_HEADING_RE =
  /^#{1,4}\s*(?:立刻开口|直接接话|直接回答|开场|开口|Opening|Direct\s*Reply|Direct\s*Answer|Spoken(?:\s*Lead-?In)?|Lead-?In|Answer|Reply)(?:\s*[:：\-—·]\s*(.+)|\s*)$/i;
const BULLETS_HEADING_RE =
  /^#{1,4}\s*(?:核心要点|要点|支撑要点|Key\s*Points|Bullets|Points|Takeaways|Supporting\s*Points)(?:\s*[:：\-—·]\s*(.+)|\s*)$/i;
const GROUNDING_HEADING_RE =
  /^#{1,4}\s*(?:资料\s*[/／&]\s*屏幕依据|资料依据|屏幕依据|依据|参考|来源|Grounding|Sources?|References?|Evidence|Basis)(?:\s*[:：\-—·]\s*(.+)|\s*)$/i;
const ANY_HEADING_RE = /^#{1,4}\s+\S/;

function pushInlineBody(target: string[], inlineText: string | undefined, isQuote: boolean): void {
  const cleaned = inlineText?.trim();
  if (!cleaned) return;
  target.push(isQuote ? cleaned.replace(/^>\s*/, '') : cleaned.replace(/^[-*•]\s*/, ''));
}

/**
 * Incrementally parses teleprompter markdown while guaranteeing zero dropped text:
 * - Recognizes common Chinese & English headings AND preserves same-line trailing content (e.g. `### Opening: No, ...`)
 * - Captures unheaded opening lines into `leadIn`
 * - Falls back to raw rendering if an unrecognized structure would hide content
 */
export function parseTeleprompterMarkdown(raw: string): ParsedCue {
  const leadInLines: string[] = [];
  const bullets: string[] = [];
  const grounding: string[] = [];
  let droppedOrUnknownHeading = false;

  type Section = 'preamble' | 'lead' | 'bullets' | 'grounding' | 'unknown';
  let section: Section = 'preamble';

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const leadMatch = LEAD_HEADING_RE.exec(line);
    if (leadMatch) {
      section = 'lead';
      pushInlineBody(leadInLines, leadMatch[1], true);
      continue;
    }

    const bulletMatch = BULLETS_HEADING_RE.exec(line);
    if (bulletMatch) {
      section = 'bullets';
      pushInlineBody(bullets, bulletMatch[1], false);
      continue;
    }

    const groundMatch = GROUNDING_HEADING_RE.exec(line);
    if (groundMatch) {
      section = 'grounding';
      pushInlineBody(grounding, groundMatch[1], false);
      continue;
    }

    if (ANY_HEADING_RE.test(line)) {
      // Unrecognized heading: mark fallback so nothing is silently omitted or misclassified
      section = 'unknown';
      droppedOrUnknownHeading = true;
      continue;
    }

    if (section === 'preamble' || section === 'lead') {
      leadInLines.push(line.replace(/^>\s*/, ''));
    } else if (section === 'bullets') {
      bullets.push(line.replace(/^[-*•]\s*/, ''));
    } else if (section === 'grounding') {
      grounding.push(line.replace(/^[-*•]\s*/, ''));
    } else {
      droppedOrUnknownHeading = true;
    }
  }

  const leadIn = leadInLines.join(' ').trim();
  const isReliableStructured = Boolean(leadIn) && !droppedOrUnknownHeading;

  return {
    leadIn,
    bullets,
    grounding,
    raw,
    isReliableStructured,
  };
}

export interface ServerHealth {
  ok: boolean;
  hasServerApiKey: boolean;
  hasServerDeepSeekKey?: boolean;
  defaultModel: ModelId;
  maxPayloadBytes?: number;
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

export interface WarmupResult {
  ok: boolean;
  latencyMs?: number;
  model?: string;
  error?: string;
}

export async function warmupModelConnection(
  model: ModelId,
  apiKey?: string,
): Promise<WarmupResult> {
  try {
    const res = await fetch('/api/warmup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, apiKey }),
    });
    const data = (await res.json().catch(() => null)) as WarmupResult | null;
    if (!data) {
      return { ok: false, error: `连接检测失败 (HTTP ${res.status})` };
    }
    return data;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : '无法连接到本地代理服务',
    };
  }
}

export function serializeAndMeasureRequest(request: RespondRequest): {
  bodyJson: string;
  byteLength: number;
} {
  const bodyJson = JSON.stringify(request);
  const byteLength = new TextEncoder().encode(bodyJson).length;
  return { bodyJson, byteLength };
}

async function extractErrorMessage(res: Response): Promise<string> {
  const contentType = res.headers.get('content-type') || '';
  const bodyText = await res.text().catch(() => '');

  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(bodyText) as { error?: string; message?: string };
      if (parsed.error) return parsed.error;
      if (parsed.message) return parsed.message;
    } catch {
      // fall through
    }
  }

  if (res.status === 413) {
    return '本次请求内容超过服务端 25 MiB 上限，请取消勾选部分大文件或减少截屏帧数后重试。';
  }

  const cleaned = bodyText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 180) : `请求失败 (HTTP ${res.status})`;
}

export async function streamTeleprompterCueJson(
  bodyJson: string,
  onEvent: (event: StreamChunkEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyJson,
    signal,
  });

  if (!res.ok || !res.body) {
    const msg = await extractErrorMessage(res);
    onEvent({ type: 'error', message: msg });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawTerminalEvent = false;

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
        if (parsed.type === 'done' || parsed.type === 'error') {
          sawTerminalEvent = true;
        }
        onEvent(parsed);
      } catch {
        // ignore malformed chunk
      }
    }
  }

  if (!sawTerminalEvent && !signal.aborted) {
    onEvent({
      type: 'error',
      message: '流式连接提前断开，未收到完整结束信号，请重试。',
    });
  }
}
