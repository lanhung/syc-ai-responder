import type { Content, Part } from '@google/genai';
import type { PromptMode, RespondRequest } from '../src/shared/types.js';

const MODE_INSTRUCTIONS: Record<PromptMode, string> = {
  reply: [
    '模式：直接接话（Direct Reply）',
    '目标：帮用户立刻自然地接住刚才的话或直接回答对方刚刚提出的问题。',
    '要求：先给 1-2 句最自然、可直接照读的口语开头，再给 2-3 条极简支撑要点。如果会议资料或共享屏幕中有精确数据/结论，务必引用。',
  ].join('\n'),
  deepen: [
    '模式：深入补充（Data & Depth）',
    '目标：结合会议资料和屏幕内容，给出有说服力的专业补充、数据佐证或风险预判。',
    '要求：突出具体数字、方案对比或关键权衡，让用户听起来准备充分、直击要害。',
  ].join('\n'),
  question: [
    '模式：巧妙反问（Smart Follow-up）',
    '目标：当问题信息不全、压力较大或需要引导节奏时，帮用户提出高价值的澄清问题或反问。',
    '要求：给出 1 句缓冲承接话术 + 2-3 个精准、不冒犯但能掌握主动权的追问。',
  ].join('\n'),
  recap: [
    '模式：总结对齐（Align & Recap）',
    '目标：快速梳理刚才讨论的核心共识、分歧点和下一步行动项（Action Items）。',
    '要求：语言极其精炼，适合用户在会议间隙做阶段性收口发言。',
  ].join('\n'),
};

export function buildSystemInstruction(req: RespondRequest): string {
  const langRule =
    req.replyLanguage === 'zh'
      ? '无论对话是什么语言，一律使用简洁自然的中文输出提词。'
      : req.replyLanguage === 'en'
        ? 'Always output teleprompter cues in crisp, natural spoken English.'
        : '跟随最近对话的主要语言输出提词（中文对话用中文，英文对话用英文，中英混杂按自然职场口语）。';

  return [
    '你是一个极速、克制的“实时会议/对话提词副驾”。用户正在真实对话或开会中，只能用 0.5–1.5 秒扫一眼屏幕立刻开口。',
    '绝对原则：',
    '1. 极度精简、口语化、可直接照读。禁止寒暄、禁止废话、禁止“好的，根据您的要求”。',
    '2. 优先忠实于用户提前导入的【会议资料】与【当前共享屏幕画面】，严禁编造资料中不存在的数字或承诺。',
    '3. 严格使用以下三段 Markdown 结构输出（如果没有命中资料或屏幕内容，可省略第三段）：',
    '',
    '### 立刻开口',
    '> 用 1–2 句自然口语写出最适合现在立刻说出的接话内容。',
    '',
    '### 核心要点',
    '- **关键词**：极简短句说明（最多 3 条，每条不超过 22 字）',
    '',
    '### 资料 / 屏幕依据',
    '- 标注命中的具体数据、文档要点或屏幕上的关键信息（1–2 条即可）',
    '',
    `语言要求：${langRule}`,
    req.userRole?.trim()
      ? `用户角色与本场目标：${req.userRole.trim()}`
      : '用户角色：当前会议参与者，需要快速、专业、得体地回应。',
  ].join('\n');
}

/**
 * Builds multimodal Contents ordered specifically to maximize Gemini 4
 * implicit durable prefix caching:
 *   1. Stable prefix: enabled prep docs (text + native PDF/image/Office parts)
 *   2. Dynamic suffix: recent rolling transcript + latest screen vision frames + trigger instruction
 */
export function buildMultimodalContents(req: RespondRequest): Content[] {
  const contents: Content[] = [];

  // 1. Stable Prefix: Pre-loaded Meeting Materials (placed first for automatic implicit caching)
  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  if (activeDocs.length > 0) {
    const docParts: Part[] = [
      {
        text: '=== 预先导入的会议资料（权威参考基准，请优先据此作答） ===',
      },
    ];

    for (const doc of activeDocs) {
      if (doc.textContent) {
        docParts.push({
          text: `\n--- 资料文档：${doc.name} ---\n${doc.textContent}\n`,
        });
      } else if (doc.base64Data) {
        docParts.push({
          text: `\n--- 附件资料：${doc.name} (${doc.mimeType}) ---`,
        });
        docParts.push({
          inlineData: {
            mimeType: doc.mimeType,
            data: doc.base64Data,
          },
        });
      }
    }

    contents.push({ role: 'user', parts: docParts });
    contents.push({
      role: 'model',
      parts: [{ text: '已熟记会议资料，等待实时对话与视觉上下文触发提词。' }],
    });
  }

  // 2. Dynamic Turn: Rolling Transcript + Recent Screen Vision Frames + Mode Trigger
  const liveParts: Part[] = [];

  if (req.screenFrames.length > 0) {
    liveParts.push({
      text: `=== 实时共享屏幕视觉流（按时间顺序，共 ${req.screenFrames.length} 帧，最后一帧为当前画面） ===`,
    });
    for (const frame of req.screenFrames) {
      const timeStr = new Date(frame.timestamp).toLocaleTimeString('zh-CN', {
        hour12: false,
      });
      liveParts.push({
        text: `[屏幕帧 ${timeStr} · ${frame.reason}]`,
      });
      liveParts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: frame.base64Jpeg,
        },
      });
    }
  }

  const transcriptLines = req.transcript
    .map((seg) => {
      const timeStr = new Date(seg.timestamp).toLocaleTimeString('zh-CN', {
        hour12: false,
      });
      const speakerTag = seg.speaker ? `[${seg.speaker}] ` : '';
      return `[${timeStr}] ${speakerTag}${seg.text}`;
    })
    .join('\n');

  const promptBlocks = [
    '=== 最近实时听到的对话流（越靠后越接近当前这一秒） ===',
    transcriptLines || '（尚未捕获语音转写，请结合会议资料与当前共享屏幕给出开场/应对提词）',
    '',
    '=== 本次触发指令 ===',
    MODE_INSTRUCTIONS[req.mode],
  ];

  if (req.customFocus?.trim()) {
    promptBlocks.push(`用户额外侧重：${req.customFocus.trim()}`);
  }

  promptBlocks.push('现在请立刻开始流式输出提词：');

  liveParts.push({ text: promptBlocks.join('\n') });
  contents.push({ role: 'user', parts: liveParts });

  return contents;
}
