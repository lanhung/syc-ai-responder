import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import type { RespondRequest, StreamChunkEvent } from '../src/shared/types.js';
import { streamGeminiResponse } from './geminiService.js';

dotenv.config();

const app = express();
const PORT = Number(process.env.API_PORT || 3001);

app.use(cors());
// Support large payloads for PDFs / base64 meeting docs + compressed screen vision frames
app.use(express.json({ limit: '25mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    hasServerApiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
    defaultModel: process.env.DEFAULT_GEMINI_MODEL || 'gemini-4-neon',
  });
});

app.post('/api/respond', async (req, res) => {
  const payload = req.body as RespondRequest;

  if (!payload || !payload.model || !payload.mode) {
    res.status(400).json({ error: 'Invalid request payload' });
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
    await streamGeminiResponse(
      payload,
      process.env.GEMINI_API_KEY,
      emit,
      abortController.signal,
    );
  } catch (err) {
    emit({
      type: 'error',
      message: err instanceof Error ? err.message : 'Unexpected streaming error',
    });
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[syc-ai-responder] API server listening on http://127.0.0.1:${PORT}`);
});
