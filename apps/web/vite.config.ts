import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  build: { outDir: 'dist', emptyOutDir: true },
  // 开发时把 /api 代理到 Fastify，避免跨端口 CORS 问题
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
});
