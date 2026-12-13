import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  ModelId,
  RespondRequest,
  StreamChunkEvent,
  ThinkingLevelOption,
} from '../src/shared/types.js';
import { buildMultimodalContents, buildSystemInstruction } from './promptBuilder.js';

function resolveThinkingLevel(
  model: ModelId,
  requested: ThinkingLevelOption,
): ThinkingLevel {
  // Gemini 4 models (Neon / Hydrogen) reject MINIMAL with HTTP 400; clamp to LOW.
  const isGemini4 = model.startsWith('gemini-4');
  const effective: ThinkingLevelOption =
    isGemini4 && requested === 'MINIMAL' ? 'LOW' : requested;

  switch (effective) {
    case 'MINIMAL':
      return ThinkingLevel.MINIMAL;
    case 'LOW':
      return ThinkingLevel.LOW;
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'HIGH':
      return ThinkingLevel.HIGH;
    default:
      return isGemini4 ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
  }
}

export async function streamDemoResponse(
  req: RespondRequest,
  emit: (event: StreamChunkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const startedAt = Date.now();
  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  const frameCount = req.screenFrames.length;
  const thinkingLevel =
    req.model === 'deepseek-chat'
      ? 'OFF'
      : resolveThinkingLevel(req.model, req.thinkingLevel);

  emit({
    type: 'meta',
    model: `${req.model} (演示排版)`,
    thinkingLevel,
    frameCount,
    docCount: activeDocs.length,
    isDemo: true,
  });

  const lastLine = req.transcript[req.transcript.length - 1]?.text;
  const docNames = activeDocs.map((d) => d.name).slice(0, 2);

  // Pure layout-demonstration text: no fabricated performance claims or fake cached token metrics
  const demoByMode: Record<RespondRequest['mode'], string> = {
    reply: [
      '### 立刻开口',
      '> （演示排版）That 40% reduction covers batch inference only. I’d need to check the full pipeline before giving an end-to-end figure with preprocessing.',
      '',
      '### 核心要点',
      '- **明确边界**：资料中的 40% 仅对应单批推理耗时，不包含预处理阶段',
      '- **避免编造**：缺少端到端实测数据时，直接说明会后补充核对',
      '',
      '### 资料 / 屏幕依据',
      docNames.length > 0
        ? `- 示例资料：**${docNames.join('、')}**（仅用于展示排版结构）`
        : '- 演示模式仅展示提词排版，填入真实 API Key 后将结合实时内容作答',
      lastLine ? `- 触发前最近一句：${lastLine.slice(0, 48)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    deepen: [
      '### 立刻开口',
      '> （演示排版）如果要看端到端收益，我们需要分别拆出预处理、推理和后处理三段耗时来对比。',
      '',
      '### 核心要点',
      '- **当前已知**：单批推理阶段耗时下降 40%',
      '- **待核实项**：预处理占比与全链路 P95 延迟数据',
    ].join('\n'),
    question: [
      '### 立刻开口',
      '> （演示排版）为了确保给你的数据口径一致，我先确认一下你这边最关注的验收口径：',
      '',
      '### 核心要点',
      '- **吞吐还是延迟**：更看重单次端到端首字时间，还是批量总吞吐？',
      '- **测试环境**：是否需要按线上真实并发比例一起复测预处理阶段？',
    ].join('\n'),
    recap: [
      '### 立刻开口',
      '> （演示排版）我快速对齐一下刚才确认的两件事：',
      '',
      '### 核心要点',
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
    // Intentionally omit fake token/cache numbers in demo mode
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

  const thinkingLevel = resolveThinkingLevel(req.model, req.thinkingLevel);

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
  let lastUsage:
    | { inputTokens?: number; outputTokens?: number; cachedTokens?: number }
    | undefined;

  try {
    // Strictly adhere to Gemini 3.5 / 4 API rules:
    // - Use thinkingConfig.thinkingLevel (never thinkingBudget)
    // - Do NOT pass temperature / topP / topK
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
      friendlyMsg = '请求频率触发限流（429），请稍等片刻或切换其他极速模型。';
    }

    emit({ type: 'error', message: friendlyMsg });
  }
}
