/**
 * @yuedu/server —— **进程入口**（只剩启动）
 *
 * 装配（Fastify 实例 / 全部路由 / 各存储）在 `app.ts` 的 `createApp()` 里 —— 那里不监听端口，
 * 因此可以 `import` 后直接 `app.inject()`（见 `src/__tests__/app-smoke.test.ts`）。
 * 本文件只负责「进程级」的事：listen、PID 文件、退出收尾、未捕获异常。
 *
 * ★ 拆分前后行为一致：日志顺序、listen 参数、信号与崩溃处理逐行搬移，未改判据。
 */
// ★ R88 `P2-7`：这一行必须排在**所有** import 之前 —— `./app` 在模块顶层就读 `PORT` /
//   `YUEDU_DATA_DIR`，校验晚一步就没有意义（ESM 的 import 求值顺序 = 书写顺序）。
import './env-boot';
import fs from 'node:fs';
import path from 'node:path';
import { trackStart } from './stall-watch';
import { recordCrash } from './crash-log';
import { createApp } from './app';
// R108（F-02）：启动打点（`YUEDU_BOOT_TRACE=1`）
import { bootMark } from './boot-trace';

const { app, port, crashLogDir, onListened, dispose } = createApp();
bootMark('index.ts：createApp 返回（准备 listen）');

/* `#477`：listen 段本身也纳入埋点 —— 端口绑定与 fastify 就绪之间的同步停摆
   （曾见「启动后第一次可读就 recover 70s」）以前没有任何动作可归因。 */
const endBootListen = trackStart('boot:listen');
app.listen({ port, host: '127.0.0.1' })
  .then(() => {
    endBootListen();
    bootMark('index.ts：listen 成功');
    /**
     * `#893w` **自报构建时间**：今天反复出现「服务端改了但用户重启的仍是旧 bundle」
     * （懂片 990 集、三站分类空都撞过）。启动时把脚本文件 mtime 打出来，
     * 一眼就能判断跑到是不是最新构建，不用靠猜。
     */
    try {
      const self = process.argv[1] ?? '';
      const st = fs.statSync(self);
      console.log(`[yuedu] 服务端构建于 ${st.mtime.toLocaleString('zh-CN')}（${path.basename(self)}）`);
    } catch { /* 拿不到就算了，不阻断启动 */ }
    console.log(`[yuedu] server listening on http://127.0.0.1:${port}`);
    onListened();
  })
  .catch((e: unknown) => {
    endBootListen();
    throw e;
  });

// 进程级容错：未捕获的异步异常只记日志，不让整个服务退出（桌面/浏览器都会因此黑屏）
//
// ⚠️ 这里**刻意不关**交互式登录窗口：用户很可能正在窗口里做安全验证（扫码/短信/点选），
// 开发期一次服务重启就把窗口收掉等于把用户的输入毁掉。profile 是持久的，
// 重启后 `ensureSession` 会按 `DevToolsActivePort` **重新接管**同一只浏览器，窗口与登录态继续可用
// （这正是「页面还没操作完就被关掉」那条反馈的根因之一）。
for (const sig of ['SIGINT', 'SIGTERM', 'exit'] as const) {
  process.on(sig, () => {
    /**
     * `#757` E：**KV 的异步写队列必须先 flush** —— 否则 300ms 防抖窗口内/写线程在飞的
     * 源变量、登录信息、章节缓存会在「保存后立刻重启」时丢掉（与 `#507` 源覆盖层同一条纪律）。
     * `flushSync()` 把最终快照排到写线程队尾并等它落完（FIFO ⇒ 文件最终态 = 此刻内存态）。
     */
    dispose();
  });
}
// `#210`：此前只有 console——窗口一关证据就没了，桌面端更没有控制台。
// 双路：console 照旧（开发时看得见）+ recordCrash（ring + data/logs/crash-*.log）。
// ★ 保持「不退出」的原行为：Fastify 服务偶发空指针就退出，比留着它更伤（用户正在看书）。
process.on('unhandledRejection', (r) => {
  console.error('[yuedu] unhandledRejection:', r);
  recordCrash('unhandledRejection', r, crashLogDir);
});
process.on('uncaughtException', (e) => {
  console.error('[yuedu] uncaughtException:', e);
  recordCrash('uncaughtException', e, crashLogDir);
});
