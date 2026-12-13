import type { RespondRequest, StreamChunkEvent } from '../src/shared/types.js';
import { buildSystemInstruction, buildTextOnlyUserPrompt } from './promptBuilder.js';

export async function streamDeepSeekResponse(
  req: RespondRequest,
  serverApiKey: string | undefined,
  emit: (event: StreamChunkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  const apiKey = req.apiKey?.trim() || serverApiKey?.trim();

  if (!apiKey) {
    emit({
      type: 'error',
      message:
        '未检测到 DeepSeek API Key。请在右上角「设置」中填入 DeepSeek Key（或在 .env 中配置 DEEPSEEK_API_KEY）。',
    });
    return;
  }

  const { prompt, skippedBinaryCount } = buildTextOnlyUserPrompt(req);
  const skippedParts: string[] = [];
  if (req.screenFrames.length > 0) skippedParts.push(`${req.screenFrames.length} 帧截屏`);
  if (skippedBinaryCount > 0) skippedParts.push(`${skippedBinaryCount} 份非文本附件`);

  emit({
    type: 'meta',
    model: 'deepseek-chat',
    thinkingLevel: 'OFF',
    frameCount: 0,
    docCount: activeDocs.length - skippedBinaryCount,
    isDemo: false,
    note:
      skippedParts.length > 0
        ? `DeepSeek Chat 为纯文本极速引擎，本次已跳过 ${skippedParts.join('、')}（需看图/PDF 请切换 Gemini）。`
        : undefined,
  });

  let ttftMs: number | null = null;
  let usage:
    | { inputTokens?: number; outputTokens?: number; cachedTokens?: number }
    | undefined;

  try {
    const response = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: 1024,
        messages: [
          { role: 'system', content: buildSystemInstruction(req) },
          { role: 'user', content: prompt },
        ],
      }),
      signal,
    });

    if (!response.ok || !response.body) {
      const errBody = await response.text().catch(() => '');
      let msg = `DeepSeek 请求失败 (HTTP ${response.status})`;
      if (response.status === 401) {
        msg = 'DeepSeek API Key 无效或已失效，请在「设置」中检查。';
      } else if (response.status === 402) {
        msg = 'DeepSeek 账户余额不足（HTTP 402）。';
      } else if (response.status === 429) {
        msg = 'DeepSeek 请求频率触发限流（429），请稍后重试。';
      } else if (errBody) {
        msg = `${msg}：${errBody.slice(0, 180)}`;
      }
      emit({ type: 'error', message: msg });
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done || signal?.aborted) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data: ')) continue;
        const data = line.slice(6).trim();
        if (data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              prompt_cache_hit_tokens?: number;
            };
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            if (ttftMs === null) ttftMs = Date.now() - startedAt;
            emit({ type: 'text', delta });
          }
          if (parsed.usage) {
            usage = {
              inputTokens: parsed.usage.prompt_tokens,
              outputTokens: parsed.usage.completion_tokens,
              cachedTokens: parsed.usage.prompt_cache_hit_tokens,
            };
          }
        } catch {
          // ignore malformed SSE line
        }
      }
    }

    if (!signal?.aborted) {
      emit({
        type: 'done',
        totalMs: Date.now() - startedAt,
        ttftMs,
        usage,
      });
    }
  } catch (err) {
    if (signal?.aborted) return;
    emit({
      type: 'error',
      message: err instanceof Error ? err.message : 'DeepSeek 流式连接失败',
    });
  }
}
