import type { Content, Part } from '@google/genai';
import type { PromptMode, RespondRequest } from '../src/shared/types.js';

const MODE_INSTRUCTIONS: Record<PromptMode, string> = {
  reply: [
    '模式：直接接话（Direct Reply）',
    '目标：帮用户立刻自然地接住对方刚才的问题或发言。',
    '要求：给 1 句可直接照读的口语直接回答，再给最多 2 条极简支撑要点。数据不足或未覆盖时，明确说明还需核实什么，绝不把计划/目标说成已取得的结果。',
  ].join('\n'),
  deepen: [
    '模式：深入补充（Data & Depth）',
    '目标：结合会议资料和屏幕内容，给出有依据的专业补充、数据佐证或边界说明。',
    '要求：突出具体数字或关键权衡；若缺少支撑依据，如实指出缺口。',
  ].join('\n'),
  question: [
    '模式：巧妙反问（Smart Follow-up）',
    '目标：当问题信息不全或需要掌握节奏时，帮用户提出精准、礼貌的澄清追问。',
    '要求：1 句自然缓冲承接 + 最多 2 条关键澄清问题。',
  ].join('\n'),
  recap: [
    '模式：总结对齐（Align & Recap）',
    '目标：极简梳理刚才讨论的共识、待确认项与下一步行动。',
    '要求：语言简短直接，适合会议间隙收口。',
  ].join('\n'),
};

export function buildSystemInstruction(req: RespondRequest): string {
  const langRule =
    req.replyLanguage === 'zh'
      ? '无论对话是什么语言，一律使用简洁自然的中文输出提词。'
      : req.replyLanguage === 'en'
        ? 'Always output teleprompter cues in crisp, natural spoken English.'
        : '跟随最近对话的主要语言输出提词（英文对话直接用自然英文回答，中文对话用中文）。';

  return [
    '你是一个极速、克制的“实时会议提词副驾”。用户正在开会，只能用 0.5–1.5 秒扫一眼屏幕立刻开口。',
    '核心原则：',
    '1. 极度精简、口语化、可直接照读。禁止寒暄、禁止开场废话。',
    '2. 严格忠实于【会议资料】与【共享屏幕画面】：严禁编造未出现的数字，严禁把文档中的“计划/目标”说成“已完成的结果”。若资料不足以回答细节，直接说明需要核实什么。',
    '3. 严格使用以下三段 Markdown 标题输出（即使输出英文也请保留这三个标题，或使用 ### Opening / ### Key Points / ### Sources；若未命中资料或屏幕可省略第三段）：',
    '',
    '### 立刻开口',
    '> 1 句自然口语，可直接照读说出口。',
    '',
    '### 核心要点',
    '- **关键词**：极简短句（最多 2–3 条，每条简短易扫读）',
    '',
    '### 资料 / 屏幕依据',
    '- 标注命中的具体数据、文档事实或屏幕内容（1–2 条，无依据则省略）',
    '',
    `语言要求：${langRule}`,
    req.userRole?.trim()
      ? `用户角色与本场目标：${req.userRole.trim()}`
      : '用户角色：当前会议参与者，需要快速、客观、得体地回应。',
  ].join('\n');
}

/**
 * Builds multimodal Contents for Gemini ordered to maximize implicit prefix caching:
 *   1. Stable prefix: enabled prep docs
 *   2. Dynamic suffix: active screen frames (if any) + rolling transcript + trigger instruction
 */
export function buildMultimodalContents(req: RespondRequest): Content[] {
  const contents: Content[] = [];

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
      parts: [{ text: '已熟记会议资料，等待实时对话上下文。' }],
    });
  }

  const liveParts: Part[] = [];

  if (req.screenFrames.length > 0) {
    const heading =
      req.screenFrames.length === 1
        ? '=== 当前正在共享的屏幕画面（1 帧） ==='
        : `=== 正在共享的屏幕视觉流（按时间顺序共 ${req.screenFrames.length} 帧，最后一帧为最新画面） ===`;
    liveParts.push({ text: heading });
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

  liveParts.push({ text: buildLiveTextBlock(req) });
  contents.push({ role: 'user', parts: liveParts });

  return contents;
}

/**
 * Builds text-only prompt messages for text-only engines such as DeepSeek Chat.
 */
export function buildTextOnlyUserPrompt(req: RespondRequest): {
  prompt: string;
  skippedBinaryCount: number;
} {
  const blocks: string[] = [];
  let skippedBinaryCount = 0;

  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  if (activeDocs.length > 0) {
    blocks.push('=== 预先导入的会议资料（权威参考基准） ===');
    for (const doc of activeDocs) {
      if (doc.textContent) {
        blocks.push(`--- 资料文档：${doc.name} ---\n${doc.textContent}`);
      } else {
        skippedBinaryCount += 1;
      }
    }
    blocks.push('');
  }

  blocks.push(buildLiveTextBlock(req));
  return {
    prompt: blocks.join('\n'),
    skippedBinaryCount,
  };
}

function buildLiveTextBlock(req: RespondRequest): string {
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
    transcriptLines || '（尚未捕获语音转写，请仅基于已有资料或屏幕给出简短开场建议，不要编造对方问题）',
    '',
    '=== 本次触发指令 ===',
    MODE_INSTRUCTIONS[req.mode],
  ];

  if (req.customFocus?.trim()) {
    promptBlocks.push(`用户额外侧重：${req.customFocus.trim()}`);
  }

  promptBlocks.push('请立刻输出提词：');
  return promptBlocks.join('\n');
}
