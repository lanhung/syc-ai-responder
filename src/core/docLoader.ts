import type { PrepDocument, ScreenFrame, TranscriptSegment } from '../shared/types';

export const MAX_SINGLE_FILE_BYTES = 12 * 1024 * 1024; // 12 MiB raw file cap
export const MAX_REQUEST_PAYLOAD_BYTES = 22 * 1024 * 1024; // Safe ceiling under 25 MiB Express JSON cap

const TEXT_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.log',
  '.yaml',
  '.yml',
  '.ts',
  '.js',
  '.py',
];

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

export function estimateDocEncodedBytes(doc: PrepDocument): number {
  const overhead = 240 + doc.name.length * 2;
  if (doc.base64Data) return doc.base64Data.length + overhead;
  if (doc.textContent) return new TextEncoder().encode(doc.textContent).length + overhead;
  return overhead;
}

/**
 * Estimates encoded JSON request size across enabled docs, recent transcript, and active screen frames.
 */
export function estimateRequestPayloadBytes(
  enabledDocs: PrepDocument[],
  transcript: TranscriptSegment[],
  screenFrames: ScreenFrame[],
): number {
  let bytes = 2048; // Base JSON fields & metadata overhead
  for (const doc of enabledDocs) {
    if (!doc.enabled) continue;
    bytes += estimateDocEncodedBytes(doc);
  }
  for (const seg of transcript) {
    bytes += new TextEncoder().encode(seg.text).length + 120;
  }
  for (const frame of screenFrames) {
    bytes += frame.base64Jpeg.length + 160;
  }
  return bytes;
}

export function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export async function fileToPrepDocument(file: File): Promise<PrepDocument> {
  if (file.size > MAX_SINGLE_FILE_BYTES) {
    throw new Error(
      `文件「${file.name}」（${formatMiB(file.size)}）超过单文件 12 MiB 上限，请拆分或压缩后再导入。`,
    );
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
      total += Math.ceil(d.textContent.length * 0.65);
    } else {
      total += Math.max(300, Math.ceil(d.sizeBytes / 180));
    }
  }
  return total;
}

export const SAMPLE_PREP_DOC: PrepDocument = {
  id: 'sample-inference-note',
  name: '实验进度简报（示例资料）.md',
  mimeType: 'text/markdown',
  textContent: `# 实验进度简报（演示用示例资料）

- 单批推理优化：当前版本将单批推理耗时降低了 40%（batch inference latency reduced by 40%）。
- 口径说明：上述 40% 仅统计模型推理阶段，尚不包含数据预处理与端到端链路耗时。
- 待办事项：本周五前补齐含预处理在内的全链路端到端压测报告。`,
  sizeBytes: 340,
  addedAt: Date.now(),
  enabled: true,
};

export const SAMPLE_CONVERSATION_LINES: Array<{ speaker: string; text: string }> = [
  {
    speaker: '组会同事',
    text: 'We saw the 40% latency drop in your batch inference benchmark.',
  },
  {
    speaker: '组会同事',
    text: 'Does that 40% reduction include preprocessing, or is it inference only?',
  },
];

export function createSampleSegments(): TranscriptSegment[] {
  const now = Date.now();
  return SAMPLE_CONVERSATION_LINES.map((item, idx) => ({
    id: `demo-seg-${now}-${idx}`,
    text: item.text,
    speaker: item.speaker,
    timestamp: now - (SAMPLE_CONVERSATION_LINES.length - idx) * 5000,
    source: 'demo',
  }));
}
