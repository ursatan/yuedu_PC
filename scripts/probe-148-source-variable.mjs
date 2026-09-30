/**
 * `#148` 源变量 `source.getVariable()` 的默认值语义 —— 端到端回归锁（纯 HTTP，无需浏览器）。
 *
 * ## 被锁的是什么
 * 上游 `BaseSource.getVariable()`（`BaseSource.kt:337`）在**没存过**源变量时返回**空串** `""`，
 * 而本仓 `engine.ts` 的桥接与预置点此前把它弄成 `'{}'` ⇒ 依赖
 * `JSON.parse(source.getVariable())` **抛错**来走 `catch { $$$ = original }` 兜底的源，
 * 兜底**永不触发**，`$$$.url` 变成 `undefined` ⇒ 拼出 `undefined/albums?...` ⇒ 发现页 `items=0`。
 * （实测源：禁漫天堂 `https___jmcomicui.net`。）
 *
 * ## 判据（★ = 防空转 —— 少了它就是假通过）
 *  ① `filters[0].options` 里**不许**出现含 `undefined` 的 value（缺陷现象本身）；
 *  ② ★ **必须**至少有一条 value 是**完整 URL**（`^https?://…`）—— 否则「没有 undefined」
 *     也可能是「分类整个空了」造成的假通过；
 *  ③ 纯标题行（`header: true`，空 url 的分类分组行）**照旧存在** —— 证明没有把正常数据一起干掉。
 *
 * ## 跑法（需要源目录里有禁漫天堂源；`tmp/e2e-162-src/` 里已有）
 * ```bash
 * PORT=3426 YUEDU_DATA_DIR=tmp/e2e-148 YUEDU_BOOK_DIR=tmp/e2e-162-src \
 *   YUEDU_CMS_DIR=tmp/e2e-162-cms node apps/desktop/server-bundle.mjs &
 * APP=http://127.0.0.1:3426 node scripts/probe-148-source-variable.mjs
 * ```
 */
const APP = process.env.APP ?? 'http://127.0.0.1:3426';
const SRC_ID = process.env.SRC_ID ?? 'https___jmcomicui.net';

let pass = 0;
let fail = 0;
const check = (ok, msg) => {
  if (ok) { pass++; console.log('  ✅', msg); } else { fail++; console.log('  ❌', msg); }
};

const post = async (path, body) => {
  const r = await fetch(`${APP}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
};

async function main() {
  console.log(`\n===== 源 ${SRC_ID} 的 home（发现页分类）=====`);
  const j = await post('/api/run', { sourceId: SRC_ID, action: 'home' });
  if (j.error) {
    check(false, `home 不该报错：${String(j.error).slice(0, 120)}`);
    return;
  }
  const f = (j.filters ?? [])[0] ?? {};
  const opts = f.options ?? [];
  console.log(`  items=${(j.items ?? []).length}  filters=${(j.filters ?? []).length}  options=${opts.length}`);
  for (const o of opts.slice(0, 6)) {
    console.log(`    · name=${JSON.stringify(o.name)} header=${o.header ?? false} value=${String(o.value).slice(0, 70)}`);
  }
  check(opts.length > 0, `第一个分类有选项（${opts.length} 条）`);
  if (!opts.length) return;

  const bad = opts.filter((o) => String(o.value ?? '').includes('undefined'));
  check(bad.length === 0, `① 没有 \`undefined\` 字面量被拼进 URL（命中 ${bad.length} 条）`);

  // ★ 防空转：必须有**完整 URL**，否则「没有 undefined」可能只是「分类全空了」
  const full = opts.filter((o) => /^https?:\/\/\S+/i.test(String(o.value ?? '')));
  check(
    full.length > 0,
    `★ 防空转：至少一条选项的 value 是**完整 URL**（${full.length} 条，例：${String(full[0]?.value ?? '').slice(0, 60)}）`,
  );

  const head = opts.filter((o) => o.header === true);
  check(head.length > 0, `③ 纯标题行照旧存在（header=true 共 ${head.length} 条）—— 没把正常数据一起干掉`);

  console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => {
  console.error('探针异常：', e);
  process.exitCode = 1;
});
