#!/usr/bin/env node
/**
 * R90 `P2-2` · **只读 OpenAPI 生成**（从路由 golden 生成；零运行时依赖、零新包）。
 *
 * 为什么做：`docs/guides/developer-guide.md` 原文写「211 条路由靠读代码」—— 接口清单没有机器可读的真值，
 * 前端/脚本/外部排查都只能 grep `app.get(`。而仓库**已经有**一份与顺序无关的路由真值
 * （`apps/server/src/__fixtures__/routes.golden.txt`，`#ARCH-03` 的回归锁），直接拿它当唯一来源即可，
 * 不需要再解析 Fastify 装配。
 *
 * 口径（刻意保守，不编造）：
 *  · **只输出「有哪些接口」**：path + method + path 参数；`summary` 统一标「未标注」，
 *    不猜业务语义、不写请求体 schema（路由本身没有 `schema`，编出来就是假的）；
 *  · `HEAD` **不生成**（OpenAPI 里它是 GET 的镜像，写进去只是噪声），计数时单列；
 *  · `:id` → OpenAPI 的 `{id}` 并登记为 `in: path, required: true`；
 *  · 输出**确定性**（path 与 method 都排序、无时间戳）⇒ 可以入库 + `--check` 漂移门。
 *
 * 用法：`node scripts/gen-openapi.mjs`（写 `docs/ref/openapi.json`）/ `--check`（只比对，漂移 exit 1）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = path.join(ROOT, 'apps', 'server', 'src', '__fixtures__', 'routes.golden.txt');
const OUT = path.join(ROOT, 'docs', 'ref', 'openapi.json');
/** 生成时跳过的 method（`HEAD` 是 GET 的自动镜像） */
const SKIP_METHODS = new Set(['HEAD']);

const text = fs.readFileSync(GOLDEN, 'utf8');
let skippedHead = 0;
const routes = [];
for (const raw of text.split('\n')) {
  const line = raw.trim();
  if (!line || line.startsWith('#')) continue;
  const m = /^([A-Z]+)\s+(\/\S*)$/.exec(line);
  if (!m) continue;
  const method = m[1].toLowerCase();
  if (SKIP_METHODS.has(m[1])) {
    skippedHead += 1;
    continue;
  }
  routes.push({ method, path: m[2] });
}

/** `:id` → `{id}`，并收集 path 参数名（去重、保序） */
function toOpenApiPath(p) {
  const names = [];
  const out = p.replace(/:([A-Za-z0-9_]+)/g, (_all, name) => {
    if (!names.includes(name)) names.push(name);
    return `{${name}}`;
  });
  return { out, names };
}

const paths = new Map();
for (const r of routes) {
  const { out, names } = toOpenApiPath(r.path);
  const item = paths.get(out) ?? {};
  item[r.method] = {
    summary: '（未标注：由 routes.golden 生成，不含请求体 schema）',
    tags: [out.split('/')[2] || 'root'],
    ...(names.length
      ? { parameters: names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })) }
      : {}),
    responses: { '200': { description: 'OK' } },
  };
  paths.set(out, item);
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'server', 'package.json'), 'utf8'));
const doc = {
  openapi: '3.1.0',
  info: {
    title: '悦读（yuedu_PC）服务端 API —— 只读生成',
    version: String(pkg.version ?? '0.0.0'),
    description:
      '由 `scripts/gen-openapi.mjs` 从 `apps/server/src/__fixtures__/routes.golden.txt` 生成。'
      + '只描述「有哪些接口」（path + method + path 参数），不描述请求体与响应 schema —— 路由本身没有 schema，编造会更糟。'
      + `HEAD 是 GET 的自动镜像，已省略 ${skippedHead} 条。`,
  },
  servers: [{ url: 'http://127.0.0.1:3000', description: '本机默认端口（桌面形态 3100）' }],
  paths: Object.fromEntries([...paths.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
};

const json = `${JSON.stringify(doc, null, 2)}\n`;
const ops = routes.length;
const check = process.argv.includes('--check');
const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';

if (check) {
  if (cur !== json) {
    console.error('[openapi] docs/ref/openapi.json 已漂移 ⇒ 跑 `node scripts/gen-openapi.mjs` 重生成');
    console.error(`[openapi] 当前文件 ${cur.length} 字节 / 期望 ${json.length} 字节`);
    process.exit(1);
  }
  console.log(`[openapi] 无漂移：${paths.size} 条路径 / ${ops} 个操作（HEAD 省略 ${skippedHead}）`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, json, 'utf8');
console.log(`[openapi] 已写 docs/ref/openapi.json：${paths.size} 条路径 / ${ops} 个操作（HEAD 省略 ${skippedHead}）`);
