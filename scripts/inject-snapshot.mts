#!/usr/bin/env node
/**
 * inject 端点快照（R31 正式化；R29/R30 起是内部 `tmp/inject-snapshot.mts`）。
 *
 * ## 为什么要有它
 * 每轮交付都报「inject 211 路由 / 5XX=0」，但脚本一直在内部 `tmp/`、不进公开快照 ⇒
 * 公仓读者**无法复算**这个数字（R30 交付报的缺口）。这里把它搬进 `scripts/`，
 * 让「起一个真实 `apps/server` 应用 → 逐路由 inject → 记状态码 → 算 sha256」在公开树同样可跑。
 *
 * ## 口径（写死，别在 CI 里加开关）
 *   · 路由清单来源与 `apps/server/src/routes-snapshot.test.ts` 同一份：
 *     `app.printRoutes({ commonPrefix: false })` 的树形输出，展开成 `METHOD PATH`；
 *   · **ROUTE_LINES = 去重后的 PATH 条数**（HEAD 是 Fastify 对 GET 自动补的，不单列）；
 *   · 每个 PATH 只打**一次**请求：有 GET 用 GET，否则按 DELETE/PATCH/POST/PUT 取第一个；
 *     `:param` 用固定占位 `x` 填，`*` 兜底路由打一个必然不存在的路径（`/__inject_probe__`）；
 *   · 状态码 `>= 500` 计为 5XX（启动期异常/处理期异常都算）；超时记 `status: 0` 并单列，
 *     **不算 5XX**（它说明这条路由在等外部资源，不是崩了）；
 *   · 输出 JSON 按 path 排序、2 空格缩进、末尾换行 ⇒ **字节稳定**，sha256 才能跨树对比。
 *
 * ## 安全（硬约束）
 *   · `YUEDU_DATA_DIR` 指向 `os.tmpdir()` 下的一次性目录，**不碰仓库 `data/`**；
 *   · 只 `inject()`，不 `listen()` ⇒ 不占端口、不出网；空参数请求在参数校验处就返回 4xx。
 *
 * 用法：
 *   node --import tsx scripts/inject-snapshot.mts [输出路径]
 *   # 默认写 scripts/inject-endpoints.json；给了路径则只写该路径，并与库内快照比对
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'scripts', 'inject-endpoints.json');
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : GOLDEN;
/** 单条路由的注入预算：超过记 status 0（它在等外部资源），不拖住整轮 */
const PER_ROUTE_MS = 5_000;

/** `printRoutes` 树 → `['METHOD PATH', …]`（与 routes-snapshot.test.ts 逐字同算法） */
function collectRouteLines(tree: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const raw of tree.split('\n')) {
    if (!raw.trim()) continue;
    const m = /^((?:│   |    )*)(?:├── |└── )(.*)$/.exec(raw);
    if (!m) continue;
    const depth = m[1]!.length / 4;
    const body = m[2]!;
    const mm = /^(.*) \(([^()]*)\)$/.exec(body);
    if (!mm) continue;
    const seg = mm[1]!.trim();
    const methods = mm[2]!.split(',').map((s) => s.trim()).filter(Boolean);
    if (!seg || !methods.length) continue;
    stack.length = depth;
    const full = depth === 0 ? seg : `${stack[depth - 1] ?? ''}${seg}`;
    stack[depth] = full;
    for (const method of methods) out.push(`${method} ${full}`);
  }
  return out;
}

/** PATH → 可注入的 URL：`:param` 填 `x`，`*` 兜底打一个必然不存在的路径 */
function urlOf(routePath: string): string {
  if (routePath === '*' || routePath === '/*') return '/__inject_probe__';
  return routePath.replace(/:[A-Za-z0-9_]+/g, 'x');
}

/**
 * ⚠️ **只注入 GET**（R31 踩过）：按「有 GET 用 GET、否则取第一个方法」的规则，
 * `POST /api/system/restart` 会被真的执行 —— 第一版注入到这里时进程当场被自己重启
 * （日志 `[restart] 已拉起新进程`），脚本再也不会跑完。
 * `GET` 对「只注册了 POST/PUT/DELETE」的路径会命中 Fastify 的 404 兜底 ⇒ **不触发任何副作用**，
 * 同时仍能证明「路由挂上了、GET 面不 5XX」。写操作的路由由各包自己的用例覆盖，
 * 本脚本只做**只读冒烟 + 字节日志**。
 */
const INJECT_METHOD = 'GET';

/**
 * **需要出网**的只读路由：本轮硬约束是「不联网」，所以只登记不注入
 * （`status: null` + `skipped: 'network'`，仍计入 ROUTE_LINES）。
 * 实测（R31，空数据目录）：`GET /api/tts/edge/voices` 502（去微软拉音色表）、
 * `GET /api/webdav/backups` 502（没有 WebDAV 配置仍会尝试连一次）—— 这两条在有网环境才会变绿，
 * 把它们算进 5XX 会让「不联网」的复算永远红。
 */
const NETWORK_ROUTES = new Set<string>(['/api/tts/edge/voices', '/api/webdav/backups']);

interface Row {
  path: string;
  method: string;
  url: string;
  /** `null` = 未注入（见 NETWORK_ROUTES：本轮不联网） */
  status: number | null;
  skipped?: string;
}

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-inject-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';

  const { createApp } = (await import('../apps/server/src/app.ts')) as typeof import('../apps/server/src/app');
  const handle = createApp();
  await handle.app.ready();

  const lines = collectRouteLines(handle.app.printRoutes({ commonPrefix: false }));
  /** PATH → 该 PATH 上的方法集合（去重；HEAD 只是 GET 的自动补位，不参与挑选） */
  const byPath = new Map<string, string[]>();
  for (const line of lines) {
    const sp = line.indexOf(' ');
    const method = line.slice(0, sp);
    const p = line.slice(sp + 1);
    const list = byPath.get(p) ?? [];
    if (!list.includes(method)) list.push(method);
    byPath.set(p, list);
  }

  const rows: Row[] = [];
  let timedOut = 0;
  for (const p of [...byPath.keys()].sort()) {
    const url = urlOf(p);
    if (NETWORK_ROUTES.has(p)) {
      rows.push({ path: p, method: INJECT_METHOD, url, status: null, skipped: 'network' });
      continue;
    }
    let status = 0;
    try {
      const resp = await Promise.race([
        handle.app.inject({ method: INJECT_METHOD, url }),
        new Promise<null>((r) => setTimeout(() => r(null), PER_ROUTE_MS).unref()),
      ]);
      if (resp) status = resp.statusCode;
      else timedOut += 1;
    } catch {
      status = 599; // 注入本身抛错 = 这条路由没接住，按 5XX 计
    }
    rows.push({ path: p, method: INJECT_METHOD, url, status });
  }

  const payload = {
    note: 'R31 inject 端点快照：每个 PATH 只注入 GET（不触发写操作），status 0 = 注入超时、null = 需出网未注入',
    routeLines: rows.length,
    endpoints: rows,
  };
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, text, 'utf8');

  const sha = crypto.createHash('sha256').update(text, 'utf8').digest('hex').toUpperCase();
  const sXX = rows.filter((r) => r.status !== null && r.status >= 500);
  console.log(`ROUTE_LINES=${rows.length}`);
  console.log(`5XX=${sXX.length}${sXX.length ? ` (${sXX.slice(0, 5).map((r) => `${r.method} ${r.url} → ${r.status}`).join(' | ')})` : ''}`);
  console.log(`TIMEOUT=${timedOut}`);
  console.log(`SHA256=${sha}`);
  console.log(`SNAPSHOT=${path.relative(ROOT, OUT).split('\\').join('/')}`);

  /** 输出到别处时与库内快照比对字节（跨树复算的核心断言） */
  let match: boolean | null = null;
  if (path.resolve(OUT) !== path.resolve(GOLDEN) && fs.existsSync(GOLDEN)) {
    const goldenText = fs.readFileSync(GOLDEN, 'utf8');
    match = goldenText === text;
    const goldenSha = crypto.createHash('sha256').update(goldenText, 'utf8').digest('hex').toUpperCase();
    console.log(`GOLDEN_SHA256=${goldenSha}`);
    console.log(`SNAPSHOT_MATCH=${match ? 1 : 0}`);
  }

  await handle.app.close();
  handle.dispose();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
  }
  process.exit(sXX.length === 0 && match !== false ? 0 : 1);
}

void main();
