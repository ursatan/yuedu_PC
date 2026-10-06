/**
 * `probe-275-search-ux.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-275-search-ux.mjs` 第 147 行 */
export function frag() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.initialPoolSize = 1;
      // #282 起服务端源列表按 customOrder 排序 ⇒ 候选第一不再是内置 demo 源（可能是无网
      // 真实源，沙箱里必失败）—— 显式限定 demo 引擎，候选池恒为可离线出数的 demo 源。
      ss.scopeEngine = 'demo';
      ss.keyword = '测试';
      return 'set';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 156 行 */
export function frag2() {
  return ((() => {
      const bar = document.querySelector('.searchbar');
      if (!bar) return null;
      // #280 起 3 下拉 = FilterDropdown x2（引擎/类型）+ SourceGroupFilter（分组）
      return {
        drops: bar.querySelectorAll('.fd-btn').length + bar.querySelectorAll('.sg-btn').length,
        srcList: !!bar.querySelector('.src-panel .tb-src-btn'),
        kw: !!bar.querySelector('.kw'),
        btn: !!(bar.querySelector('.btn.primary')),
      };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 171 行 */
export function frag3() {
  return ((() => { const ss = window.__pinia._s.get('search'); return ss.doSearch(); })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 173 行 */
export function frag4() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, merged: ss.mergedHits.length };
      })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 182 行 */
export function frag5() {
  return ((() => {
      const heads = [...document.querySelectorAll('.grp-head')];
      const book = heads.find((x) => (x.textContent || '').includes('书籍'));
      // #278 起分组头带全量条数：「书籍 共N组 · M条「测试」」
      return book && /共\s*\d+\s*组\s*·\s*\d+\s*条\s*「测试」/.test(book.textContent) ? { head: book.textContent.replace(/\s+/g, ' ').slice(0, 60) } : null;
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 191 行 */
export function frag6() {
  return ((() => {
      const btn = [...document.querySelectorAll('.src-btn')].find((x) => (x.textContent || '').includes('ms'));
      if (!btn) return null;
      const ss = window.__pinia._s.get('search');
      const sid = Object.keys(ss.sourceStatus).find((k) => ss.sourceStatus[k].count > 0);
      const name = sid ? ss.sourceStatus[sid].name : '';
      return { text: btn.textContent.replace(/\s+/g, ' ').trim().slice(0, 50), srcName: name, hasName: name ? btn.textContent.includes(name) : false };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 203 行 */
export function frag7() {
  return ((() => {
      const el = document.querySelector('.sr-meta .live-stats');
      return el ? { text: el.textContent.replace(/\s+/g, ' ').trim() } : null;
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 213 行 */
export function frag8() {
  return ((() => {
      const btn = document.querySelector('.tb-src-btn');
      if (btn) btn.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 219 行 */
export function frag9() {
  return ((() => {
      const bar = document.querySelector('.searchbar');
      const pop = document.querySelector('.src-popup');
      const ca = document.querySelector('.item-card .cover-actions');
      const r = pop ? pop.getBoundingClientRect() : null;
      return {
        overflowX: bar ? getComputedStyle(bar).overflowX : null,
        popVisible: !!pop && r.bottom > 0 && r.height > 100,
        vStack: ca ? getComputedStyle(ca).flexDirection === 'column' : null,
      };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 230 行 */
export function frag10() {
  return ((() => { document.querySelector('.tb-src-btn')?.click(); return 'ok'; })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 239 行 */
export function frag11() {
  return ((() => { const ss = window.__pinia._s.get('search'); ss.scopeEngine = 'all'; return ss.scopeEngine; })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 241 行 */
export function frag12() {
  return ((() => {
      const btn = [...document.querySelectorAll('.src-panel button')].find((x) => (x.textContent || '').includes('源列表'));
      btn.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 247 行 */
export function frag13() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const rows = [...document.querySelectorAll('.sp-row')];
      const target = rows.find((x) => (x.textContent || '').includes('死源测试'));
      if (!target) return { rows: rows.length, picked: false };
      target.click();
      return { rows: rows.length, picked: ss.pickedSourceId != null };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 257 行 */
export function frag14() {
  return (document.querySelector('.tb-src-btn').textContent.trim().slice(0, 24));
}

/** 原片段在 `probe-275-search-ux.mjs` 第 260 行 */
export function frag15() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      return { chips: chips.length, onlyDead: chips.length === 1 && (chips[0].textContent || '').includes('死源测试') };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 266 行 */
export function frag16() {
  return ((() => { document.querySelector('.searchbar .btn.primary').click(); return 'ok'; })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 267 行 */
export function frag17() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      if (ss.searching) return null;
      const el = document.querySelector('.sr-meta .live-stats');
      return { cand: ss.candidates.length, text: el ? el.textContent.replace(/\s+/g, ' ').trim() : '' };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 277 行 */
export function frag18() {
  return ((() => {
      if (document.querySelector('.sp-row.sp-all')) return 'open';
      document.querySelector('.tb-src-btn')?.click();
      return 'reopened';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 283 行 */
export function frag19() {
  return ((() => { document.querySelector('.sp-row.sp-all')?.click(); return 'ok'; })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 285 行 */
export function frag20() {
  return ((() => ({ picked: window.__pinia._s.get('search').pickedSourceId }))());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 286 行 */
export function frag21() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      return { chips: chips.length, hasAll: chips.some((x) => (x.textContent || '').trim() === '全部') };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 294 行 */
export function frag22() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => (x.textContent || '').includes('死源测试'));
      if (target) target.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 300 行 */
export function frag23() {
  return ((() => {
      const empty = [...document.querySelectorAll('.result-scroll .card.empty')];
      const hit = empty.find((x) => (x.textContent || '').includes('没有更多的'));
      return hit ? { text: hit.textContent.replace(/\s+/g, ' ').slice(0, 80) } : null;
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 306 行 */
export function frag24() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 314 行 */
export function frag25() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 320 行 */
export function frag26() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const target = chips.find((x) => (x.textContent || '').includes('演示'));
      if (target) target.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 326 行 */
export function frag27() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const scope = ss.viewSourceId ? ss.perSrc[ss.viewSourceId] : null;
      return scope && scope.totalCount >= 2 ? { total: scope.totalCount, cursor: scope.cursor } : null;
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 337 行 */
export function frag28() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        const sid = ss.viewSourceId;
        if (!sid) return null;
        const scope = ss.perSrc[sid];
        if (scope.__probeTag !== 'old') {
          return !ss.busySourceIds.has(sid) && scope.totalCount >= 2 ? 'done' : null;
        }
        if (ss.busySourceIds.has(sid)) return null; // busy 中守卫会拒绝 ⇒ 不点，下轮再试
        scope.__probeTag = 'old';
        const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('刷新本源'));
        if (b) b.click();
        return null;
      })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 355 行 */
export function frag29() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        const sid = ss.viewSourceId;
        const sc = sid ? ss.perSrc[sid] : null;
        const stx = sid ? ss.sourceStatus[sid] : null;
        return {
          view: sid,
          scope: sc ? { total: sc.totalCount, cursor: sc.cursor, noMore: sc.noMore, fail: sc.failCount, pages: sc.pages.length } : null,
          st: stx ? { status: stx.status, count: stx.count, error: stx.error ?? '' } : null,
          busy: [...ss.busySourceIds],
        };
      })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 371 行 */
export function frag30() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'maccms';
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 378 行 */
export function frag31() {
  return ((() => {
      document.querySelector('.searchbar .sg-btn').click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 383 行 */
export function frag32() {
  return ((() => {
      const menu = document.querySelector('.searchbar .sg-menu');
      const opts = menu ? [...menu.querySelectorAll('li')].map((o) => (o.textContent || '').replace(/\s+/g, ' ').trim()) : [];
      document.body.click();
      return { opts, noLegadoGroup: !opts.some((x) => x.includes('起点')) };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 393 行 */
export function frag33() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'all';
      ss.viewSourceId = null;
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 400 行 */
export function frag34() {
  return ((() => {
      const bar = document.querySelector('.src-bar-row .cat-scroller');
      if (!bar) return null;
      const chips = [...bar.querySelectorAll('.cs-chip')];
      return {
        chips: chips.length,
        hasAll: chips.some((x) => (x.textContent || '').trim() === '全部'),
        hasDemo: chips.some((x) => (x.textContent || '').includes('演示源')),
      };
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 413 行 */
export function frag35() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.viewSourceId = 'x-dummy';
      return 'set';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 418 行 */
export function frag36() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 423 行 */
export function frag37() {
  return ((() => window.__pinia._s.get('search').viewSourceId)());
}

/** 原片段在 `probe-275-search-ux.mjs` 第 428 行 */
export function frag38() {
  return ((() => {
      const ca = document.querySelector('.item-card .cover-actions');
      if (!ca) return null;
      const primary = ca.querySelector('.cover-btn.primary');
      return {
        cls: !!ca && ca.classList.contains('cover-actions'),
        primaryCls: !!primary && primary.classList.contains('cover-btn'),
        text: (primary?.textContent || '').replace(/\s+/g, '').slice(0, 8),
      };
    })());
}
