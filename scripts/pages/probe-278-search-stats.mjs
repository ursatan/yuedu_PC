/**
 * `probe-278-search-stats.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-278-search-stats.mjs` 第 149 行 */
export function frag() {
  return ((() => {
      const el = document.querySelector('.result-scroll');
      if (el) el.scrollTop = el.scrollHeight;
      const ss = window.__pinia._s.get('search');
      const sid = ss.viewSourceId;
      const sc = sid ? ss.perSrc[sid] : null;
      if (!sid || !sc || ss.busySourceIds.has(sid)) return null;
      return { total: sc.totalCount, cursor: sc.cursor, noMore: sc.noMore };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 216 行 */
export function frag2() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeGroup = 'mock278';   // 分组筛选隔离真实源池（候选只剩 3 个 mock 源）
      ss.initialPoolSize = 3;
      ss.keyword = '我的';
      return 'set';
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 223 行 */
export function frag3() {
  return ((() => { return window.__pinia._s.get('search').doSearch(); })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 225 行 */
export function frag4() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, merged: ss.mergedHits.length, raw: ss.rawHitCount, cand: ss.candidates.length };
      })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 235 行 */
export function frag5() {
  return ((() => {
      const h = [...document.querySelectorAll('.grp-head')].find((x) => (x.textContent || '').includes('书籍'));
      return h && /共\s*15\s*组\s*·\s*15\s*条/.test(h.textContent) ? { text: h.textContent.replace(/\s+/g, ' ').trim() } : null;
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 242 行 */
export function frag6() {
  return ((() => { document.querySelector('.tb-src-btn')?.click(); return 'ok'; })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 244 行 */
export function frag7() {
  return ((() => {
      const rows = [...document.querySelectorAll('.sp-row')];
      const t = rows.find((x) => (x.textContent || '').includes('甲书源'));
      if (!t) return { found: false, rows: rows.length };
      t.click();
      return { found: true };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 252 行 */
export function frag8() {
  return ((() => {
      const b = document.querySelector('.tb-src-btn');
      return { text: b ? b.textContent.trim() : '', h: b ? b.offsetHeight : 0 };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 257 行 */
export function frag9() {
  return ((() => {
      const s = document.querySelector('.searchbar .fd-btn');
      return { h: s ? s.offsetHeight : 0 };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 266 行 */
export function frag10() {
  return ((() => {
      const row = document.querySelector('.src-bar-row');
      const bar = document.querySelector('.src-bar-row .cat-scroller');
      if (!row || !bar) return null;
      const rw = row.getBoundingClientRect().width;
      const bw = bar.getBoundingClientRect().width;
      const chips = [...bar.querySelectorAll('.cs-chip')].map((x) => x.textContent.trim());
      const sameRow = row.querySelectorAll('.live-stats, .lim, .tag.acc').length;
      return { ratio: +(bw / rw).toFixed(2), chips, sameRow };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 279 行 */
export function frag11() {
  return ((() => {
      if (!document.querySelector('.sp-row.sp-all')) document.querySelector('.tb-src-btn')?.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 284 行 */
export function frag12() {
  return ((() => { document.querySelector('.sp-row.sp-all')?.click(); return 'ok'; })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 288 行 */
export function frag13() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('乙书源'));
      if (t) t.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 296 行 */
export function frag14() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 302 行 */
export function frag15() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const el = document.querySelector('.sr-meta .live-stats');
      return { merged: ss.mergedHits.length, raw: ss.rawHitCount, stats: el ? el.textContent.replace(/\s+/g, ' ').trim() : '' };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 312 行 */
export function frag16() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('丙书源'));
      if (t) t.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 320 行 */
export function frag17() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 326 行 */
export function frag18() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const el = document.querySelector('.sr-meta .live-stats');
      return { merged: ss.mergedHits.length, raw: ss.rawHitCount, stats: el ? el.textContent.replace(/\s+/g, ' ').trim() : '' };
    })());
}

/** 原片段在 `probe-278-search-stats.mjs` 第 335 行 */
export function frag19() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        return { perSrc: Object.fromEntries(Object.entries(ss.perSrc).map(([k, v]) => [k.slice(-14), { total: v.totalCount, cursor: v.cursor, noMore: v.noMore }])) };
      })());
}
