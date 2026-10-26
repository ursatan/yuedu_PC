/**
 * 量「源作者的 JS 在 Rhino 能编、在 V8 编不过」这一类有多大。
 *
 *   node tmp/probe-jslib-compat.mjs          汇总 + 逐条明细
 *   node tmp/probe-jslib-compat.mjs --fix    顺便试「let/const 降级为 var」能不能救
 *
 * 背景（本轮 #4 书旗小说）：
 *   jsLib 里 `function GetUrl(path, params, sourceUrl){ let sourceUrl = sourceUrl || "..." }`
 *   上游 htmlunit-core-js：`let` 是**块级**声明 ⇒ 只是遮蔽参数，合法。
 *   V8：参数与 let 同名 = SyntaxError 'Identifier has already been declared'。
 *   后果不是「这个函数不能用」，而是**整段 jsLib 编不出来** ⇒ 所有 {{}} 插值一起抛错。
 *
 * 为什么先测量：shim 一旦放宽语法检查就是全局风险，必须知道语料里到底几种错法。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'F:/yuedu_PC';
const FIX = process.argv.includes('--fix');

function loadAll() {
  const out = [];
  const dir = path.join(ROOT, 'data/sources/book-482');
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        out.push({ id: f.replace(/\.json$/, ''), raw: typeof j === 'string' ? JSON.parse(j) : (j.raw ? JSON.parse(j.raw) : j) });
      } catch {
        /* 坏文件跳过 */
      }
    }
  }
  const main = path.join(ROOT, 'data/imported-sources.json');
  if (fs.existsSync(main)) {
    const j = JSON.parse(fs.readFileSync(main, 'utf8'));
    const shards = [];
    if (j?.chunked) for (let i = 1; i <= j.chunked.count; i++) shards.push(path.join(ROOT, `data/imported-sources-${i}.json`));
    else shards.push(main);
    for (const p of shards) {
      if (!fs.existsSync(p)) continue;
      for (const item of JSON.parse(fs.readFileSync(p, 'utf8')).sources ?? []) out.push({ id: item.id, raw: item.raw });
    }
  }
  // 同名 id 去重（文件源与导入源会重叠）
  const seen = new Set();
  return out.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
}

/** 尝试编译（只编译不执行）。成功返回 null，失败返回错误信息。 */
function tryCompile(src) {
  try {
    // eslint-disable-next-line no-new-func
    new Function(src);
    return null;
  } catch (e) {
    return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
}

/** 把碰撞名的 let/const 降级为 var（仅用于探针评估可行性） */
function downgrade(src, name) {
  const re = new RegExp(`\\b(let|const)(\\s+)(${name})\\b`, 'g');
  return src.replace(re, (_m, _kw, ws, n) => `var${ws}${n}`);
}

const all = loadAll();
const withLib = all.filter((s) => {
  const raw = typeof s.raw === 'string' ? JSON.parse(s.raw) : s.raw;
  return typeof raw?.jsLib === 'string' && raw.jsLib.trim();
});

const bad = [];
for (const s of withLib) {
  const raw = typeof s.raw === 'string' ? JSON.parse(s.raw) : s.raw;
  const err = tryCompile(raw.jsLib);
  if (!err) continue;
  const name = raw.bookSourceName ?? '';
  let fixed = null;
  if (FIX) {
    let code = raw.jsLib;
    const trail = [];
    for (let i = 0; i < 8; i++) {
      const e2 = tryCompile(code);
      if (!e2) {
        fixed = { ok: true, trail };
        break;
      }
      const m = /Identifier '([\w$]+)' has already been declared/.exec(e2);
      if (!m) {
        fixed = { ok: false, trail, err: e2 };
        break;
      }
      trail.push(m[1]);
      const next = downgrade(code, m[1]);
      if (next === code) {
        fixed = { ok: false, trail, err: e2 };
        break;
      }
      code = next;
    }
    if (!fixed) fixed = { ok: false, trail, err: '超过 8 次' };
  }
  bad.push({ id: s.id, name, err, libLen: raw.jsLib.length, fixed });
}

console.log(`源总数 ${all.length}，带内联 jsLib ${withLib.length}，V8 编不过 ${bad.length}\n`);
for (const b of bad) {
  console.log(`- ${b.name} (${b.id})  jsLib=${b.libLen}B`);
  console.log(`  ${b.err}${FIX && b.fixed ? `  ⇒ 降级${b.fixed.ok ? '成功' : '失败'} [${b.fixed.trail.join(',')}]${b.fixed.ok ? '' : ` 残留 ${b.fixed.err}`}` : ''}`);
}
