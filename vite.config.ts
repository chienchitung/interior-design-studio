import { geminiDevServer } from './geminiDevServer';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode, command }) => {
    const env = loadEnv(mode, '.', '');
    return {
      server: {
        port: 3000,
        host: '127.0.0.1',
      },
      plugins: [react(), geminiDevServer(env.GEMINI_API_KEY)],
      define: {
        __LOCAL_AI__: JSON.stringify(command === 'serve' && Boolean(env.GEMINI_API_KEY)),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      build: {
        rollupOptions: {
          output: {
            manualChunks(id) {
              if (id.includes('node_modules/@google/genai')) return 'ai-vendor';
              if (id.includes('node_modules/three')) return 'three-vendor';
              if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react-vendor';
            },
          },
        },
      }
    };
});
