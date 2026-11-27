import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// "/ollama/..." -> http://localhost:11434/... so tablets on the LAN reach Ollama through the dev server.
// The browser's Origin header is dropped so Ollama never needs OLLAMA_ORIGINS for proxied calls.
const proxy = {
  '/ollama': {
    target: 'http://localhost:11434',
    changeOrigin: true,
    rewrite: (p) => p.replace(/^\/ollama/, ''),
    configure: (px) => { px.on('proxyReq', (req) => req.removeHeader('origin')); },
  },
};
export default defineConfig({ plugins: [react()], server: { proxy }, preview: { proxy } });
