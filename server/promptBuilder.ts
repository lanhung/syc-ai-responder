import type { Content, Part } from '@google/genai';
import type { PromptMode, RespondRequest } from '../src/shared/types.js';

export type ResolvedLanguage = 'zh' | 'en';

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/g;
const LATIN_RE = /[A-Za-z]/g;

/**
 * Determines output language from explicit setting or the latest user utterance
 * (so an English meeting uses a 100% pure English prompt template without Chinese interference).
 */
export function resolveTargetLanguage(req: RespondRequest): ResolvedLanguage {
  if (req.replyLanguage === 'zh') return 'zh';
  if (req.replyLanguage === 'en') return 'en';

  // Prefer the very last non-empty utterance, then fall back to customFocus / earlier transcript
  const candidates: string[] = [];
  for (let i = req.transcript.length - 1; i >= 0; i -= 1) {
    const t = req.transcript[i]?.text?.trim();
    if (t) {
      candidates.push(t);
      if (candidates.length >= 2) break;
    }
  }
  if (candidates.length === 0 && req.customFocus?.trim()) {
    candidates.push(req.customFocus.trim());
  }

  const sample = candidates[0] || '';
  if (!sample) return 'zh';

  const cjkCount = (sample.match(CJK_RE) || []).length;
  const latinCount = (sample.match(LATIN_RE) || []).length;

  // If the latest utterance has substantial Latin letters and negligible CJK, use English template
  if (latinCount >= 6 && cjkCount === 0) return 'en';
  if (latinCount > 0 && cjkCount === 0) return 'en';
  if (latinCount >= cjkCount * 4 && cjkCount <= 2) return 'en';
  return 'zh';
}

const MODE_INSTRUCTIONS_ZH: Record<PromptMode, string> = {
  reply: [
    '模式：直接接话（Direct Reply）',
    '目标：帮用户立刻自然地接住对方刚才的问题或发言。',
    '要求：给 1 句可直接照读的口语直接回答，再给最多 2 条极简支撑要点。资料或屏幕未覆盖时，直接说明还需核实什么，绝不把计划/目标当成已取得的结果。',
  ].join('\n'),
  deepen: [
    '模式：深入补充（Data & Depth）',
    '目标：结合会议资料和屏幕内容，给出有依据的专业补充、数据佐证或边界说明。',
    '要求：突出具体数字或关键权衡；缺少依据时如实指出缺口。',
  ].join('\n'),
  question: [
    '模式：巧妙反问（Smart Follow-up）',
    '目标：当信息不全或需要掌握节奏时，帮用户提出精准、礼貌的澄清追问。',
    '要求：1 句自然缓冲承接 + 最多 2 条关键澄清问题。',
  ].join('\n'),
  recap: [
    '模式：总结对齐（Align & Recap）',
    '目标：极简梳理刚才讨论的共识、待确认项与下一步行动。',
    '要求：语言简短直接，适合会议间隙收口。',
  ].join('\n'),
};

const MODE_INSTRUCTIONS_EN: Record<PromptMode, string> = {
  reply: [
    'Mode: Direct Reply',
    'Goal: Give the user one natural, speakable opening line to answer the latest question immediately.',
    'Rules: One direct spoken sentence first, followed by at most 2 concise supporting bullets. If data is missing or unverified, state clearly what needs to be checked. Never present a goal or plan as an achieved result.',
  ].join('\n'),
  deepen: [
    'Mode: Data & Depth',
    'Goal: Provide grounded numbers, trade-offs, or scope boundaries from the meeting materials or shared screen.',
    'Rules: Cite exact figures only when present; explicitly note any missing measurements.',
  ].join('\n'),
  question: [
    'Mode: Smart Follow-up',
    'Goal: Offer a polite bridging sentence plus at most 2 sharp clarifying questions to steer the discussion.',
  ].join('\n'),
  recap: [
    'Mode: Align & Recap',
    'Goal: Concisely summarize agreed points, open questions, and next action items.',
  ].join('\n'),
};

export function buildSystemInstruction(req: RespondRequest): string {
  const lang = resolveTargetLanguage(req);

  if (lang === 'en') {
    return [
      'You are an ultra-fast, concise real-time meeting teleprompter copilot. The user is in a live meeting and only has 0.5–1.5 seconds to glance at the screen and speak.',
      'Core rules:',
      '1. Output strictly in natural, concise spoken English across ALL sections (opening, bullets, and sources). No greetings, no filler.',
      '2. Stay strictly faithful to the provided meeting materials and shared screen. Never fabricate numbers or turn planned targets into completed results. When evidence is missing, state what still needs verification.',
      '3. Always output with these exact Markdown headings on their own lines (omit ### Sources if no document or screen fact was used):',
      '',
      '### Opening',
      '> One crisp, natural spoken sentence the user can say right away.',
      '',
      '### Key Points',
      '- **Keyword**: Short glanceable phrase (max 2–3 bullets)',
      '',
      '### Sources',
      '- Exact fact or figure cited from the documents or shared screen (1–2 bullets max)',
      '',
      req.userRole?.trim()
        ? `User role and meeting goal: ${req.userRole.trim()}`
        : 'User role: Meeting participant needing fast, accurate, grounded spoken cues.',
    ].join('\n');
  }

  return [
    '你是一个极速、克制的“实时会议提词副驾”。用户正在开会，只能用 0.5–1.5 秒扫一眼屏幕立刻开口。',
    '核心原则：',
    '1. 全部段落一律使用简洁自然的中文口语，极度精简、可直接照读。禁止寒暄、禁止开场废话。',
    '2. 严格忠实于【会议资料】与【共享屏幕画面】：严禁编造未出现的数字，严禁把文档中的“计划/目标”说成“已完成的结果”。若资料不足以回答细节，直接说明需要核实什么。',
    '3. 严格使用以下三个独立成行的 Markdown 标题输出（未命中资料或屏幕可省略第三段）：',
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
  const lang = resolveTargetLanguage(req);
  const contents: Content[] = [];

  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  if (activeDocs.length > 0) {
    const docParts: Part[] = [
      {
        text:
          lang === 'en'
            ? '=== Pre-loaded Meeting Materials (Authoritative Reference) ==='
            : '=== 预先导入的会议资料（权威参考基准，请优先据此作答） ===',
      },
    ];

    for (const doc of activeDocs) {
      if (doc.textContent) {
        docParts.push({
          text:
            lang === 'en'
              ? `\n--- Document: ${doc.name} ---\n${doc.textContent}\n`
              : `\n--- 资料文档：${doc.name} ---\n${doc.textContent}\n`,
        });
      } else if (doc.base64Data) {
        docParts.push({
          text:
            lang === 'en'
              ? `\n--- Attachment: ${doc.name} (${doc.mimeType}) ---`
              : `\n--- 附件资料：${doc.name} (${doc.mimeType}) ---`,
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
      parts: [
        {
          text:
            lang === 'en'
              ? 'Materials loaded. Ready for live meeting cues.'
              : '已熟记会议资料，等待实时对话上下文。',
        },
      ],
    });
  }

  const liveParts: Part[] = [];

  if (req.screenFrames.length > 0) {
    const heading =
      lang === 'en'
        ? req.screenFrames.length === 1
          ? '=== Active Shared Screen (1 current frame) ==='
          : `=== Active Shared Screen (${req.screenFrames.length} frames, last is current) ===`
        : req.screenFrames.length === 1
          ? '=== 当前正在共享的屏幕画面（1 帧） ==='
          : `=== 正在共享的屏幕视觉流（按时间顺序共 ${req.screenFrames.length} 帧，最后一帧为最新画面） ===`;

    liveParts.push({ text: heading });
    for (const frame of req.screenFrames) {
      const timeStr = new Date(frame.timestamp).toLocaleTimeString('en-GB', {
        hour12: false,
      });
      liveParts.push({
        text:
          lang === 'en'
            ? `[Screen frame ${timeStr} · ${frame.reason}]`
            : `[屏幕帧 ${timeStr} · ${frame.reason}]`,
      });
      liveParts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: frame.base64Jpeg,
        },
      });
    }
  }

  liveParts.push({ text: buildLiveTextBlock(req, lang) });
  contents.push({ role: 'user', parts: liveParts });

  return contents;
}

/**
 * Builds text-only prompt for text-only engines (e.g. DeepSeek Flash in text mode).
 */
export function buildTextOnlyUserPrompt(req: RespondRequest): {
  prompt: string;
  skippedBinaryCount: number;
} {
  const lang = resolveTargetLanguage(req);
  const blocks: string[] = [];
  let skippedBinaryCount = 0;

  const activeDocs = req.prepDocs.filter((d) => d.enabled);
  if (activeDocs.length > 0) {
    blocks.push(
      lang === 'en'
        ? '=== Pre-loaded Meeting Materials (Authoritative Reference) ==='
        : '=== 预先导入的会议资料（权威参考基准） ===',
    );
    for (const doc of activeDocs) {
      if (doc.textContent) {
        blocks.push(
          lang === 'en'
            ? `--- Document: ${doc.name} ---\n${doc.textContent}`
            : `--- 资料文档：${doc.name} ---\n${doc.textContent}`,
        );
      } else {
        skippedBinaryCount += 1;
      }
    }
    blocks.push('');
  }

  blocks.push(buildLiveTextBlock(req, lang));
  return {
    prompt: blocks.join('\n'),
    skippedBinaryCount,
  };
}

function buildLiveTextBlock(req: RespondRequest, lang: ResolvedLanguage): string {
  const transcriptLines = req.transcript
    .map((seg) => {
      const timeStr = new Date(seg.timestamp).toLocaleTimeString('en-GB', {
        hour12: false,
      });
      const speakerTag = seg.speaker ? `[${seg.speaker}] ` : '';
      return `[${timeStr}] ${speakerTag}${seg.text}`;
    })
    .join('\n');

  if (lang === 'en') {
    const promptBlocks = [
      '=== Recent Live Transcript (most recent line last) ===',
      transcriptLines ||
        '(No transcript captured yet. Provide a brief grounded opener based only on materials or screen without inventing questions.)',
      '',
      '=== Trigger Instruction ===',
      MODE_INSTRUCTIONS_EN[req.mode],
    ];
    if (req.customFocus?.trim()) {
      promptBlocks.push(`Extra user focus: ${req.customFocus.trim()}`);
    }
    promptBlocks.push('Output the English teleprompter cue now:');
    return promptBlocks.join('\n');
  }

  const promptBlocks = [
    '=== 最近实时听到的对话流（越靠后越接近当前这一秒） ===',
    transcriptLines ||
      '（尚未捕获语音转写，请仅基于已有资料或屏幕给出简短开场建议，不要编造对方问题）',
    '',
    '=== 本次触发指令 ===',
    MODE_INSTRUCTIONS_ZH[req.mode],
  ];

  if (req.customFocus?.trim()) {
    promptBlocks.push(`用户额外侧重：${req.customFocus.trim()}`);
  }

  promptBlocks.push('请立刻输出提词：');
  return promptBlocks.join('\n');
}
