#!/usr/bin/env node
/**
 * 能力位机器核对（`#317`）—— 把「按能力位清点」从文档原则变成可执行物。
 *
 * 为什么要有它（本轮取证结论，详见 docs/live/capability-inventory.md）：
 *   「按类别修，不按源修」是**反应式**的（触发源 = 用户报障）；「按能力位清点」是
 *   **主动式**的（触发源 = 上游能力清单）。后者从未进编号清单，只落成了一份
 *   量错维度的静态快照（只量书源字段、无能力位维度、不含 rss/maccms），且生成器
 *   输出路径已改成存根 ⇒ 永远不会跑。结果就是 `#314`（RSS 登录整块缺失）、
 *   `#318`（webViewOnly 误拒 7 源）这类「整块能力缺失」只能靠用户撞出来。
 *
 * 它核什么：**上游 Kotlin 实体（主构造器）的每个字段**，要么出现在本仓契约里，
 * 要么被 `docs/live/capability-inventory.md` 的「登记表」显式登记（含理由）。
 * 两头都不在 ⇒ exit 1（防「抄漏整块」复发）。
 *
 * 跑法：node scripts/check-capabilities.mjs
 * 口径：字段名精确匹配；本仓侧 = 契约 model 文件 + 登记表全文。
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEGADO = 'F:/legado/app/src/main/java/io/legado/app';

/** 上游实体 → 本仓契约文件（`.filter(Boolean)`，避免误判） */
const PAIRS = [
  {
    engine: 'engine-rss',
    upstream: `${LEGADO}/data/entities/RssSource.kt`,
    ours: ['packages/engine-rss/src/model/rss-source.ts'],
    note: 'RssSource（订阅源）',
  },
  {
    engine: 'engine-legado',
    upstream: `${LEGADO}/data/entities/BookSource.kt`,
    // ★ 本仓侧 = 契约 + 真实落点（字段迁移/服务端元数据/引擎读取），漏一个文件就会误报
    ours: [
      'packages/engine-legado/src/model/book-source.ts',
      'packages/engine-legado/src/legacy/field-map.ts',
      'packages/engine-legado/src/engine.ts',
      'packages/core/src/contract/engine.ts',
      'apps/server/src/index.ts',
      'apps/web/src/WorkshopEditor.vue', // `variableComment` 的前端消费点
    ],
    note: 'BookSource（书源）',
  },
];

const INVENTORY = 'docs/live/capability-inventory.md';

/** 从上游 Kotlin data class 主构造器抽字段名（`var x: Type` / `override var x: Type`） */
function upstreamFields(file) {
  const t = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const out = new Set();
  // 主构造器区域：`data class X(` 到 `) : `
  const m = t.match(/data class \w+\(([\s\S]*?)\n\)\s*:/);
  const body = m ? m[1] : t;
  for (const f of body.matchAll(/^\s*(?:override\s+)?(?:@[\w.]+\s+)*(?:var|val)\s+(\w+)\s*:/gm)) {
    out.add(f[1]);
  }
  return out;
}

/** 本仓侧出现过的标识符（契约字段 + 落点文件 + 登记表） */
function oursTokens(files) {
  const all = [...files, INVENTORY];
  const t = all
    .map((f) => {
      const p = path.join(ROOT, f);
      return existsSync(p) ? readFileSync(p, 'utf8') : '';
    })
    .join('\n');
  return new Set((t.match(/[A-Za-z_]\w*/g) ?? []));
}

let over = 0;
const rows = [];
for (const pair of PAIRS) {
  const up = upstreamFields(pair.upstream);
  const ours = oursTokens(pair.ours);
  const missing = [...up].filter((f) => !ours.has(f)).sort();
  rows.push({ ...pair, total: up.size, missing });
  if (missing.length) over++;
}

console.log('引擎            上游实体      字段数  缺口');
console.log('--------------  ------------  ------  ------------------------------');
for (const r of rows) {
  console.log(
    r.engine.padEnd(15) + r.note.padEnd(13) + String(r.total).padStart(5) + '    ' +
      (r.missing.length ? r.missing.join(' ') : '（已全部覆盖或登记）'),
  );
}
console.log('');
console.log('登记表：docs/' + INVENTORY.replace(/^docs\//, ''));
if (over) {
  console.log('');
  console.log('✗ 有 ' + over + ' 个实体的上游字段既不在本仓契约、也未在登记表登记 ——');
  console.log('  这正是「整块能力缺失只能靠用户撞出来」的形态。请在登记表补一条（含理由与编号），或实现该字段。');
  process.exitCode = 1;
} else {
  console.log('✓ 上游实体字段已全部「实现或显式登记」。');
}
