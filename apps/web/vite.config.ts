import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  build: { outDir: 'dist', emptyOutDir: true },
  // 开发时把 /api 代理到 Fastify，避免跨端口 CORS 问题
  server: {
    // ⚠️ `host: true` 不是随便加的：不写的话 vite 只绑IPv6 `[::1]`，
    // 浏览器把 localhost 解析成 127.0.0.1 时就连不上（实测netstat 只看得到 `[::1]:5173`）。
    host: true,
    port: 5173,
    strictPort: true,   // 5173 被占就直接报错，别静默换端口（换了你开错页面还以为没生效）
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
});
