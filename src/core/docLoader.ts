import type { PrepDocument, TranscriptSegment } from '../shared/types';

const TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.json', '.csv', '.log', '.yaml', '.yml', '.ts', '.js', '.py'];

function isTextFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  const lower = file.name.toLowerCase();
  return TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.readAsDataURL(file);
  });
}

export async function fileToPrepDocument(file: File): Promise<PrepDocument> {
  const MAX_BYTES = 12 * 1024 * 1024; // 12 MB
  if (file.size > MAX_BYTES) {
    throw new Error(`文件「${file.name}」超过 12MB 上限，请精简后再导入。`);
  }

  const id = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (isTextFile(file)) {
    const textContent = await file.text();
    return {
      id,
      name: file.name,
      mimeType: file.type || 'text/plain',
      textContent,
      sizeBytes: file.size,
      addedAt: Date.now(),
      enabled: true,
    };
  }

  const base64Data = await readAsBase64(file);
  const guessedMime =
    file.type ||
    (file.name.toLowerCase().endsWith('.pdf')
      ? 'application/pdf'
      : file.name.toLowerCase().endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/octet-stream');

  return {
    id,
    name: file.name,
    mimeType: guessedMime,
    base64Data,
    sizeBytes: file.size,
    addedAt: Date.now(),
    enabled: true,
  };
}

export function estimateDocsTokenCount(docs: PrepDocument[]): number {
  let total = 0;
  for (const d of docs) {
    if (!d.enabled) continue;
    if (d.textContent) {
      // Rough blended zh/en token estimate
      total += Math.ceil(d.textContent.length * 0.65);
    } else {
      // Rough estimate for PDF/images
      total += Math.max(300, Math.ceil(d.sizeBytes / 180));
    }
  }
  return total;
}

export const SAMPLE_PREP_DOC: PrepDocument = {
  id: 'sample-q2-plan',
  name: 'Q2 实时 AI 提词器立项备忘.md',
  mimeType: 'text/markdown',
  textContent: `# Q2 实时 AI 提词器立项备忘（内部评审）

## 1. 核心目标与排期
- 阶段一（4 周，4 月底）：Web / PWA 桌面原型上线，支持会议资料导入、实时麦克风监听、快捷键/蓝牙自拍器触发、Gemini 4 Neon (Low thinking) 流式提词。
- 阶段二（6 月）：引入共享屏幕视觉关键帧流 + 轻量模型（Gemini 4 Hydrogen / Flash-Lite）自动检测“是否有人向我发问”，实现免按键主动提示。
- 阶段三（Q3）：对接智能眼镜 SDK（如 MentraOS / Even Realities G2）+ 智能戒指盲操。

## 2. 成本与延迟测算
- 模型策略：提词生成采用 Gemini 4 Neon (thinkingLevel=LOW)，首字延迟目标 < 1.5s；通过固定 Prompt 前缀（系统指令 + 会议资料）触发自动隐式缓存，预计降低 55%-65% 输入成本。
- 视觉省流策略：共享屏幕采用 32x18 灰度帧差去重，静态 PPT 不重复入队，每次触发最多附带最近 2-3 帧（1024px JPEG）。

## 3. 风险与应对
- 隐私合规：第一版纯本地浏览器权限获取，不向会议室拉入第三方机器人（Bot-free）；未来硬件优先无摄像头显示眼镜。`,
  sizeBytes: 980,
  addedAt: Date.now(),
  enabled: true,
};

export const SAMPLE_CONVERSATION_LINES: Array<{ speaker: string; text: string }> = [
  {
    speaker: '评审负责人',
    text: '我们刚看了下整体方向，现在最担心两个点：一是开会的时候延迟会不会太高，等你提示出来话题都过了；',
  },
  {
    speaker: '评审负责人',
    text: '二是如果后期要把共享屏幕画面也加进去，一直截屏传给大模型，这个 token 成本和带宽怎么控得住？你们这边有什么具体方案？',
  },
];

export function createSampleSegments(): TranscriptSegment[] {
  const now = Date.now();
  return SAMPLE_CONVERSATION_LINES.map((item, idx) => ({
    id: `demo-seg-${now}-${idx}`,
    text: item.text,
    speaker: item.speaker,
    timestamp: now - (SAMPLE_CONVERSATION_LINES.length - idx) * 6000,
    source: 'demo',
  }));
}
