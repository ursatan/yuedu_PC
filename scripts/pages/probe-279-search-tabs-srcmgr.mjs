/**
 * `probe-279-search-tabs-srcmgr.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 181 行 */
export function frag() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.keyword = '我的';
      return 'typed';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 187 行 */
export function frag2() {
  return ((() => {
      const el = document.querySelector('.result-scroll .card.empty');
      const t = el ? el.textContent.replace(/\s+/g, ' ') : '';
      return { has: !!el, noHit: t.includes('没有命中'), hint: t.includes('输入关键词开始聚合搜索'), text: t.slice(0, 70) };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 196 行 */
export function frag3() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      ss.scopeGroup = 'mock279';
      ss.initialPoolSize = 2;
      return 'set';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 202 行 */
export function frag4() {
  return ((() => { return window.__pinia._s.get('search').doSearch(); })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 204 行 */
export function frag5() {
  return ((() => {
        const ss = window.__pinia._s.get('search');
        return { searching: ss.searching, merged: ss.mergedHits.length, raw: ss.rawHitCount };
      })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 214 行 */
export function frag6() {
  return ((() => {
      const el = document.querySelector('.sr-meta .live-stats');
      const t = el ? el.textContent.replace(/\s+/g, ' ') : '';
      return { has: !!el, text: t.slice(0, 90) };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 223 行 */
export function frag7() {
  return ((() => {
      const tabs = [...document.querySelectorAll('.kind-tabs .ktab')];
      return { n: tabs.length, texts: tabs.map((x) => x.textContent.replace(/\s+/g, ' ').trim()) };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 231 行 */
export function frag8() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const vid = 'inject-video-src';
      ss.perSrc[vid] = { pages: [[{ sourceId: vid, kind: 'video', title: '测试影片A', cover: '', payload: { id: 1 } }]], totalCount: 1, noMore: true, cursor: 1, failCount: 0 };
      ss.sourceStatus[vid] = { name: '注入影视源', kind: 'maccms', status: 'ok', count: 1 };
      return 'injected';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 238 行 */
export function frag9() {
  return ((() => {
      const tabs = [...document.querySelectorAll('.kind-tabs .ktab')];
      return tabs.length >= 2 ? { n: tabs.length, texts: tabs.map((x) => x.textContent.replace(/\s+/g, ' ').trim()) } : null;
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 244 行 */
export function frag10() {
  return ((() => {
      const t = [...document.querySelectorAll('.kind-tabs .ktab')].find((x) => (x.textContent || '').includes('影视'));
      if (t) t.click();
      return 'clicked';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 250 行 */
export function frag11() {
  return ((() => {
      const head = document.querySelector('.grp-head');
      const cards = document.querySelectorAll('.item-card').length;
      return { head: head ? head.textContent.replace(/\s+/g, ' ').trim().slice(0, 50) : '', cards };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 258 行 */
export function frag12() {
  return ((() => {
      const t = [...document.querySelectorAll('.kind-tabs .ktab')].find((x) => (x.textContent || '').includes('书籍'));
      if (t) t.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 266 行 */
export function frag13() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      return { n: chips.length, hasAll: chips.some((x) => (x.textContent || '').trim() === '全部') };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 274 行 */
export function frag14() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('甲书源'));
      if (t) t.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 281 行 */
export function frag15() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      return { view: ss.viewSourceId, hasHead: !!document.querySelector('.single-head') };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 285 行 */
export function frag16() {
  return ((() => {
      const b = [...document.querySelectorAll('.single-head button')].find((x) => (x.textContent || '').includes('返回聚合'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 291 行 */
export function frag17() {
  return ((() => window.__pinia._s.get('search').viewSourceId)());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 296 行 */
export function frag18() {
  return ((() => {
      const chips = [...document.querySelectorAll('.src-bar-row .cat-scroller .cs-chip')];
      const t = chips.find((x) => (x.textContent || '').includes('乙书源'));
      if (t) t.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 303 行 */
export function frag19() {
  return ((() => {
      const head = document.querySelector('.single-head');
      const sc = document.querySelector('.result-scroll');
      if (!head || !sc) return null;
      const pos = getComputedStyle(head).position;
      sc.scrollTop = 600; // 造出滚动状态
      const top1 = head.getBoundingClientRect().top - sc.getBoundingClientRect().top;
      return { pos, topAfterScroll: Math.round(top1) };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 317 行 */
export function frag20() {
  return ((() => { location.hash = '#/source-mgr'; return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 318 行 */
export function frag21() {
  return ((() => (document.querySelector('.src-count') ? 'sources' : null))());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 320 行 */
export function frag22() {
  return ((() => ({
        hash: location.hash,
        body: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 220),
        toolbars: document.querySelectorAll('.toolbar').length,
      }))());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 329 行 */
export function frag23() {
  return ((() => {
      const catbar = document.querySelector('.catbar');
      const btns = [...document.querySelectorAll('.toolbar .fd-btn')];
      const eng = btns[0];
      return {
        catbarGone: !catbar,
        engFound: !!eng,
        text: eng ? eng.textContent.replace(/\s+/g, ' ').trim() : '',
      };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 342 行 */
export function frag24() {
  return ((() => { document.querySelector('.toolbar .fd-btn').click(); return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 344 行 */
export function frag25() {
  return ((() => {
      const lis = [...document.querySelectorAll('.fd-menu li')].map((x) => (x.textContent || '').replace(/\s+/g, ' ').trim());
      return { opts: lis.slice(0, 4) };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 350 行 */
export function frag26() {
  return ((() => { document.body.click(); return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 353 行 */
export function frag27() {
  return ((() => ({ fdCount: document.querySelectorAll('.toolbar .fd-btn').length }))());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 355 行 */
export function frag28() {
  return ((() => { window.__pinia._s.get('sources').srcKind = 'legado'; return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 357 行 */
export function frag29() {
  return ((() => {
      const btns = [...document.querySelectorAll('.toolbar .fd-btn')];
      const typeBtn = btns.find((x) => (x.textContent || '').includes('类型'));
      if (!typeBtn) return { typeVisible: false };
      typeBtn.click();
      return { typeVisible: true, pending: true };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 365 行 */
export function frag30() {
  return ((() => ({
      opts: [...document.querySelectorAll('.fd-menu li')].map((x) => (x.textContent || '').replace(/\s+/g, ' ').trim()).slice(0, 3),
    }))());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 370 行 */
export function frag31() {
  return ((() => { document.body.click(); return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 374 行 */
export function frag32() {
  return ((() => { window.__pinia._s.get('sources').srcKind = 'maccms'; return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 376 行 */
export function frag33() {
  return ((() => {
      const st = window.__pinia._s.get('sources');
      return {
        fdCount: document.querySelectorAll('.toolbar .fd-btn').length,
        shown: st.shownSources.length,
        allMaccms: st.shownSources.every((s) => s.kind === 'maccms'),
      };
    })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 386 行 */
export function frag34() {
  return ((() => { window.__pinia._s.get('sources').srcKind = 'all'; return 'ok'; })());
}

/** 原片段在 `probe-279-search-tabs-srcmgr.mjs` 第 390 行 */
export function frag35() {
  return ((() => {
      // 页面有两个 .toolbar（顶部按钮行 + 筛选行）⇒ 取含筛选框的那个
      const row = [...document.querySelectorAll('.toolbar')].find((r) => r.querySelector('input[placeholder*="搜索"]'));
      if (!row) return null;
      const eng = row.querySelector('.fd-btn');
      const input = row.querySelector('input[placeholder*="搜索"]');
      const group = row.querySelector('.src-group-filter');
      const chks = [...row.querySelectorAll('.chk')];
      const els = [eng, input, group, ...chks].filter(Boolean);
      const ys = els.map((x) => Math.round(x.getBoundingClientRect().top));
      const hs = els.map((x) => Math.round(x.getBoundingClientRect().height));
      if (ys.length < 5) return { ys, n: ys.length };
      return { n: ys.length, spread: Math.max(...ys) - Math.min(...ys), heights: [...new Set(hs)] };
    })());
}
