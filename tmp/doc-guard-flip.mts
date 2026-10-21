/**
 * `#536b` 全语料翻转面：document 守卫「可达性」改动会让多少源从 L1 → worker。
 * 说明：本探针**复刻** documentNeedsL1 的两版逻辑（旧=lib 有任何名单外 document 就 L1；
 * 新=只看规则代码可达的 lib 函数）。needsJavaBridgeL1 用真实现。
 */
import { readFileSync, readdirSync } from 'node:fs';
import { needsJavaBridgeL1 } from '../packages/core/src/selector/java-bridge';

const MEMBERS = 'documentElement|body|head|title|getElementsByTagName|getElementById|querySelector|querySelectorAll';
const DOC_RE = new RegExp(`\\bdocument\\s*\\.\\s*(?:${MEMBERS})\\b`, 'g');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matchBrace(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++; i++; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}
function libDocUnreachable(lib: string, code: string): boolean {
  const fns: Array<{ name: string; body: string }> = [];
  const re = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(lib)) !== null) {
    const open = lib.indexOf('{', m.index);
    if (open < 0) return false;
    const close = matchBrace(lib, open);
    if (close < 0) return false;
    fns.push({ name: m[1]!, body: lib.slice(open + 1, close) });
  }
  if (!fns.length) return false;
  const names = new Set(fns.map((f) => f.name));
  const docFns = new Set(fns.filter((f) => /\bdocument\b/.test(f.body.replace(DOC_RE, ' '))).map((f) => f.name));
  if (!docFns.size) return true;
  const edges = new Map<string, Set<string>>();
  for (const f of fns) {
    const refs = new Set<string>();
    for (const n of names) if (n !== f.name && new RegExp(`\\b${esc(n)}\\b`).test(f.body)) refs.add(n);
    edges.set(f.name, refs);
  }
  const seed = [...names].filter((n) => new RegExp(`\\b${esc(n)}\\b`).test(code));
  const seen = new Set(seed);
  const q = [...seed];
  while (q.length) {
    for (const nx of edges.get(q.shift()!) ?? []) if (!seen.has(nx)) { seen.add(nx); q.push(nx); }
  }
  return ![...docFns].some((n) => seen.has(n));
}
/** 返回 'L1' | 'worker' */
function verdict(lib: string, code: string, mode: 'old' | 'new'): 'L1' | 'worker' {
  const blob = lib + code;
  if (!/\bdocument\b/.test(blob)) return needsJavaBridgeL1(blob) ? 'L1' : 'worker';
  if (needsJavaBridgeL1(blob)) return 'L1';
  if (/\bdocument\b/.test(code.replace(DOC_RE, ' '))) return 'L1';
  const libLeft = /\bdocument\b/.test(lib.replace(DOC_RE, ' '));
  if (!libLeft) return 'worker';
  if (mode === 'old') return 'L1';
  return libDocUnreachable(lib, code) ? 'worker' : 'L1';
}

const corpus: Array<{ name: string; lib: string; rules: string[] }> = [];
for (const f of readdirSync('data/sources/book-482')) {
  if (!f.endsWith('.json')) continue;
  let d: unknown;
  try { d = JSON.parse(readFileSync(`data/sources/book-482/${f}`, 'utf-8')); } catch { continue; }
  for (const s of Array.isArray(d) ? d : [d]) {
    const o = s as Record<string, unknown>;
    if (!o || typeof o !== 'object') continue;
    const lib = String(o.jsLib ?? '');
    const rules: string[] = [];
    for (const g of ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent']) {
      const grp = o[g] as Record<string, unknown> | undefined;
      if (grp) for (const v of Object.values(grp)) if (typeof v === 'string') rules.push(v);
    }
    for (const k of ['searchUrl', 'exploreUrl']) if (typeof o[k] === 'string') rules.push(String(o[k]));
    corpus.push({ name: String(o.bookSourceName ?? f), lib, rules });
  }
}
// 导入源
const imp = JSON.parse(readFileSync('data/imported-sources.json', 'utf-8')) as { sources?: Array<{ raw?: unknown }> };
for (const it of imp.sources ?? []) {
  let raw = it.raw;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch { continue; } }
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') continue;
  const lib = String(o.jsLib ?? '');
  const rules: string[] = [];
  for (const g of ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent']) {
    const grp = o[g] as Record<string, unknown> | undefined;
    if (grp) for (const v of Object.values(grp)) if (typeof v === 'string') rules.push(v);
  }
  for (const k of ['searchUrl', 'exploreUrl']) if (typeof o[k] === 'string') rules.push(String(o[k]));
  corpus.push({ name: String(o.bookSourceName ?? '?'), lib, rules });
}

let flip = 0;
const flipped: string[] = [];
for (const s of corpus) {
  let anyOldL1 = false;
  let anyNewWorker = false;
  for (const r of s.rules) {
    const o = verdict(s.lib, r, 'old');
    const n = verdict(s.lib, r, 'new');
    if (o === 'L1') anyOldL1 = true;
    if (n === 'worker') anyNewWorker = true;
  }
  if (anyOldL1 && anyNewWorker) { flip += 1; flipped.push(s.name); }
}
console.log(`语料 ${corpus.length} 源 | 因「lib 不可达 document」而新放行到 worker 的源: ${flip}`);
for (const n of flipped.slice(0, 20)) console.log('   →', n);

// 七猫逐规则明细
const qm = corpus.find((c) => c.name.includes('七猫'));
if (qm) {
  console.log('\n七猫逐规则（old → new）：');
  const labels = ['ruleSearch.*', 'ruleExplore.*', 'ruleBookInfo.*', 'ruleToc.*', 'ruleContent.*', 'searchUrl', 'exploreUrl'];
  const o = qm.lib ? JSON.parse(readFileSync('data/sources/book-482/https___api-bc.wtzw.com_____API.json', 'utf-8')) : null;
  const s0 = Array.isArray(o) ? o[0] : o;
  const groups: Array<[string, unknown]> = [
    ['ruleSearch', s0?.ruleSearch], ['ruleExplore', s0?.ruleExplore], ['ruleBookInfo', s0?.ruleBookInfo],
    ['ruleToc', s0?.ruleToc], ['ruleContent', s0?.ruleContent],
  ];
  for (const [g, obj] of groups) {
    if (!obj) continue;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v !== 'string' || !v.trim()) continue;
      console.log(`  ${g}.${k}: ${verdict(qm.lib, v, 'old')} → ${verdict(qm.lib, v, 'new')}`);
    }
  }
  for (const k of ['searchUrl', 'exploreUrl'] as const) {
    const v = (s0 as Record<string, unknown>)?.[k];
    if (typeof v === 'string' && v.trim()) console.log(`  ${k}: ${verdict(qm.lib, v, 'old')} → ${verdict(qm.lib, v, 'new')}`);
  }
}

// 全语料路由普查（新守卫口径）
let allWorker = 0, mixed = 0, allL1 = 0, noRule = 0;
const l1Reasons: Record<string, number> = {};
for (const s of corpus) {
  if (!s.rules.length) { noRule += 1; continue; }
  const vs = s.rules.map((r) => verdict(s.lib, r, 'new'));
  const w = vs.filter((v) => v === 'worker').length;
  if (w === vs.length) allWorker += 1;
  else if (w === 0) allL1 += 1;
  else mixed += 1;
}
console.log(`\n整体路由普查（733 源 · 新守卫 · 按规则段计）：全 worker=${allWorker} · 混合=${mixed} · 全 L1=${allL1} · 无规则=${noRule}`);

// 全 L1 的 15 源 + 原因
console.log('\n仍在 L1 的源（按规则段）：');
for (const s of corpus) {
  if (!s.rules.length) continue;
  const vs = s.rules.map((r) => verdict(s.lib, r, 'new'));
  if (vs.some((v) => v === 'worker')) continue;
  const blob = s.lib + s.rules.join('\n');
  const reason = needsJavaBridgeL1(blob) ? 'Java桥/路径' : 'document/内容';
  console.log(`  [${reason}] ${s.name.slice(0, 28)}`);
}
