import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../server/index.js';
import { parseTeleprompterMarkdown } from '../src/core/apiClient.js';
import {
  estimateRequestPayloadBytes,
  MAX_REQUEST_PAYLOAD_BYTES,
} from '../src/core/docLoader.js';
import { dedupeScreenFrames } from '../src/core/screenVision.js';
import { DoubleTapGate } from '../src/core/triggerManager.js';
import type { PrepDocument, ScreenFrame } from '../src/shared/types.js';

test('parseTeleprompterMarkdown handles English Opening / Key Points / Sources without dropping text', () => {
  const md = [
    '### Opening',
    "> That 40% covers inference only. I'd need to check the full pipeline for an end-to-end figure.",
    '',
    '### Key Points',
    '- **Inference only**: 40% drop is measured on batch inference alone.',
    '- **Missing data**: Preprocessing latency is not reported yet.',
    '',
    '### Sources',
    '- Benchmark memo: batch inference latency reduced by 40%.',
  ].join('\n');

  const parsed = parseTeleprompterMarkdown(md);
  assert.equal(parsed.isReliableStructured, true);
  assert.match(parsed.leadIn, /That 40% covers inference only/);
  assert.equal(parsed.bullets.length, 2);
  assert.equal(parsed.grounding.length, 1);
  assert.match(parsed.grounding[0], /Benchmark memo/);
});

test('parseTeleprompterMarkdown handles standard Chinese 3-section headings reliably', () => {
  const md = [
    '### 立刻开口',
    '> 这里的 40% 仅涵盖单批推理，不含预处理阶段。',
    '',
    '### 核心要点',
    '- **明确边界**：仅统计推理耗时',
    '- **待核实**：端到端数据需补充压测',
    '',
    '### 资料 / 屏幕依据',
    '- 示例资料：实验进度简报.md',
  ].join('\n');

  const parsed = parseTeleprompterMarkdown(md);
  assert.equal(parsed.isReliableStructured, true);
  assert.match(parsed.leadIn, /40%/);
  assert.equal(parsed.bullets.length, 2);
  assert.equal(parsed.grounding.length, 1);
});

test('parseTeleprompterMarkdown falls back safely when unrecognized headings appear', () => {
  const md = [
    '### Context Overview',
    'Opening line here.',
    '### Random Extra Section',
    'Important nuance that must not vanish.',
  ].join('\n');

  const parsed = parseTeleprompterMarkdown(md);
  assert.equal(parsed.isReliableStructured, false);
  assert.equal(parsed.raw, md);
});

test('dedupeScreenFrames removes identical static JPEG frames and respects maxFrames', () => {
  const frames: ScreenFrame[] = [
    { id: '1', timestamp: 1000, base64Jpeg: 'AAA', width: 640, height: 360, reason: 'interval' },
    { id: '2', timestamp: 2000, base64Jpeg: 'AAA', width: 640, height: 360, reason: 'trigger' },
  ];
  const deduped = dedupeScreenFrames(frames, 2);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, '2');

  const multi: ScreenFrame[] = [
    { id: '1', timestamp: 1000, base64Jpeg: 'AAA', width: 640, height: 360, reason: 'interval' },
    { id: '2', timestamp: 2000, base64Jpeg: 'BBB', width: 640, height: 360, reason: 'change' },
    { id: '3', timestamp: 3000, base64Jpeg: 'AAA', width: 640, height: 360, reason: 'trigger' },
  ];
  assert.deepEqual(
    dedupeScreenFrames(multi, 2).map((f) => f.id),
    ['2', '3'],
  );
  assert.deepEqual(
    dedupeScreenFrames(multi, 1).map((f) => f.id),
    ['3'],
  );
});

test('DoubleTapGate enforces 450ms double-tap when enabled and resets cleanly', () => {
  const gate = new DoubleTapGate(450);
  assert.equal(gate.shouldFire(false, 1000), true);
  assert.equal(gate.shouldFire(true, 2000), false);
  assert.equal(gate.shouldFire(true, 2300), true);
  assert.equal(gate.shouldFire(true, 2400), false); // reset after firing
  assert.equal(gate.shouldFire(true, 3000), false); // expired window
  assert.equal(gate.shouldFire(true, 3200), true);
});

test('estimateRequestPayloadBytes excludes disabled docs and detects >22 MiB payloads', () => {
  const tenMiBBase64 = 'A'.repeat(Math.ceil((10 * 1024 * 1024 * 4) / 3));
  const doc1: PrepDocument = {
    id: 'd1',
    name: 'a.pdf',
    mimeType: 'application/pdf',
    base64Data: tenMiBBase64,
    sizeBytes: 10 * 1024 * 1024,
    addedAt: Date.now(),
    enabled: true,
  };
  const doc2: PrepDocument = { ...doc1, id: 'd2', name: 'b.pdf', enabled: true };

  const bothBytes = estimateRequestPayloadBytes([doc1, doc2], [], []);
  assert.ok(bothBytes > MAX_REQUEST_PAYLOAD_BYTES);

  const oneDisabledBytes = estimateRequestPayloadBytes(
    [doc1, { ...doc2, enabled: false }],
    [],
    [],
  );
  assert.ok(oneDisabledBytes < MAX_REQUEST_PAYLOAD_BYTES);
});

test('Express API serves health without wide-open CORS, clean demo SSE, and JSON 413', async () => {
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check & no wildcard CORS
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), null);
    const health = (await healthRes.json()) as {
      ok: boolean;
      defaultModel: string;
      maxPayloadBytes: number;
    };
    assert.equal(health.ok, true);
    assert.equal(health.defaultModel, 'gemini-3.5-flash-lite');
    assert.ok(health.maxPayloadBytes >= 20 * 1024 * 1024);

    // 2. Demo SSE contains no fake cachedTokens and no 60% fabricated promise
    const demoRes = await fetch(`${baseUrl}/api/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gemini-3.5-flash-lite',
        thinkingLevel: 'MINIMAL',
        mode: 'reply',
        demoMode: true,
        prepDocs: [],
        transcript: [{ id: '1', text: 'Does that include preprocessing?', timestamp: Date.now(), source: 'demo' }],
        screenFrames: [],
      }),
    });
    assert.equal(demoRes.status, 200);
    const demoBody = await demoRes.text();
    assert.ok(demoBody.includes('立刻开口'));
    assert.ok(!demoBody.includes('cachedTokens'));
    assert.ok(!demoBody.includes('压低 60%'));

    // 3. Oversized payload returns clean JSON 413 (not HTML)
    const bigString = 'x'.repeat(26 * 1024 * 1024);
    const tooLargeRes = await fetch(`${baseUrl}/api/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ big: bigString }),
    });
    assert.equal(tooLargeRes.status, 413);
    assert.match(tooLargeRes.headers.get('content-type') || '', /application\/json/);
    const errJson = (await tooLargeRes.json()) as { error: string };
    assert.match(errJson.error, /25 MiB/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
