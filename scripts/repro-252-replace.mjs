/**
 * `#252` 净化规则**复现脚本**（只读：读 DB 副本 + 跑本仓的替换内核）。
 *
 * 目的：定位「开启净化后正文被大量截断」的真因 —— 逐条规则量「用前/用后长度」，
 * 找出真正吃字的那几条，而不是凭印象猜。
 *
 * 用法：node scripts/repro-252-replace.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const RULES = JSON.parse(fs.readFileSync(path.resolve('tmp/repro-252/rules.json'), 'utf8'));

/** 本仓 `utils/replace-rules.ts` 的替换口径（照抄，保持一致） */
function applyOne(text, r) {
  return text.replace(new RegExp(r.pattern, 'g'), r.replacement);
}

console.log(`规则总数 ${RULES.length}，启用 ${RULES.filter((r) => r.isEnabled).length}`);

// ① 编译体检：哪些规则在本仓根本跑不起来（Java 内联标志 (?i)/(?m)/(?s) 在 JS 里是非法分组）
const enabled = RULES.filter((r) => r.isEnabled);
const compileFail = [];
for (const r of enabled) {
  try {
    new RegExp(r.pattern, 'g');
  } catch (e) {
    compileFail.push({ r, msg: String(e.message).slice(0, 60) });
  }
}
console.log(`\n【编译体检】能编译 ${enabled.length - compileFail.length} / 编译失败 ${compileFail.length}`);
const inlineFlag = compileFail.filter((x) => /\(\?[a-zA-Z]+\)/.test(x.r.pattern));
console.log(`  其中含 Java 内联标志 (?i)/(?m)/(?s) 的：${inlineFlag.length} 条 ⇒ 这些规则在本仓**被整条跳过**`);

// ② 逐条吃字量：拿一段真实的中文小说正文跑一遍
const sample = fs.existsSync(path.resolve('tmp/repro-252/ch.txt'))
  ? fs.readFileSync(path.resolve('tmp/repro-252/ch.txt'), 'utf8')
  : '';
if (!sample) {
  console.log('\n（没有 tmp/repro-252/ch.txt 原文 ⇒ 跳过吃字量测量；把真实章节原文放进来再跑）');
} else {
  console.log(`\n【吃字量】原文 ${sample.length} 字`);
  let cur = sample;
  for (const r of enabled) {
    if (!r.pattern) continue;
    if (r.replacement.startsWith('@js:')) {
      console.log(`  — ord=${r.order} 「${r.name}」：@js: 替换未实现 ⇒ 跳过`);
      continue;
    }
    let next;
    try {
      next = applyOne(cur, r);
    } catch {
      console.log(`  X ord=${r.order} 「${r.name}」：正则编译失败 ⇒ 跳过`);
      continue;
    }
    const d = next.length - cur.length;
    if (d !== 0) {
      console.log(`  ${d < 0 ? '删' : '增'} ${String(d).padStart(7)} 字  ord=${r.order} 「${r.name}」  (${cur.length} → ${next.length})`);
    }
    cur = next;
  }
  console.log(`\n最终 ${cur.length} 字（原文 ${sample.length} 字，保留 ${((cur.length / sample.length) * 100).toFixed(1)}%）`);
}
