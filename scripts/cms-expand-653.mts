#!/usr/bin/env node
/**
 * `#653` **把每个 CMS 源补成「完整 JSON」**（写入 `cms` 参数块）。
 *
 * ## 为什么只补 `cms` 块，不照抄 OmniFlow 的 `explore/search/detail/toc/content`
 * 参考实现 OmniFlow 是**分段规则 DSL**（每段一个 request + jsonPath 列表），
 * 而本仓的 MacCMS 引擎是**代码适配器**（`engine-maccms/src/engine.ts` 直接按协议拼 URL、
 * 解析 `data.list`）。照抄那五段会在本仓变成**永远不被执行**的死配置 ——
 * 用户改它也不生效，比没有更糟。
 *
 * 所以这里补的是**本仓引擎真正消费**的那一层：参数名 / 四接口 ac / 分隔符 / 镜像域名 /
 * 屏蔽 id —— 与 OmniFlow 的 `CmsEndpoint` 一一对应（`packages/shared/src/types/cms.ts:150`）。
 *
 * ## 用法
 * ```
 * npx tsx scripts/cms-expand-653.mts            # 干跑：打印会改什么 + 一条示例
 * npx tsx scripts/cms-expand-653.mts --write    # 真正写库（每源一行，事务提交）
 * ```
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceDb } from '../packages/core/src/source-store/sqlite';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_FILE = process.env['YUEDU_SOURCE_DB'] ?? path.join(REPO_ROOT, 'data', 'yuedu.db');
const WRITE = process.argv.includes('--write');

/**
 * 默认块：**只写协议默认值，不替用户做决定**。
 * 四个 `xxxAc` 故意留空 —— 留空才会走「自动 fallback + 自学习」；
 * 预先写死 `detail` 反而会把自学习关掉（`explicitAc` 优先于 learned）。
 */
function defaultBlock(apiUrl: string): Record<string, unknown> {
  return {
    cmsType: /at\/xml|ac=xml|\.xml(?!\/)/i.test(apiUrl) ? 0 : 1,
    base: apiUrl,
    acParam: 'ac',
    wdParam: 'wd',
    pgParam: 'pg',
    typeParam: 't',
    idsParam: 'ids',
    limitParam: 'limit',
    brand: 'maccms',
    hasExt: true,
    playUrlSplit: 'dollar-hash',
    playFromSplit: '$$$',
  };
}

const db = SourceDb.open({ file: DB_FILE }).db;
const rows = db.all().filter((r) => r.kind === 'maccms');
console.log(`CMS 源 ${rows.length} 条（库内共 ${db.count()} 条）· ${WRITE ? '写入模式' : '干跑模式'}`);

let changed = 0;
let sample: unknown = null;
const toWrite: Array<Parameters<SourceDb['upsert']>[0]> = [];

for (const row of rows) {
  const raw = (row.raw ?? {}) as Record<string, unknown>;
  const apiUrl = String(raw['apiUrl'] ?? row.identity ?? '').trim();
  if (!apiUrl) continue;
  const cur = (raw['cms'] && typeof raw['cms'] === 'object' ? raw['cms'] : {}) as Record<string, unknown>;
  /**
   * 合并策略：**用户已写的值一律保留**（`...cur` 在前），只补缺失的键。
   * 这样重复跑脚本是幂等的，也不会把用户改过的 `searchAc` 冲掉。
   */
  const next = { ...defaultBlock(apiUrl), ...cur };
  const nextRaw = { ...raw, cms: next };
  if (JSON.stringify(cur) === JSON.stringify(next)) continue;
  changed++;
  if (!sample) sample = { id: row.id, name: row.name, cms: next };
  toWrite.push({
    id: row.id,
    identity: row.identity,
    ...(row.name ? { name: row.name } : {}),
    kind: row.kind,
    raw: nextRaw,
    state: row.state,
    addedAt: row.addedAt,
  });
}

console.log(`需要补全 ${changed} 条`);
if (sample) {
  console.log('\n示例（第一条）：');
  console.log(JSON.stringify(sample, null, 1).slice(0, 1400));
}

if (WRITE && toWrite.length) {
  db.upsertMany(toWrite);
  console.log(`\n已写入 ${toWrite.length} 条（一个事务）`);
} else if (!WRITE) {
  console.log('\n干跑结束。确认后用 --write 落库。');
}
db.close();
