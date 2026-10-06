/**
 * `probe-273-aggregate-search.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-273-aggregate-search.mjs` 第 143 行 */
export function frag() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.initialPoolSize = 1;
      // #282 起服务端源列表按 customOrder 排序 ⇒ 候选第一不再恒为内置 demo 源（可能是无网
      // 真实源，沙箱里必失败）—— 显式限定 demo 引擎，候选池恒为可离线出数的 demo 源。
      ss.scopeEngine = 'demo';
      ss.keyword = '测试';
      return 'set';
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 153 行 */
export function frag2() {
  return (window.__pinia._s.get('search').doSearch());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 155 行 */
export function frag3() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, cand: ss.candidates.length, idle: ss.idleSourceIds.length, merged: ss.mergedHits.length };
      })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 166 行 */
export function frag4() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const hit = ss.mergedHits.find((h) => h.kind === 'book' && h.title.includes('测试'));
      return hit ? { sources: hit.sources.length, title: hit.title } : null;
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 176 行 */
export function frag5() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => (x.textContent || '').includes('演示源B'));
      if (!target) return 'no-chip:' + chips.length;
      target.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 185 行 */
export function frag6() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        const hit = ss.mergedHits.find((h) => h.kind === 'book' && h.title.includes('测试'));
        return { idle: ss.idleSourceIds.length, sources: hit ? hit.sources.length : 0, view: !!ss.viewSourceId };
      })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 196 行 */
export function frag7() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const okNames = Object.values(ss.sourceStatus).filter((s) => s.status === 'ok').map((s) => s.name);
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => {
        const t = (x.textContent || '').trim();
        return !(t.includes('演示源B')) && okNames.some((n) => t.startsWith(n));
      });
      if (!target) return 'no-chip:ok=' + okNames.length;
      target.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 209 行 */
export function frag8() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      if (!ss.viewSourceId) return null;
      return { cards: document.querySelectorAll('.single-grid .item-card').length };
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 217 行 */
export function frag9() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const scope = ss.perSrc[ss.viewSourceId];
      return scope && scope.cursor >= 2 ? { cursor: scope.cursor, cards: document.querySelectorAll('.single-grid .item-card').length } : null;
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 226 行 */
export function frag10() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 232 行 */
export function frag11() {
  return (window.__pinia._s.get('search').viewSourceId);
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 236 行 */
export function frag12() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const book = ss.mergedHits.filter((h) => h.kind === 'book');
      const video = ss.mergedHits.filter((h) => h.kind === 'video');
      return { book: book.length, video: video.length, bookTitles: book.map((h) => h.title), videoTitles: video.map((h) => h.title) };
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 245 行 */
export function frag13() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'demo';
      ss.initialPoolSize = 9;
      return 'ok';
    })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 251 行 */
export function frag14() {
  return ((() => { const ss = window.__pinia._s.get('search'); return ss.doSearch(); })());
}

/** 原片段在 `probe-273-aggregate-search.mjs` 第 253 行 */
export function frag15() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, cand: ss.candidates.length, allDemo: ss.candidates.every((c) => c.kind === 'demo') };
      })());
}
