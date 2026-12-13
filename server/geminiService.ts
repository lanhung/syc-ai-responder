import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { normalizeThinkingLevel } from '../src/shared/models.js';
import type {
  ModelId,
  RespondRequest,
  StreamChunkEvent,
  ThinkingLevelOption,
} from '../src/shared/types.js';
import { buildMultimodalContents, buildSystemInstruction } from './promptBuilder.js';

function toSdkThinkingLevel(
  model: ModelId,
  requested: ThinkingLevelOption,
): ThinkingLevel {
  const effective = normalizeThinkingLevel(model, requested);
  switch (effective) {
    case 'MINIMAL':
      return ThinkingLevel.MINIMAL;
    case 'LOW':
      return ThinkingLevel.LOW;
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'HIGH':
      return ThinkingLevel.HIGH;
  }
}

export async function streamDemoResponse(
  req: RespondRequest,
  emit: (event: StreamChunkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  const thinkingLevel =
    req.model === 'deepseek-flash'
      ? 'OFF'
      : toSdkThinkingLevel(req.model, req.thinkingLevel);

  emit({
    type: 'meta',
    model: `${req.model} (演示排版)`,
    thinkingLevel,
    frameCount: 0,
    docCount: activeDocs.length,
    isDemo: true,
  });

  const lastLine = req.transcript[req.transcript.length - 1]?.text;
  const docNames = activeDocs.map((d) => d.name).slice(0, 2);

  // Pure layout-demonstration text: no fabricated performance claims or fake cached metrics
  const demoByMode: Record<RespondRequest['mode'], string> = {
    reply: [
      '### Opening',
      '> （演示排版）That 40% reduction covers batch inference only. I’d need to check the full pipeline before giving an end-to-end figure with preprocessing.',
      '',
      '### Key Points',
      '- **明确边界**：示例资料中的 40% 仅对应单批推理耗时，不含预处理阶段',
      '- **避免编造**：缺少端到端实测数据时，直接说明会后补充核对',
      '',
      '### Sources',
      docNames.length > 0
        ? `- 示例资料：**${docNames.join('、')}**（仅用于展示排版结构）`
        : '- 演示模式仅展示提词排版，填入真实 API Key 后将结合实时内容作答',
      lastLine ? `- 示例提问：${lastLine.slice(0, 64)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    deepen: [
      '### Opening',
      '> （演示排版）如果要看端到端收益，我们需要分别拆出预处理、推理和后处理三段耗时来对比。',
      '',
      '### Key Points',
      '- **当前已知**：单批推理阶段耗时下降 40%',
      '- **待核实项**：预处理占比与全链路 P95 延迟数据',
    ].join('\n'),
    question: [
      '### Opening',
      '> （演示排版）为了确保给你的数据口径一致，我先确认一下你这边最关注的验收口径：',
      '',
      '### Key Points',
      '- **吞吐还是延迟**：更看重单次端到端首字时间，还是批量总吞吐？',
      '- **测试环境**：是否需要按线上真实并发比例一起复测预处理阶段？',
    ].join('\n'),
    recap: [
      '### Opening',
      '> （演示排版）我快速对齐一下刚才确认的两件事：',
      '',
      '### Key Points',
      '- **已确认**：现有 40% 优化仅涵盖单批推理部分',
      '- **下一步**：会后补测含预处理的端到端耗时并同步结论',
    ].join('\n'),
  };

  const fullText = demoByMode[req.mode];
  await new Promise((r) => setTimeout(r, 180));
  if (signal?.aborted) return;

  const ttftMs = Date.now() - startedAt;
  const chunkSize = 10;
  for (let i = 0; i < fullText.length; i += chunkSize) {
    if (signal?.aborted) return;
    emit({ type: 'text', delta: fullText.slice(i, i + chunkSize) });
    await new Promise((r) => setTimeout(r, 18));
  }

  emit({
    type: 'done',
    totalMs: Date.now() - startedAt,
    ttftMs,
  });
}

export async function streamGeminiResponse(
  req: RespondRequest,
  serverApiKey: string | undefined,
  emit: (event: StreamChunkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const activeDocCount = req.prepDocs.filter((d) => d.enabled).length;
  const frameCount = req.screenFrames.length;

  const apiKey = req.apiKey?.trim() || serverApiKey?.trim();
  if (!apiKey) {
    emit({
      type: 'error',
      message:
        '未检测到 Gemini API Key。请在右上角「设置」中填入 API Key（或在 .env 中配置 GEMINI_API_KEY），也可在左侧载入演示体验排版。',
    });
    return;
  }

  const thinkingLevel = toSdkThinkingLevel(req.model, req.thinkingLevel);

  emit({
    type: 'meta',
    model: req.model,
    thinkingLevel,
    frameCount,
    docCount: activeDocCount,
    isDemo: false,
  });

  const ai = new GoogleGenAI({ apiKey });
  const systemInstruction = buildSystemInstruction(req);
  const contents = buildMultimodalContents(req);

  let ttftMs: number | null = null;
  let finishReason: string | undefined;
  let lastUsage:
    | { inputTokens?: number; outputTokens?: number; cachedTokens?: number }
    | undefined;

  try {
    const responseStream = await ai.models.generateContentStream({
      model: req.model,
      contents,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel,
        },
        maxOutputTokens: 2048,
        abortSignal: signal,
      },
    });

    for await (const chunk of responseStream) {
      if (signal?.aborted) break;

      const text = chunk.text;
      if (text) {
        if (ttftMs === null) {
          ttftMs = Date.now() - startedAt;
        }
        emit({ type: 'text', delta: text });
      }

      const candidateReason = chunk.candidates?.[0]?.finishReason;
      if (candidateReason) {
        finishReason = String(candidateReason);
      }

      if (chunk.usageMetadata) {
        lastUsage = {
          inputTokens: chunk.usageMetadata.promptTokenCount,
          outputTokens: chunk.usageMetadata.candidatesTokenCount,
          cachedTokens: chunk.usageMetadata.cachedContentTokenCount,
        };
      }
    }

    if (!signal?.aborted) {
      emit({
        type: 'done',
        totalMs: Date.now() - startedAt,
        ttftMs,
        finishReason,
        truncated: finishReason === 'MAX_TOKENS',
        usage: lastUsage,
      });
    }
  } catch (err: unknown) {
    if (signal?.aborted) return;
    const rawMsg = err instanceof Error ? err.message : String(err);
    let friendlyMsg = rawMsg;

    if (rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED')) {
      friendlyMsg = `权限不足（${req.model} 需要付费层 API Key）。可在设置中切换为 gemini-3.5-flash-lite 或 gemini-4-hydrogen。`;
    } else if (rawMsg.includes('401') || rawMsg.includes('API_KEY_INVALID')) {
      friendlyMsg = 'Gemini API Key 无效，请在右上角「设置」中重新检查。';
    } else if (rawMsg.includes('429')) {
      friendlyMsg = '请求频率触发限流（429），请稍等片刻或切换其他模型。';
    }

    emit({ type: 'error', message: friendlyMsg });
  }
}

export async function warmupGeminiConnection(
  model: ModelId,
  apiKey: string,
): Promise<{ ok: boolean; latencyMs: number; model: string; error?: string }> {
  const t0 = Date.now();
  try {
    const ai = new GoogleGenAI({ apiKey });
    const thinkingLevel = toSdkThinkingLevel(model, normalizeThinkingLevel(model, undefined));
    await ai.models.generateContent({
      model,
      contents: 'ok',
      config: {
        thinkingConfig: { thinkingLevel },
        maxOutputTokens: 8,
      },
    });
    return { ok: true, latencyMs: Date.now() - t0, model };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const error =
      raw.includes('401') || raw.includes('API_KEY_INVALID')
        ? 'Gemini API Key 无效'
        : raw.includes('403')
          ? `权限不足（${model} 可能需要付费层 Key）`
          : raw.slice(0, 160);
    return { ok: false, latencyMs: Date.now() - t0, model, error };
  }
}
