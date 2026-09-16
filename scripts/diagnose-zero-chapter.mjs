/**
 * 「详情 0 章」系统性聚类诊断
 *
 * 做法：hub 直驱（引擎级）+ http 拦截，对每个源跑 search → detail，记录：
 *   - toc 规则形态（jsonpath / js / css / regex / 空）
 *   - toc 响应形态（json / html / 壳页(html_b|dstr|atob) / 空 / 请求失败）
 *   - 章节数 / 错误码
 * 再按「规则形态 × 响应形态」+ 错误码聚类，输出计数与样本，定位共性根因。
 *
 * 用法：node scripts/diagnose-zero-chapter.mjs [样本数=20]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EngineHub } from '../packages/facade/src/index.js';
import { LegadoEngine } from '../packages/engine-legado/src/engine.js';

const DIR = 'data/sources/book-482';
const N = Number(process.argv[2] ?? 20);

// ---- 载入源 ----
const seen = new Set();
const sources = [];
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!f.endsWith('.json')) continue;
    try {
      const j = JSON.parse(readFileSync(p, 'utf-8'));
      for (const s of Array.isArray(j) ? j : [j]) {
        if (!s?.bookSourceUrl || seen.has(s.bookSourceUrl)) continue;
        seen.add(s.bookSourceUrl);
        sources.push(s);
      }
    } catch { /* 忽略非法 JSON */ }
  }
};
walk(DIR);

// 均匀抽样（按 url 排序后等间距取，避免只测到文件头部）
sources.sort((a, b) => String(a.bookSourceUrl).localeCompare(String(b.bookSourceUrl)));
const step = Math.max(1, Math.floor(sources.length / N));
const sample = sources.filter((_, i) => i % step === 0).slice(0, N);

// ---- 记录 http ----
let rlog = [];
function makeHttp() {
  return {
    async request(url, opts = {}) {
      const rec = { url, status: 0, len: 0, kind: 'fail', head: '' };
      rlog.push(rec);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20_000);
      try {
        const res = await fetch(url, {
          method: opts.method ?? 'GET',
          headers: opts.headers,
          body: opts.body,
          redirect: 'follow',
          signal: ctrl.signal,
        });
        const buf = Buffer.from(await res.arrayBuffer());
        let body;
        if (opts.charset && !/utf-?8/i.test(opts.charset)) body = new TextDecoder(opts.charset).decode(buf);
        else body = buf.toString('utf-8');
        rec.status = res.status;
        rec.len = body.length;
        rec.ct = res.headers.get('content-type') ?? '';
        rec.kind = /\s*[[{]/.test(body.slice(0, 2)) && !/^\s*<|^\s*\{[^"]*<html/i.test(body.slice(0, 20)) ? 'json' : 'html';
        if (/html_b\s*=|dstr\s*=|document\.wr|atob\(/.test(body)) rec.kind = 'shell';
        if (body.trim().length < 120) rec.kind = 'empty';
        rec.head = body.slice(0, 100).replace(/\s+/g, ' ');
        return {
          status: res.status,
          headers: { 'content-type': rec.ct },
          body,
          url: res.url ?? url,
        };
      } catch (e) {
        rec.err = String(e).slice(0, 60);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function ruleForm(s) {
  const cl = String(s.ruleToc?.chapterList ?? '').trim();
  const toc = String(s.ruleBookInfo?.tocUrl ?? '').trim();
  const f = [];
  if (!cl) f.push('无chapterList');
  if (/^\$[.[]/.test(cl)) f.push('jsonpath');
  if (/<js>|@js:/.test(cl)) f.push('含js');
  if (cl.startsWith('-') || cl.startsWith('+')) f.push('前缀符号');
  if (/##/.test(cl)) f.push('regex');
  if (!f.length) f.push('css');
  return { form: f.join('+'), tocRule: toc.slice(0, 60), cl: cl.slice(0, 60) };
}

const rows = [];
for (const s of sample) {
  const name = String(s.bookSourceName ?? '?').slice(0, 18);
  const r = { name, url: s.bookSourceUrl, ...ruleForm(s), chapters: 0, err: '', tocReqs: [], searchReqs: [], verdict: '' };
  rlog = [];
  const hub = new EngineHub({ timeoutMs: 45_000, httpFactory: makeHttp });
  hub.registerEngine(new LegadoEngine());
  const id = 'diag';
  try {
    hub.importSource(s, { id });
    const sr = await hub.run('search', id, { action: 'search', keyword: '我', page: 1 });
    if (!sr.items?.length) {
      // 搜索侧细分：请求失败 / 响应空 / 壳页 / 规则与响应形态不匹配 / 规则未匹配
      const sq = rlog[rlog.length - 1];
      const sl = String(s.searchUrl ?? s.ruleSearch?.searchUrl ?? '').trim();
      const sForm = /^\$[.[]/.test(String(s.ruleSearch?.bookList ?? '')) ? 'jsonpath'
        : /<js>|@js:/.test(sl) ? '含js' : 'css';
      r.searchReqs = rlog.map((x) => `${x.status}/${x.len}${x.kind === 'json' ? 'J' : x.kind === 'shell' ? 'S' : x.kind === 'empty' ? 'E' : ''}`);
      if (!rlog.length) r.verdict = '搜索未发请求（searchUrl 空/纯 js 构造失败）';
      else if (sq.status === 0) r.verdict = '搜索请求失败';
      else if (sq.status >= 400) r.verdict = `搜索 HTTP ${sq.status}`;
      else if (sq.kind === 'empty') r.verdict = '搜索响应为空';
      else if (sq.kind === 'shell') r.verdict = '搜索响应为壳页';
      else if (sForm === 'jsonpath' && sq.kind === 'html') r.verdict = '搜索 JSON 规则 × HTML 响应';
      else r.verdict = '搜索规则未匹配(0 条)';
      rows.push(r);
      continue;
    }
    try {
      const d = await hub.run('detail', id, { action: 'detail', id: JSON.stringify(sr.items[0].payload) });
      r.chapters = d.chapters?.length ?? 0;
    } catch (e) {
      r.err = String(e?.code ?? e?.message ?? e).slice(0, 40);
    }
  } catch (e) {
    r.err = 'SRC:' + String(e?.message ?? e).slice(0, 34);
  }
  r.tocReqs = rlog.map((x) => `${x.status}/${x.len}${x.kind === 'json' ? 'J' : x.kind === 'shell' ? 'S' : x.kind === 'empty' ? 'E' : ''}`);
  // ---- 判定 ----
  const tocReq = rlog[rlog.length - 1];
  if (r.chapters > 0) r.verdict = 'OK';
  else if (r.err.startsWith('NETWORK') || tocReq?.status === 0) r.verdict = '网络失败';
  else if (r.err.startsWith('RULE_PARSE')) r.verdict = '解析报错(RULE_PARSE)';
  else if (r.err) r.verdict = '其他错误:' + r.err;
  else if (!rlog.length) r.verdict = '未发起目录请求';
  else if (tocReq?.status && tocReq.status >= 400) r.verdict = `toc HTTP ${tocReq.status}`;
  else if (tocReq?.kind === 'empty') r.verdict = 'toc 响应为空';
  else if (tocReq?.kind === 'shell') r.verdict = 'toc 壳页未解包';
  else if (/jsonpath/.test(r.form) && tocReq?.kind === 'html') r.verdict = 'JSON 规则 × HTML 响应（不匹配）';
  else if (/css/.test(r.form) && tocReq?.kind === 'json') r.verdict = 'CSS 规则 × JSON 响应（不匹配）';
  else r.verdict = '规则未匹配(0 元素)';
  rows.push(r);
  console.error('▶', name, '|', r.verdict, '|', r.form, '|', r.tocReqs.join(' '));
}

// ---- 汇总 ----
const byVerdict = new Map();
for (const r of rows) byVerdict.set(r.verdict, (byVerdict.get(r.verdict) ?? 0) + 1);
const out = [];
out.push(`# 「详情 0 章」诊断（样本 ${rows.length}/${sources.length} 源）`);
out.push('');
out.push('## 判定分布');
for (const [k, v] of [...byVerdict.entries()].sort((a, b) => b[1] - a[1])) out.push(`- [${v}] ${k}`);
out.push('');
out.push(`\n**详情可用率：${rows.filter((r) => r.chapters > 0).length}/${rows.length}**`);
out.push('\n## 明细');
out.push('| 源 | 章节 | 判定 | chapterList 形态 | 搜索请求 | toc 请求(status/len) | 错误 |');
out.push('|---|---|---|---|---|---|---|');
for (const r of rows) out.push(`| ${r.name} | ${r.chapters} | ${r.verdict} | ${r.form} | ${(r.searchReqs ?? []).join(' ')} | ${r.tocReqs.join(' ')} | ${r.err} |`);
writeFileSync('zero-chapter-report.md', out.join('\n'), 'utf-8');
console.log(out.join('\n'));
