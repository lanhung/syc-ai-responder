import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../server/index.js';
import {
  buildSystemInstruction,
  resolveTargetLanguage,
} from '../server/promptBuilder.js';
import {
  parseTeleprompterMarkdown,
  serializeAndMeasureRequest,
} from '../src/core/apiClient.js';
import { cueReducer, INITIAL_CUE_STATE, type CueRecord } from '../src/core/cueReducer.js';
import { MAX_REQUEST_PAYLOAD_BYTES } from '../src/core/docLoader.js';
import { dedupeScreenFrames } from '../src/core/screenVision.js';
import {
  SpeechEngine,
  type SpeechRecognitionInstance,
  type SpeechStatus,
} from '../src/core/speechEngine.js';
import { DoubleTapGate } from '../src/core/triggerManager.js';
import { getModelSpec, normalizeModelId } from '../src/shared/models.js';
import type { PrepDocument, RespondRequest, ScreenFrame } from '../src/shared/types.js';

test('parseTeleprompterMarkdown handles English Opening / Key Points / Sources cleanly', () => {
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
});

test('parseTeleprompterMarkdown preserves same-line text after headings (EN & ZH)', () => {
  const en = [
    '### Opening: No, we have not.',
    'This is an estimate only.',
    '### Key Points: Scope is batch inference',
    '- Missing preprocessing numbers',
    '### Sources: Memo page 2',
  ].join('\n');

  const parsedEn = parseTeleprompterMarkdown(en);
  assert.equal(parsedEn.isReliableStructured, true);
  assert.match(parsedEn.leadIn, /No, we have not\./);
  assert.match(parsedEn.leadIn, /This is an estimate only\./);
  assert.equal(parsedEn.bullets[0], 'Scope is batch inference');
  assert.equal(parsedEn.bullets[1], 'Missing preprocessing numbers');
  assert.equal(parsedEn.grounding[0], 'Memo page 2');

  const zh = [
    '### 立刻开口：这 40% 不含预处理。',
    '### 核心要点：仅统计推理耗时',
    '### 资料 / 屏幕依据：实验简报',
  ].join('\n');
  const parsedZh = parseTeleprompterMarkdown(zh);
  assert.equal(parsedZh.isReliableStructured, true);
  assert.equal(parsedZh.leadIn, '这 40% 不含预处理。');
  assert.equal(parsedZh.bullets[0], '仅统计推理耗时');
  assert.equal(parsedZh.grounding[0], '实验简报');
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

test('resolveTargetLanguage & buildSystemInstruction switch to pure English template for English meetings', () => {
  const baseReq: RespondRequest = {
    model: 'gemini-3.5-flash-lite',
    thinkingLevel: 'MINIMAL',
    mode: 'reply',
    replyLanguage: 'auto',
    prepDocs: [],
    transcript: [
      { id: '1', text: '刚才我们聊了下背景。', timestamp: 1000, source: 'mic' },
      {
        id: '2',
        text: 'Does that 40% reduction include preprocessing?',
        timestamp: 2000,
        source: 'mic',
      },
    ],
    screenFrames: [],
  };

  assert.equal(resolveTargetLanguage(baseReq), 'en');
  const sys = buildSystemInstruction(baseReq);
  assert.match(sys, /### Opening/);
  assert.ok(!/立刻开口/.test(sys), 'English system prompt should not contain Chinese headings');
});

test('MODEL_CATALOG migrates legacy deepseek-chat to deepseek-flash cleanly', () => {
  assert.equal(normalizeModelId('deepseek-chat'), 'deepseek-flash');
  assert.equal(normalizeModelId('deepseek-v4-flash'), 'deepseek-flash');
  assert.equal(getModelSpec('deepseek-flash').supportsMultimodal, false);
  assert.equal(getModelSpec('gemini-3.5-flash-lite').supportsMultimodal, true);
});

test('dedupeScreenFrames removes identical static JPEG frames and respects maxFrames', () => {
  const frames: ScreenFrame[] = [
    { id: '1', timestamp: 1000, base64Jpeg: 'AAA', width: 640, height: 360, reason: 'interval' },
    { id: '2', timestamp: 2000, base64Jpeg: 'AAA', width: 640, height: 360, reason: 'trigger' },
  ];
  const deduped = dedupeScreenFrames(frames, 2);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, '2');
});

test('DoubleTapGate enforces 450ms double-tap when enabled and resets cleanly', () => {
  const gate = new DoubleTapGate(450);
  assert.equal(gate.shouldFire(false, 1000), true);
  assert.equal(gate.shouldFire(true, 2000), false);
  assert.equal(gate.shouldFire(true, 2300), true);
  assert.equal(gate.shouldFire(true, 2400), false);
});

test('SpeechEngine prevents duplicate startup races and ignores late results after stop', () => {
  const created: SpeechRecognitionInstance[] = [];
  let stopCount = 0;

  class MockRecognition implements SpeechRecognitionInstance {
    continuous = false;
    interimResults = false;
    lang = '';
    onstart: (() => void) | null = null;
    onresult: SpeechRecognitionInstance['onresult'] = null;
    onerror: SpeechRecognitionInstance['onerror'] = null;
    onend: (() => void) | null = null;
    start() {
      // Simulate delayed onstart (does not fire synchronously)
    }
    stop() {
      stopCount += 1;
    }
    constructor() {
      created.push(this);
    }
  }

  const statuses: SpeechStatus[] = [];
  const finals: string[] = [];

  const engine = new SpeechEngine(
    {
      onFinalSegment: (t) => finals.push(t),
      onInterimText: () => {},
      onStateChange: (s) => statuses.push(s),
    },
    () => MockRecognition,
  );

  // Double-click start before onstart fires must NOT spawn a second instance
  engine.start();
  engine.start();
  assert.equal(created.length, 1);
  assert.equal(engine.getStatus(), 'starting');

  const first = created[0];
  const savedOnResult = first.onresult;
  engine.stop();
  assert.equal(stopCount, 1);
  assert.equal(engine.getStatus(), 'idle');
  assert.equal(first.onresult, null);

  // Even if a stale callback reference fires late, sessionId guard drops it
  savedOnResult?.({
    resultIndex: 0,
    results: {
      length: 1,
      0: { isFinal: true, length: 1, 0: { transcript: 'late stale text' } },
    },
  });
  assert.deepEqual(finals, []);
});

test('serializeAndMeasureRequest measures exact UTF-8 byte length including JSON newline escaping', () => {
  const denseNewlines = '\n'.repeat(12 * 1024 * 1024); // 12 MiB raw -> ~24 MiB escaped in JSON
  const doc: PrepDocument = {
    id: 'd-nl',
    name: 'dense.txt',
    mimeType: 'text/plain',
    textContent: denseNewlines,
    sizeBytes: denseNewlines.length,
    addedAt: Date.now(),
    enabled: true,
  };
  const { byteLength } = serializeAndMeasureRequest({
    model: 'deepseek-flash',
    thinkingLevel: 'MINIMAL',
    mode: 'reply',
    prepDocs: [doc],
    transcript: [],
    screenFrames: [],
  });
  assert.ok(
    byteLength > MAX_REQUEST_PAYLOAD_BYTES,
    `Expected escaped JSON (${byteLength}) to exceed client cap (${MAX_REQUEST_PAYLOAD_BYTES})`,
  );
});

test('cueReducer handles start, delta, empty whitespace, error fallback, abort, and truncation', () => {
  const makeCue = (id: string): CueRecord => ({
    id,
    createdAt: Date.now(),
    mode: 'reply',
    status: 'streaming',
    text: '',
    model: 'gemini-3.5-flash-lite',
    thinkingLevel: 'MINIMAL',
    ttftMs: null,
    totalMs: null,
    frameCount: 0,
    docCount: 0,
    isDemo: false,
  });

  let state = cueReducer(INITIAL_CUE_STATE, { type: 'START', cue: makeCue('c1') });
  state = cueReducer(state, { type: 'DELTA', id: 'c1', delta: '   \n ', ttftMs: null });
  state = cueReducer(state, { type: 'DONE', id: 'c1', totalMs: 500, ttftMs: null });
  assert.equal(state.history[0].status, 'empty');
  assert.equal(state.isStreaming, false);

  // Valid cue followed by an empty error should preserve the valid cue
  state = cueReducer(state, { type: 'START', cue: makeCue('c2') });
  state = cueReducer(state, { type: 'DELTA', id: 'c2', delta: 'Hello world.', ttftMs: 300 });
  state = cueReducer(state, {
    type: 'DONE',
    id: 'c2',
    totalMs: 600,
    ttftMs: 300,
    truncated: true,
  });
  assert.equal(state.history[0].status, 'done');
  assert.equal(state.history[0].truncated, true);

  state = cueReducer(state, { type: 'START', cue: makeCue('c3') });
  state = cueReducer(state, { type: 'ERROR', id: 'c3', message: 'Missing key' });
  assert.equal(state.activeCueId, 'c2');
  assert.equal(state.history.some((c) => c.id === 'c3'), false);
});

test('Express API serves health without CORS, clean demo SSE, JSON 413, and warmup validation', async () => {
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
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

    // Warmup without key returns clean JSON 400
    const warmupRes = await fetch(`${baseUrl}/api/warmup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-flash' }),
    });
    assert.equal(warmupRes.status, 400);
    const warmupJson = (await warmupRes.json()) as { ok: boolean; error: string };
    assert.equal(warmupJson.ok, false);
    assert.match(warmupJson.error, /DeepSeek/);

    // Demo SSE has no fake cachedTokens
    const demoRes = await fetch(`${baseUrl}/api/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat', // legacy alias accepted & normalized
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
    assert.ok(demoBody.includes('deepseek-flash (演示排版)'));
    assert.ok(!demoBody.includes('cachedTokens'));

    // Oversized payload returns clean JSON 413
    const bigString = 'x'.repeat(26 * 1024 * 1024);
    const tooLargeRes = await fetch(`${baseUrl}/api/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ big: bigString }),
    });
    assert.equal(tooLargeRes.status, 413);
    assert.match(tooLargeRes.headers.get('content-type') || '', /application\/json/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
