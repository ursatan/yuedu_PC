/**
 * `apps/server` 测试的共享脚手架（R40 / B5-1 §3）
 *
 * 统一的对象是「每个测试文件各写一份的临时目录 / 临时脚本工厂」——此前有 5 份：
 *   · `live-store.test.ts` / `epg-sources.test.ts` / `site-customize-568.test.ts` 各一份 `withStore`
 *     （只是 `mkdtemp` + `try/finally rmSync` 的包装，签名与参数顺序还不一致）；
 *   · `batch-runner-746.test.ts` / `batch-runner-753.test.ts` 各一份 `makeChild`
 *     （把一段假子进程源码写进临时目录，前缀不同）。
 *
 * ⚠️ **为什么不叫 `makeCtx`**：任务书 §3 里的 `git grep -c '^function makeCtx'` 指的是
 * `EngineContext` 工厂，而 `apps/server` **一个都没有**（实测 0）；那 66 份散在
 * `packages/{core,engine-*}/src/__tests__`，签名各不相同（`makeCtx()` / `makeCtx(html)` /
 * `makeCtx(http)` / `makeCtx(pages)` / `makeCtx(init)` …），且 engine 测试**不能**反向 import
 * `apps/server`；要真统一得给 core 加一个 `@yuedu/core/testing` 导出（或独立 `packages/testkit`），
 * 属跨包 API 变更 ⇒ 本轮不动（理由与清单见 R40 报告 §3）。
 * 这里只收敛**本包内**真实存在的 5 份重复脚手架。
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 在临时目录里跑一段同步测试，跑完（含抛错）删目录。
 *
 * @param prefix `mkdtemp` 前缀（保留原测试的 `yuedu-xxx-` 形态，失败时好定位是谁漏删了目录）
 */
export function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    // R41：Windows 句柄未释放时 `rmSync` 会抛 EBUSY/EPERM（R40 的 login-window 红就卡在这里）。
    // 重试 3 次 × 50ms，仍失败才抛，并在消息里点名目录 —— 让「删不掉」与「断言错」不再混淆。
    let lastErr: unknown;
    for (let i = 0; i < 3; i += 1) {
      try {
        rmSync(dir, { recursive: true, force: true });
        lastErr = undefined;
        break;
      } catch (err) {
        lastErr = err;
        const until = Date.now() + 50;
        while (Date.now() < until) {
          /* 同步 API 没有更轻的等待手段，只在失败路径付出 */
        }
      }
    }
    if (lastErr) {
      const e = lastErr as NodeJS.ErrnoException;
      throw new Error(`withTempDir: 临时目录删除失败（${e.code ?? 'unknown'}）：${dir}`);
    }
  }
}

/**
 * 把一段假子进程源码写进临时目录，返回可直接喂给 `createBatchRunner` 的入口路径。
 *
 * 调用方负责收尾（这些测试要**接着**用 `dir` 断言/重启，不能用 `withTempDir` 的自动删除）；
 * 前缀保留各自编号（`yuedu-batch-746-` / `-753-`），便于残留目录归因。
 */
export function writeTempScript(prefix: string, body: string): { entry: string; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const entry = join(dir, 'fake-child.mjs');
  writeFileSync(entry, body, 'utf8');
  return { entry, dir };
}

/* ==================== 起真 app / 假上游（行为断言用） ==================== */

export interface UpstreamRoute {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array;
}

/**
 * 本地假上游：按 pathname 精确匹配返回固定字节。
 *
 * 为什么不用外网：`/api/proxy` 的接线判据（缓存头分流、文档补丁闸门）只关心
 * 「上游的 content-type / body 形状 → 我们的响应」，本地服务能把这条链跑通且不联网。
 */
export async function startUpstream(
  routes: Record<string, UpstreamRoute>,
): Promise<{ origin: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    const route = routes[path];
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(route.status ?? 200, route.headers ?? {});
    res.end(route.body ?? '');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

export interface ServerAppHandle {
  /** `FastifyInstance`（这里不 import 它的类型，避免 helper 依赖 fastify 的导出面） */
  app: { inject: (opts: { method?: string; url: string; headers?: Record<string, string>; payload?: string | Buffer }) => Promise<{ statusCode: number; headers: Record<string, unknown>; body: string }> };
  dataDir: string;
  stop: () => Promise<void>;
}

/**
 * 起一只**真的**服务端（`createApp()` + `ready()`，不 `listen`），走 `inject` 发请求。
 *
 * 环境变量必须在 `import('../app')` **之前**落位（`app.ts` 模块级就读 DATA_DIR 等），
 * 所以这里用动态 import；node:test 每个测试文件是独立子进程，互不污染。
 * 后台件（stall 监视 / 日志落盘 / 批处理子进程 / 巡检）一律关掉，避免测试留下常驻句柄。
 */
export async function startServerApp(env: Record<string, string> = {}): Promise<ServerAppHandle> {
  const dataDir = mkdtempSync(join(tmpdir(), 'yuedu-r40-srv-data-'));
  const distDir = mkdtempSync(join(tmpdir(), 'yuedu-r40-srv-dist-'));
  mkdirSync(join(distDir, 'assets'), { recursive: true });
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body>r40</body></html>', 'utf8');
  Object.assign(process.env, {
    YUEDU_DATA_DIR: dataDir,
    YUEDU_WEB_DIST: distDir,
    YUEDU_STALL_WATCH: '0',
    YUEDU_LOG_SINK: '0',
    YUEDU_BATCH_PROCESS: '0',
    YUEDU_DOCTOR_PATROL: '0',
    YUEDU_PATROL: '0',
    ...env,
  });
  const { createApp } = await import('../../app');
  const handle = createApp();
  await handle.app.ready();
  return {
    app: handle.app as unknown as ServerAppHandle['app'],
    dataDir,
    stop: async () => {
      try {
        await handle.app.close();
      } finally {
        handle.dispose();
        rmSync(dataDir, { recursive: true, force: true });
        rmSync(distDir, { recursive: true, force: true });
      }
    },
  };
}
