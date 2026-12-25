import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// WebXR needs a secure context. On the Quest, open https://<your-pc-ip>:5173 and accept the
// self-signed certificate once. Set HTTP=1 to serve plain http (e.g. when using `adb reverse`).
const useHttps = !process.env.HTTP;

// Static hosting without the Node server (npm run build:static): leaderboards stay on the device.
if (process.argv.includes('static')) process.env.VITE_OFFLINE = '1';

export default defineConfig({
  // GitHub Pages serves the project under /<repo>/; the deploy workflow sets BASE_PATH.
  base: process.env.BASE_PATH || '/',
  plugins: useHttps ? [basicSsl()] : [],
  server: {
    host: true,
    proxy: { '/api': 'http://localhost:8787' },
  },
  preview: {
    host: true,
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
});
