import type { Plugin } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { IMAGE_MODELS, TEXT_MODELS } from './services/aiModels';

// Only for same-origin local development. Static builds never receive the developer key.
export function geminiDevServer(key?: string): Plugin {
  return {
    name: 'roomwise-local-gemini',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/roomwise/generate', async (req, res) => {
        const host = req.headers.host ?? '';
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
        if (!local || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
            req.headers.origin !== 'http://' + host || req.method !== 'POST' ||
            req.headers['content-type'] !== 'application/json') {
          res.writeHead(403).end();
          return;
        }
        if (!key) { res.writeHead(401).end(); return; }
        res.setHeader('Cache-Control','no-store');
        try {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 24 * 1024 * 1024) { res.writeHead(413).end(); return; }
            chunks.push(chunk);
          }
          const { model, contents, config } = JSON.parse(Buffer.concat(chunks).toString());
          if (![...TEXT_MODELS, ...IMAGE_MODELS].includes(model) || !contents) {
            res.writeHead(400).end();
            return;
          }
          const ai = new GoogleGenAI({ apiKey: key });
          const { candidates, usageMetadata, modelVersion } = await ai.models.generateContent({
            model, contents, config: {
              systemInstruction: config?.systemInstruction,
              imageConfig: config?.imageConfig,
            },
          });
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ candidates, usageMetadata, modelVersion }));
        } catch (error) {
          const status = Number((error as {status?: number}).status);
          res.writeHead(error instanceof SyntaxError ? 400 : status >= 400 && status < 600 ? status : 502).end();
        }
      });
    },
  };
}
