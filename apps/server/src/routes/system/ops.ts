/**
 * 进程运维路由（`/api/system/*`；Task5 二次拆分：
 * `routes/system.ts` → `routes/system/{assets,diag,shelf,ops}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，5 段）：`GET /api/system/errors`、`GET /api/system/identity`、
 * `POST /api/system/shutdown`、`POST /api/system/flush`、`POST /api/system/restart`。
 *
 * 搬移纪律：重启 / 停止两个端点的**进程语义一行不改** ——
 * `spawn(process.execPath, process.execArgv + argv[1]…)` + `detached` + 日志重定向、
 * `YUEDU_MANAGED_BY_SHELL` / `YUEDU_RESTART_BY_SHELL` / 退出码 42 三档分支、
 * `waitForSelf` 探活失败后**恢复监听**的兜底，全部逐字保留；
 * PID 文件仍由 `app.ts` 持有 `clearPidFile()` 并注入（删 PID 与 `app.close()` 的顺序是探针实证），
 * 本文件只调用。
 */
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createFileKeyValueStore } from '@yuedu/core';
import { recentCrashes, listCrashLogs } from '../../crash-log';
import { isCrossOriginRequest } from '../../proxy-private-guard';
import type { BatchRunner } from '../../batch-runner';

export interface OpsRoutesDeps {
  dataDir: string;
  port: number;
  sourceDbFile: string;
  kvStore: ReturnType<typeof createFileKeyValueStore>;
  batchRunner: BatchRunner;
  crashLogDir: string;
  clearPidFile(): void;
}

/**
 * `#R35` 破坏性端点的**来源校验**（`shutdown` / `restart` / `flush` 共用）。
 *
 * 缺陷：全局 CORS hook 只设响应头、不拒请求 ⇒ 本机任意网页用 `text/plain` 简单 POST
 * （不触发预检）就能让服务停机，打断正在进行的导入/备份。
 *
 * 判据复用 `proxy-private-guard.ts:254` 的 `isCrossOriginRequest`（带 `Origin` 即跨源候选），
 * 再放行同源：`Origin` 的 host 与本机 `Host` 相等（桌面端 `http://127.0.0.1:<port>` 属同源）。
 * 无 `Origin`（桌面主进程 / 本机 curl / 同源 fetch）照旧放行 —— 只拒跨源。
 */
export function crossOriginBlocked(req: FastifyRequest): boolean {
  if (!isCrossOriginRequest(req.headers as Record<string, unknown>)) return false;
  try {
    return new URL(String(req.headers.origin)).host !== String(req.headers.host ?? '');
  } catch {
    return true; // `Origin: null` / 非法值 ⇒ 按跨源处理
  }
}

/** 403 分支的唯一出口（三个端点返回体除这里之外一行不改） */
function forbidIfCrossOrigin(req: FastifyRequest, reply: FastifyReply): boolean {
  if (!crossOriginBlocked(req)) return false;
  void reply.code(403).send({ ok: false, error: 'CROSS_ORIGIN_FORBIDDEN', message: '该端点只接受本机同源调用' });
  return true;
}

export function registerOpsRoutes(app: FastifyInstance, deps: OpsRoutesDeps): void {
  const {
    dataDir: DATA_DIR, port: PORT, sourceDbFile: SOURCE_DB_FILE, kvStore, batchRunner, crashLogDir: CRASH_LOG_DIR,
    clearPidFile,
  } = deps;

/** 最近崩溃/大错（内存 ring，跨重启要看 data/logs/crash-*.log） */
app.get('/api/system/errors', async () => ({
  recent: recentCrashes(20),
  logDir: CRASH_LOG_DIR,
  files: listCrashLogs(CRASH_LOG_DIR),
}));

/**
 * **运行形态与实例身份**（只读）。
 *
 * 端口只能证明「有东西在听」，不能证明「这是同一套悦读、同一份数据」。
 * 桌面端与 `start-server.bat` 都拿它做复用/互斥判定：
 *   · `mode=desktop`：由 Electron 外壳托管（`YUEDU_MANAGED_BY_SHELL=1`）；
 *   · `mode=standalone`：裸 node（`start-server.bat` / 手动启动）。
 * `instanceId` 取数据目录的短哈希 —— 两端界面同时显示它，用户可直接比对是否同一套。
 */
const SERVER_MODE = process.env.YUEDU_MANAGED_BY_SHELL === '1' ? 'desktop' : 'standalone';
const SERVER_INSTANCE_ID = createHash('sha1').update(path.resolve(DATA_DIR)).digest('hex').slice(0, 8);
const SERVER_STARTED_AT = new Date().toISOString();

/**
 * 探测「另一套默认端口」上的身份（只读、best-effort）。
 *
 * 只用于界面上的「两端是否共用同一数据目录」提示；握手/互斥判定**不依赖**它
 * （那两条路径必须只看本进程自己的身份）。结果缓存 10s，避免每次开页面都扫端口。
 */
let peerIdentityCacheAt = 0;
let peerIdentityCache: unknown = null;
const PEER_IDENTITY_TTL_MS = 10_000;
async function probePeerIdentity(): Promise<unknown> {
  const peerPort = PORT === 3000 ? 3100 : (PORT === 3100 ? 3000 : null);
  if (!peerPort) return null;
  const now = Date.now();
  if (now - peerIdentityCacheAt < PEER_IDENTITY_TTL_MS) return peerIdentityCache;
  peerIdentityCacheAt = now;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 600);
  try {
    const r = await fetch(`http://127.0.0.1:${peerPort}/api/system/identity`, { signal: ac.signal });
    peerIdentityCache = r.ok ? await r.json() : null;
  } catch {
    peerIdentityCache = null;
  } finally {
    clearTimeout(timer);
  }
  return peerIdentityCache;
}

app.get<{ Querystring: { peer?: string } }>('/api/system/identity', async (req) => {
  const payload = {
    app: 'yuedu',
    mode: SERVER_MODE,
    instanceId: SERVER_INSTANCE_ID,
    pid: process.pid,
    port: PORT,
    dataDir: path.resolve(DATA_DIR),
    sourceDb: SOURCE_DB_FILE,
    startedAt: SERVER_STARTED_AT,
  };
  // `?peer=1` 才扫另一套默认端口；握手路径保持零副作用、低延迟
  return String(req.query?.peer ?? '') === '1'
    ? { ...payload, peer: await probePeerIdentity() }
    : payload;
});

/**
 * `#246` **「请重启我」的退出码**。
 *
 * `start-server.bat` 在循环里跑 node，并用 `if errorlevel 42` 判断「这次退出是用户点了重启」
 * ⇒ 于是重启在**同一个控制台窗口**里发生（而不是服务端 detached 拉一个无窗口的孤儿）。
 * 选 42 而不是 0/1：0 是正常退出、1 是启动失败，都不该触发重启。
 */
const RESTART_EXIT_CODE = 42;

/**
 * **`#242` 停止服务**（侧栏底部「停止」按钮，与「重启」成对）。
 *
 * ## 为什么必须有这个端点
 * `#225` 的重启端点用 `detached: true` 拉起新进程（否则它会随父进程一起没）。
 * 代价是**新进程没有控制台** ⇒ 用户「关掉 cmd 窗口」这个动作**杀不掉它**
 * （2026-10-03 实测：占用 3000 的 PID 23304 其 PPID 12816 已 GONE，典型的孤儿）。
 * 于是用户重开 bat 被挡，而页面上又还显示在线 —— 只能去任务管理器手工找。
 * 这个端点让「停掉它」变成界面上一个按钮。
 *
 * ## 兜底：`managed`（Electron 外壳托管）时**不停**
 * 外壳有看门狗（server 退出 3s 后自动拉起）⇒ 单纯 exit 只会原地复活。
 * 这种情况下返回 `mode: 'shell'` 并明确告诉用户「桌面外壳会自动拉起，请退出桌面程序」。
 */
app.post('/api/system/shutdown', async (req, reply) => {
  if (forbidIfCrossOrigin(req, reply)) return; // `#R35`：跨源网页不得停服务
  const managed = process.env.YUEDU_MANAGED_BY_SHELL === '1';
  if (managed) {
    reply.send({
      ok: false,
      mode: 'shell',
      message: '服务由桌面外壳托管，退出后会被自动拉起 —— 请直接退出桌面程序（它会一并带走服务）',
    });
    return;
  }
  // 先回响应再退出，否则浏览器只看到「连接被重置」，分不清是停成功还是崩了
  reply.send({ ok: true, mode: 'exit', pid: process.pid });
  setTimeout(() => {
    // ★ 顺序要紧：**先清 PID 文件，再 `app.close()`**（探针实测踩出来的）。
    //   `app.close()` 要等所有连接关掉，而**本端点自己那条 keep-alive 连接还没断**
    //   ⇒ 它可能长时间挂着，于是排在后面的 `clearPidFile()` 永远等不到执行，
    //   留下一个指向已死进程的 PID 文件（下次 `start-server.bat` 会拿它当「占用者」判断依据）。
    clearPidFile();
    void (async () => {
      // `#746` 批处理子进程随服务一起停（子进程侧也有 `disconnect` 兜底，这里是显式路径）
      try {
        await batchRunner.stop();
      } catch {
        /* 关停失败不影响退出 */
      }
      try {
        await app.close();
      } catch (e) {
        console.warn('[shutdown] 关闭监听出错（不影响退出）：', e instanceof Error ? e.message : String(e));
      }
      process.exit(0);
    })();
  }, 150);
});

/**
 * `#757` E **显式落盘端点**（桌面外壳关闭前调用）。
 *
 * ## 为什么需要
 * Windows 下 `child.kill()` 等价于 `TerminateProcess` ⇒ 服务端的 `process.on('exit'/'SIGTERM')`
 * **不会执行**，`kv.json` 里 300ms 防抖窗口内/写线程在飞的最后一次源变量、登录信息、章节缓存
 * 只能靠这条 RPC 先 flush。桌面端在 `before-quit` 里等它响应之后再杀服务进程。
 */
app.post('/api/system/flush', async (req, reply) => {
  if (forbidIfCrossOrigin(req, reply)) return; // `#R35`：跨源网页不得触发落盘
  try {
    await kvStore.flush();
    reply.send({ ok: true, kv: kvStore.stats() });
  } catch (e) {
    reply.code(500).send({ ok: false, message: e instanceof Error ? e.message : String(e), kv: kvStore.stats() });
  }
});

/**
 * **`#225` 重启服务**（侧栏底部「重启」按钮）。
 *
 * ⚠️ 两种运行形态必须分开处理，否则会**起两份服务抢同一个端口**：
 *  ① **Electron 外壳托管**（`YUEDU_MANAGED_BY_SHELL=1`，由 `apps/desktop/main.js` 注入）：
 *     外壳有看门狗（server 退出 3s 后自动拉起）⇒ 这里**只退出**，让外壳去拉；
 *  ② **裸 node**（`start-server.bat` 直跑 bundle）：没有看门狗 ⇒ 自己拉一个新进程再退出。
 *
 * 为什么前端要这个：改完前端要 rebuild + 重启才生效（本仓无热更新），
 * 让用户回到桌面去关 cmd 窗口再双击 bat，是纯体力活。
 */
app.post('/api/system/restart', async (req, reply) => {
  if (forbidIfCrossOrigin(req, reply)) return; // `#R35`：跨源网页不得重启服务
  const managed = process.env.YUEDU_MANAGED_BY_SHELL === '1';
  /**
   * `#246` **`start-server.bat` 托管**（`YUEDU_RESTART_BY_SHELL=1`，由 bat 注入）。
   *
   * ## 为什么要有第三档（用户 2026-10-03 19:22 实测报的现象）
   * 原来只有两档：Electron 托管 / 「裸 node 自己 detached 拉一份」。走 detached 那档时：
   *   旧进程退出 → bat 的 `pause` 打印「请按任意键继续」→ 用户一按回车**窗口就关了**
   *   → 而新进程是 `detached + windowsHide` 的**无窗口进程** ⇒ 用户从此**没有任何控制台**。
   * 更糟的是 bat 顶部那行注释「closing this window stops the server」在重启后**已不成立**
   *   （关窗口杀的是 bat，server 照样跑），文档与实际相反 ⇒ 下次还会踩。
   *
   * ## 这一档的做法：**不自己拉进程，只退出并给一个约定的退出码**
   * 服务端 `app.close()` 后 `process.exit(42)`；bat 用 `if errorlevel 42` 接住，
   * 在**同一个窗口里**重新跑一遍 node ⇒
   *   · 控制台一直在，日志直接看得见（不必去 `data/server-restart.log` 里翻）；
   *   · 不产生孤儿进程，关窗口**真的**能停服务（与 bat 顶部那句一致了）；
   *   · 也不需要「detached 拉起 + 探活 + 失败回滚」那一整套（探活仍保留给 detached 档兜底）。
   */
  const byBat = process.env.YUEDU_RESTART_BY_SHELL === '1';
  if (!managed && !byBat) {
    // 把「自己是怎么被启动的」原样复制一份给新进程：
    // execArgv = node 自己的参数（如 --max-old-space-size=4096，丢了会 OOM），
    // argv[1] = 脚本，argv.slice(2) = 脚本后面的参数。
    const script = process.argv[1] ? path.resolve(process.argv[1]) : '';
    if (!script || !fs.existsSync(script)) {
      reply.code(500);
      return { ok: false, mode: 'respawn', message: `找不到启动脚本（argv[1]=${process.argv[1] ?? '空'}）—— 请手动重启服务` };
    }
    // 日志落文件：★ detached 进程**没有控制台**（窗口里看不到输出），不落盘的话
    // 新服务一旦出问题就无从查起 —— 这正是「点了重启，服务没了」最难查的原因。
    const logFile = path.join(DATA_DIR, 'server-restart.log');
    let out: number | 'ignore' = 'ignore';
    try {
      out = fs.openSync(logFile, 'a');
      fs.writeSync(out, `\n[restart] ${new Date().toISOString()} 由重启端点拉起新进程（原 pid=${process.pid}）\n`);
    } catch {
      out = 'ignore'; // 打不开日志文件也不能让重启失败
    }
    try {
      const child = spawn(process.execPath, [...process.execArgv, script, ...process.argv.slice(2)], {
        cwd: process.cwd(),
        env: process.env,
        // ★★ 必须 detached：**非 detached 的子进程会随父进程一起没**
        //    （实测：旧进程 exit 后新进程随即消失，服务就此没了 —— 比不重启还糟）。
        //    detached 的代价是没有控制台 ⇒ 所以上面把 stdio 重定向到日志文件。
        detached: true,
        stdio: ['ignore', out, out],
        windowsHide: true,
      });
      // 失败必须留痕：否则「点了重启，服务没了」会变成最难查的一类问题
      child.on('error', (e) => console.warn('[restart] 拉起新进程失败：', String(e)));
      // ★ 新进程**立刻退出**也是失败（拉起成功但启动崩了）：只看 error 事件会漏掉这一类
      child.on('exit', (code, sig) =>
        console.warn(`[restart] 新进程退出：code=${code ?? '-'} signal=${sig ?? '-'}`),
      );
      console.log(`[restart] 已拉起新进程 pid=${child.pid}（${script}）`);
      console.log(`[restart] 新进程日志：${logFile}`);
      child.unref();
    } catch (e) {
      reply.code(500);
      return { ok: false, mode: 'respawn', message: `拉起新进程失败：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  // ★ 先回响应再退出 —— 否则前端只收到「连接被重置」，分不清是重启成功还是服务崩了
  reply.send({ ok: true, mode: managed ? 'shell' : byBat ? 'bat' : 'respawn' });
  setTimeout(() => {
    void (async () => {
      // 关监听 ⇒ 端口立刻释放（不关的话新进程会 EADDRINUSE，表现为「重启后打不开」）
      await app.close();
      if (managed) {
        // 外壳有看门狗（server 退出 3s 后自动拉起）⇒ 退出即可，别自己再拉一份
        process.exit(0);
      }
      // ★★ `#246` bat 托管：只退出，**由 bat 在同一窗口重新拉起**（见上面的说明）
      if (byBat) {
        console.log('[restart] 退出码 42 ⇒ 由 start-server.bat 在本窗口重新拉起（控制台保留）');
        process.exit(RESTART_EXIT_CODE);
      }
      // ★★ 探活后再退：新进程真起来了才 exit。**不能**「spawn 完就 exit」——
      //    那样一旦拉起失败，用户面对的就是「点了重启，服务没了」，且无从查起。
      const up = await waitForSelf(20000);
      if (up) { process.exit(0); return; }
      // 失败兜底：**把服务恢复回来**，别让「点了一下按钮」变成一次事故
      console.warn('[restart] 新进程 20s 内没有起来 ⇒ 恢复原进程监听（自动重启失败）');
      try {
        await app.listen({ port: PORT, host: '127.0.0.1' });
      } catch (e) {
        console.error('[restart] 恢复监听也失败：', String(e));
      }
    })();
  }, 200);
});

/** 探活「自己这个端口上是不是有新进程在听」：旧进程已 `app.close()`，能响应的只可能是新进程 */
async function waitForSelf(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/diag`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch {
      // 还没起来，继续等
    }
    await new Promise((res) => setTimeout(res, 400));
  }
  return false;
}
}
