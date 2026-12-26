/**
 * `#ARCH-03` **路由 golden 快照**（R15 的变异证明补的机器保护）。
 *
 * 背景：R15 做过一次变异 —— 交换 `routes/index.ts` 里两条注册语句，Fastify 5 的基数树
 * **不按注册顺序匹配** ⇒ 行为快照全绿，等于「注册装配层写错也不红」。本文件把
 * `createApp()` 实例的路由清单钉成一份**与顺序无关**的 golden。
 *
 * ## 口径
 * · 来源：`app.printRoutes({ commonPrefix: false })` 的树形输出（唯一不依赖内部符号的公开 API）；
 *   每行 `├── <段> (METHOD, …)`，深度由缩进（每层 4 字符）给出，子段的路径 = 父段路径 ⊕ 本段
 *   （`/api/webdav/backup` + `s` ⇒ `/api/webdav/backups`，`*` 兜底路由也照实记录）。
 * · **排除顺序噪声**：展开成 `METHOD PATH` 后整体排序再比较（注册顺序不是契约，重复项才是）。
 * · **重复项直接失败**：同一 `METHOD PATH` 出现两次 ⇒ 报错（「同一 path 注册了两次」这类错误
 *   必须在这里显性化，而不是靠 Fastify 自己抛）。
 * · `HEAD` 是 Fastify 对 `GET` 自动补的，照实记录（它同样是外部契约的一部分）。
 *
 * ## 快照怎么更新
 * ```bash
 * UPDATE_ROUTES_GOLDEN=1 pnpm --filter @yuedu/server test
 * ```
 * 只有显式给这个环境变量才允许覆写 `src/__fixtures__/routes.golden.txt`；
 * 平时只读比较，改路由（新增/删除/改方法）必须连带更新快照并进同一个 commit。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { AppHandle } from './app';

const GOLDEN_URL = new URL('./__fixtures__/routes.golden.txt', import.meta.url);

/** `printRoutes` 树 → `['METHOD PATH', …]`（未排序） */
export function collectRouteLines(tree: string): string[] {
  const out: string[] = [];
  const stack: string[] = [];
  for (const raw of tree.split('\n')) {
    if (!raw.trim()) continue;
    // 前缀只由「│   」与「    」组成（Fastify 的 prettyPrint 每层 4 字符）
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

let handle: AppHandle;
let dataDir = '';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yuedu-r18-routes-'));
  process.env.YUEDU_DATA_DIR = dataDir;
  process.env.YUEDU_STALL_WATCH = '0';
  process.env.YUEDU_LOG_SINK = '0';
  process.env.YUEDU_BATCH_PROCESS = '0';
  process.env.YUEDU_DOCTOR_PATROL = '0';
  process.env.YUEDU_PATROL = '0';
  const { createApp } = await import('./app');
  handle = createApp();
  await handle.app.ready();
});

after(async () => {
  await handle?.app.close();
  handle?.dispose();
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows 句柄未释放 ⇒ 交系统临时目录清理 */
  }
});

test('#ARCH-03 路由清单与 golden 逐行一致（按 METHOD PATH 排序，重复项直接失败）', () => {
  const raw = collectRouteLines(handle.app.printRoutes({ commonPrefix: false }));
  assert.ok(raw.length >= 150, `路由数量异常（${raw.length}）：树形输出解析失败？`);

  const actual = [...raw].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const dup = actual.filter((line, i) => i > 0 && actual[i - 1] === line);
  assert.deepEqual(dup, [], `同一 METHOD+PATH 注册了两次（这个错必须显性化）：${dup.join(' | ')}`);

  if (process.env.UPDATE_ROUTES_GOLDEN === '1') {
    const header = [
      '# yuedu_PC 路由 golden 快照（#ARCH-03）',
      '# 格式：METHOD PATH（按 METHOD PATH 排序；HEAD 是 Fastify 对 GET 自动补的）',
      '# 来源：apps/server/src/routes-snapshot.test.ts 解析 app.printRoutes({commonPrefix:false})',
      '# 更新：UPDATE_ROUTES_GOLDEN=1 pnpm --filter @yuedu/server test（只有显式给变量才允许覆写）',
      '',
    ].join('\n');
    // R64：Windows 上 `URL.pathname` 是 `/F:/…`，直接喂 `fs` 会 ENOENT ⇒ 必须先 `fileURLToPath`
    fs.mkdirSync(path.dirname(fileURLToPath(GOLDEN_URL)), { recursive: true });
    fs.writeFileSync(GOLDEN_URL, `${header}${actual.join('\n')}\n`, 'utf8');
    return;
  }

  const golden = fs
    .readFileSync(GOLDEN_URL, 'utf8')
    .split('\n')
    .filter((l) => l.trim() && !l.startsWith('#'));
  assert.equal(golden.length, actual.length, `路由数量变了：快照 ${golden.length} 条，实际 ${actual.length} 条（确认后用 UPDATE_ROUTES_GOLDEN=1 更新）`);
  const missing = golden.filter((l) => !actual.includes(l));
  const added = actual.filter((l) => !golden.includes(l));
  assert.deepEqual(missing, [], `快照里有、实际没有的路由（被删了？）：${missing.slice(0, 10).join(' | ')}`);
  assert.deepEqual(added, [], `实际有、快照里没有的路由（被加了？）：${added.slice(0, 10).join(' | ')}`);
  assert.deepEqual(actual, golden, '路由清单必须与 golden 逐行一致（按排序后比较）');
});
