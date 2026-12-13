import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { getModelSpec, normalizeModelId } from '../src/shared/models.js';
import type { RespondRequest, StreamChunkEvent } from '../src/shared/types.js';
import {
  streamDeepSeekResponse,
  warmupDeepSeekConnection,
} from './deepseekService.js';
import {
  streamDemoResponse,
  streamGeminiResponse,
  warmupGeminiConnection,
} from './geminiService.js';

dotenv.config();

const MAX_JSON_MB = 25;
const MAX_PAYLOAD_BYTES = MAX_JSON_MB * 1024 * 1024;

export function createApp() {
  const app = express();

  app.use(express.json({ limit: `${MAX_JSON_MB}mb` }));

  app.get('/api/health', (_req, res) => {
    const defaultModel = normalizeModelId(
      process.env.DEFAULT_MODEL || process.env.DEFAULT_GEMINI_MODEL,
    );
    res.json({
      ok: true,
      hasServerApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      hasServerDeepSeekKey: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
      defaultModel,
      maxPayloadBytes: MAX_PAYLOAD_BYTES,
    });
  });

  app.post('/api/warmup', async (req, res) => {
    const body = (req.body || {}) as { model?: string; apiKey?: string };
    const model = normalizeModelId(body.model);
    const spec = getModelSpec(model);

    if (spec.provider === 'deepseek') {
      const apiKey = body.apiKey?.trim() || process.env.DEEPSEEK_API_KEY?.trim();
      if (!apiKey) {
        res.status(400).json({ ok: false, error: '未配置 DeepSeek API Key' });
        return;
      }
      const result = await warmupDeepSeekConnection(apiKey);
      res.status(result.ok ? 200 : 502).json(result);
      return;
    }

    const apiKey = body.apiKey?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(400).json({ ok: false, error: '未配置 Gemini API Key' });
      return;
    }
    const result = await warmupGeminiConnection(model, apiKey);
    res.status(result.ok ? 200 : 502).json(result);
  });

  app.post('/api/respond', async (req, res) => {
    const rawPayload = req.body as RespondRequest;

    if (!rawPayload || !rawPayload.model || !rawPayload.mode) {
      res.status(400).json({ error: '请求参数不完整，缺少 model 或 mode。' });
      return;
    }

    const normalizedModel = normalizeModelId(rawPayload.model);
    const payload: RespondRequest = { ...rawPayload, model: normalizedModel };
    const spec = getModelSpec(normalizedModel);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const emit = (event: StreamChunkEvent) => {
      if (res.writableEnded) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    try {
      if (payload.demoMode) {
        await streamDemoResponse(payload, emit, abortController.signal);
      } else if (spec.provider === 'deepseek') {
        await streamDeepSeekResponse(
          payload,
          process.env.DEEPSEEK_API_KEY,
          emit,
          abortController.signal,
        );
      } else {
        await streamGeminiResponse(
          payload,
          process.env.GEMINI_API_KEY,
          emit,
          abortController.signal,
        );
      }
    } catch (err) {
      emit({
        type: 'error',
        message: err instanceof Error ? err.message : '流式处理发生异常',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      _req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        res.status(413).json({
          error: `本次请求内容超过 ${MAX_JSON_MB} MiB 上限，请取消勾选部分大文件或减少截屏帧数后重试。`,
        });
        return;
      }
      if (err?.type === 'entity.parse.failed' || err?.status === 400) {
        res.status(400).json({ error: '请求体 JSON 格式无效。' });
        return;
      }
      res.status(err?.status || 500).json({
        error: err?.message || '服务端内部错误',
      });
    },
  );

  return app;
}

const isDirectEntry =
  process.argv[1] &&
  (process.argv[1].endsWith('server/index.ts') ||
    process.argv[1].endsWith('server/index.js'));

if (isDirectEntry) {
  const PORT = Number(process.env.API_PORT || 3001);
  const app = createApp();
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`[syc-ai-responder] API server listening on http://127.0.0.1:${PORT}`);
  });
}
