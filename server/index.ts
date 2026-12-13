import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { RespondRequest, StreamChunkEvent } from '../src/shared/types.js';
import { streamDeepSeekResponse } from './deepseekService.js';
import { streamDemoResponse, streamGeminiResponse } from './geminiService.js';

dotenv.config();

const MAX_JSON_MB = 25;
const MAX_PAYLOAD_BYTES = MAX_JSON_MB * 1024 * 1024;

export function createApp() {
  const app = express();

  // Same-origin proxy via Vite dev/preview; no wide-open CORS headers needed for local personal use.
  app.use(express.json({ limit: `${MAX_JSON_MB}mb` }));

  app.get('/api/health', (_req, res) => {
    const defaultModel =
      process.env.DEFAULT_MODEL ||
      process.env.DEFAULT_GEMINI_MODEL ||
      'gemini-3.5-flash-lite';
    res.json({
      ok: true,
      hasServerApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      hasServerDeepSeekKey: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
      defaultModel,
      maxPayloadBytes: MAX_PAYLOAD_BYTES,
    });
  });

  app.post('/api/respond', async (req, res) => {
    const payload = req.body as RespondRequest;

    if (!payload || !payload.model || !payload.mode) {
      res.status(400).json({ error: '请求参数不完整，缺少 model 或 mode。' });
      return;
    }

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
      } else if (payload.model === 'deepseek-chat') {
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

  // Return clean JSON errors for 413 Payload Too Large or malformed JSON instead of raw HTML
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
