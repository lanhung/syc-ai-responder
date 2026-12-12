import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type {
  GeminiModelId,
  RespondRequest,
  StreamChunkEvent,
  ThinkingLevelOption,
} from '../src/shared/types.js';
import { buildMultimodalContents, buildSystemInstruction } from './promptBuilder.js';

function resolveThinkingLevel(
  model: GeminiModelId,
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
      return ThinkingLevel.LOW;
  }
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

  // Demo mode lets users test full teleprompter UX without an API key yet
  if (req.demoMode) {
    await streamDemoResponse(req, activeDocCount, frameCount, startedAt, emit, signal);
    return;
  }

  const apiKey = req.apiKey?.trim() || serverApiKey?.trim();
  if (!apiKey) {
    emit({
      type: 'error',
      message:
        '未检测到 Gemini API Key。请在右上角「设置」中填入 API Key（或在 .env 中配置 GEMINI_API_KEY），也可以开启「演示模式」先体验提词流。',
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
    // Strictly adhere to Gemini 4 Neon API rules:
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

    emit({
      type: 'done',
      totalMs: Date.now() - startedAt,
      ttftMs,
      usage: lastUsage,
    });
  } catch (err: unknown) {
    if (signal?.aborted) return;
    const rawMsg = err instanceof Error ? err.message : String(err);
    let friendlyMsg = rawMsg;

    if (rawMsg.includes('403') || rawMsg.includes('PERMISSION_DENIED')) {
      friendlyMsg = `权限不足（${req.model} 需要付费层 API Key）。可在设置中切换为 gemini-4-hydrogen（支持免费层）或检查账单配置。原始错误：${rawMsg}`;
    } else if (rawMsg.includes('401') || rawMsg.includes('API_KEY_INVALID')) {
      friendlyMsg = 'Gemini API Key 无效，请在右上角「设置」中重新检查。';
    } else if (rawMsg.includes('429')) {
      friendlyMsg = '请求频率触发限流（429），请稍等片刻或切换到 gemini-4-hydrogen。';
    }

    emit({ type: 'error', message: friendlyMsg });
  }
}

async function streamDemoResponse(
  req: RespondRequest,
  docCount: number,
  frameCount: number,
  startedAt: number,
  emit: (event: StreamChunkEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const thinkingLevel = resolveThinkingLevel(req.model, req.thinkingLevel);
  emit({
    type: 'meta',
    model: `${req.model} (Demo)`,
    thinkingLevel,
    frameCount,
    docCount,
    isDemo: true,
  });

  const lastLine =
    req.transcript[req.transcript.length - 1]?.text || '我们 Q2 的上线节奏和成本怎么控？';
  const docNames = req.prepDocs
    .filter((d) => d.enabled)
    .map((d) => d.name)
    .slice(0, 2);

  const demoByMode: Record<RespondRequest['mode'], string> = {
    reply: [
      '### 立刻开口',
      '> 这个问题我们刚好在会前测算过——如果采用**双层路由方案**，Q2 不仅能按期上线，还能把单次推理成本压低 60% 以上。',
      '',
      '### 核心要点',
      '- **先保核心链路**：第一阶段只上「资料预载 + 一键/蓝牙触发」，4 周可交付可用版本',
      '- **延迟可控**：Gemini 4 Neon 锁定 `LOW` thinking + 稳定前缀隐式缓存，首字控制在 1 秒级',
      '- **平滑演进视觉流**：共享屏幕关键帧已接入同一上下文缓冲池，后续无缝切换主动感知',
      '',
      '### 资料 / 屏幕依据',
      docNames.length > 0
        ? `- 已命中预载资料：**${docNames.join('、')}**（触发上下文：${lastLine.slice(0, 28)}…）`
        : `- 实时对话焦点：${lastLine.slice(0, 42)}`,
      frameCount > 0 ? `- 视觉上下文：已附带最近 **${frameCount} 帧**共享屏幕画面` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    deepen: [
      '### 立刻开口',
      '> 补充两个关键数据维度：在成本上我们把会议资料固定为 Prompt 前缀以吃满隐式缓存，在体验上用帧差去重避免静态 PPT 浪费视觉 token。',
      '',
      '### 核心要点',
      '- **隐式缓存省费**：超过 4K token 的会议材料放前缀，连续提问自动复用',
      '- **视觉按需采样**：共享屏幕仅在画面变化或触发瞬间抓帧，控制带宽和延迟',
      '- **低成本硬件验证**：先用蓝牙自拍器/翻页器验证盲操触发，再对接智能眼镜 SDK',
      '',
      '### 资料 / 屏幕依据',
      docNames.length > 0
        ? `- 关联文档：**${docNames.join('、')}**`
        : '- 基于当前实时流上下文生成（演示模式）',
    ].join('\n'),
    question: [
      '### 立刻开口',
      '> 这块思路很清晰，为了确保我们对齐同一个验收标准，我先快速确认两个边界问题：',
      '',
      '### 核心要点',
      '- **延迟红线**：首字提词的心理容忍上限是 1.5 秒还是 3 秒内？',
      '- **场景优先级**：第一版优先保线上屏幕共享会议，还是线下随身麦克风对话？',
      '- **隐私边界**：客户会议中，是否需要本地离线转写或纯无摄像头方案？',
    ].join('\n'),
    recap: [
      '### 立刻开口',
      '> 我快速收口一下刚才达成的一致，大家看有没有遗漏：',
      '',
      '### 核心要点',
      '- **方向对齐**：先落地 Web/PWA 提词原型，再叠加屏幕视觉与穿戴硬件',
      '- **技术选型**：默认 Gemini 4 Neon (`LOW` thinking)，预留轻量模型做自动提问检测',
      '- **下一步**：本周跑通「资料导入 + 蓝牙按钮触发」真实会议实测并记录首字延迟',
    ].join('\n'),
  };

  const fullText = demoByMode[req.mode];
  // Simulate realistic 260ms TTFT
  await new Promise((r) => setTimeout(r, 260));
  if (signal?.aborted) return;

  const ttftMs = Date.now() - startedAt;
  const chunkSize = 8;
  for (let i = 0; i < fullText.length; i += chunkSize) {
    if (signal?.aborted) return;
    emit({ type: 'text', delta: fullText.slice(i, i + chunkSize) });
    await new Promise((r) => setTimeout(r, 22));
  }

  emit({
    type: 'done',
    totalMs: Date.now() - startedAt,
    ttftMs,
    usage: { inputTokens: 640, outputTokens: 190, cachedTokens: docCount > 0 ? 480 : 0 },
  });
}
