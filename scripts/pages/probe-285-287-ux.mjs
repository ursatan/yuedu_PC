/**
 * `probe-285-287-ux.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-285-287-ux.mjs` 第 210 行 */
export function frag() {
  return ((async () => {
      const ss = window.__pinia._s.get('search');
      // ⚠️ 时序：scopeEngine 的 watch 会清 pickedSourceId（flush 在 microtask）——
      // 同一 tick 里连写两个属性，watch 回调在 doSearch 的 await 点执行 ⇒ 选中被清掉。
      // 真实用户操作（先选引擎、再选源、再点搜索）之间有真实间隔 ⇒ 探针也分两拍写。
      ss.scopeEngine = 'demo';
      await new Promise((x) => setTimeout(x, 60));
      ss.pickedSourceId = 'demo';
      ss.keyword = '我的';
      await ss.doSearch();
      return { view: ss.viewSourceId, total: ss.perSrc['demo'] ? ss.perSrc['demo'].totalCount : 0 };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 226 行 */
export function frag2() {
  return ((() => ({
      grid: !!document.querySelector('.single-grid'),
      tabs: !!document.querySelector('.kind-tabs'),
    }))());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 234 行 */
export function frag3() {
  return ([...document.querySelectorAll('.single-head button, .result-scroll button')].some((b) => (b.textContent || '').includes('返回聚合结果')));
}

/** 原片段在 `probe-285-287-ux.mjs` 第 238 行 */
export function frag4() {
  return ([...document.querySelectorAll('.single-head button')].some((b) => (b.textContent || '').includes('刷新本源')));
}

/** 原片段在 `probe-285-287-ux.mjs` 第 242 行 */
export function frag5() {
  return ((async () => {
      const ss = window.__pinia._s.get('search');
      ss.pickedSourceId = null;
      await ss.doSearch();
      return true;
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 248 行 */
export function frag6() {
  return (!!document.querySelector('.item-card'));
}

/** 原片段在 `probe-285-287-ux.mjs` 第 251 行 */
export function frag7() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      const hasBack = [...document.querySelectorAll('.single-head button')].some((b) => (b.textContent || '').includes('返回聚合结果'));
      return ss.viewSourceId && hasBack ? ss.viewSourceId : null;
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 266 行 */
export function frag8() {
  return (!!document.querySelector('.mask .dlg') && [...document.querySelectorAll('.mask .dlg-head b')].some((b) => (b.textContent || '').trim() === '换源'));
}

/** 原片段在 `probe-285-287-ux.mjs` 第 270 行 */
export function frag9() {
  return ((() => {
      const mask = document.querySelector('.mask');
      const dlg = mask && mask.querySelector('.dlg');
      if (!dlg) return { err: 'no-dlg' };
      const scroll = document.querySelector('.se-scroll');
      const inScroll = scroll ? scroll.contains(mask) : false;
      const hr = dlg.getBoundingClientRect();
      const el = document.elementFromPoint(hr.left + hr.width / 2, Math.max(2, hr.top + 10));
      return { inScroll, covered: el ? !dlg.contains(el) : true, top: Math.round(hr.top) };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 284 行 */
export function frag10() {
  return (document.querySelectorAll('.sw-card').length);
}

/** 原片段在 `probe-285-287-ux.mjs` 第 288 行 */
export function frag11() {
  return ((() => {
      const out = [];
      for (const c of document.querySelectorAll('.sw-chip')) {
        out.push({
          nm: (c.querySelector('.sw-nm') && c.querySelector('.sw-nm').textContent.trim()) || '',
          lns: [...c.querySelectorAll('.sw-ln')].map((x) => x.textContent.trim()),
          cur: c.disabled,
        });
      }
      return out;
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 308 行 */
export function frag12() {
  return ((() => {
      const dlg = document.querySelector('.mask .dlg');
      return {
        cks: [...dlg.querySelectorAll('.sw-ck')].map((x) => x.textContent.trim()),
        hasGroup: !!dlg.querySelector('.sg-btn'),
        refresh: [...dlg.querySelectorAll('button')].some((b) => (b.textContent || '').includes('重新搜索')),
        foot: [...dlg.querySelectorAll('.dlg-foot button')].map((b) => (b.textContent || '').trim()),
        // 实证用：控制行里到底有哪些按钮（探针自检，不进断言）
        ctrlBtns: [...dlg.querySelectorAll('.sw-ctrl button')].map((b) => (b.textContent || '').trim()),
      };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 329 行 */
export function frag13() {
  return ((() => {
      const cards = [...document.querySelectorAll('.sw-card')];
      return cards.map((c) => [...c.querySelectorAll('.sw-chip .sw-ln')].map((x) => x.textContent.trim()));
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 333 行 */
export function frag14() {
  return ((() => {
      const ck = [...document.querySelectorAll('.sw-ck')].find((x) => x.textContent.includes('校验作者'));
      ck.querySelector('input').click();
      window.__ckState = ck.querySelector('input').checked;
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 340 行 */
export function frag15() {
  return ((() => {
      const cards = [...document.querySelectorAll('.sw-card')];
      return {
        ck: window.__ckState,
        cards: cards.map((c) => [...c.querySelectorAll('.sw-chip .sw-ln')].map((x) => x.textContent.trim())),
        chipCounts: cards.map((c) => c.querySelectorAll('.sw-chip').length),
      };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 355 行 */
export function frag16() {
  return ((() => {
      const ck = [...document.querySelectorAll('.sw-ck')].find((x) => x.textContent.includes('校验作者'));
      ck.querySelector('input').click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 363 行 */
export function frag17() {
  return ((() => {
      const chip = [...document.querySelectorAll('.sw-chip')].find((c) => !c.disabled);
      if (!chip) return 'no-chip';
      chip.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 370 行 */
export function frag18() {
  return (!document.querySelector('.mask .dlg'));
}

/** 原片段在 `probe-285-287-ux.mjs` 第 400 行 */
export function frag19() {
  return ((() => {
      const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes('演示源'));
      const more = [...(row ? row.querySelectorAll('td.src-ops > button') : [])].find((b) => (b.textContent || '').trim() === '⋯');
      if (more) more.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 407 行 */
export function frag20() {
  return ((() => {
      const item = [...document.querySelectorAll('.src-ops-menu .src-ops-mi')].find((b) => (b.textContent || '').includes('置底'));
      return item ? { hasSvg: !!item.querySelector('svg'), txt: item.textContent.trim() } : null;
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 412 行 */
export function frag21() {
  return ((() => { document.body.click(); return 'ok'; })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 418 行 */
export function frag22() {
  return ((() => {
      const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes('演示源'));
      const more = row && [...row.querySelectorAll('td.src-ops > button')].find((b) => (b.textContent || '').trim() === '⋯');
      if (more) more.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 425 行 */
export function frag23() {
  return ((() => {
      const item = [...document.querySelectorAll('.src-ops-menu .src-ops-mi')].find((b) => (b.textContent || '').includes('搜索'));
      if (item) item.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 431 行 */
export function frag24() {
  return ((() => {
      const heads = [...document.querySelectorAll('.mask .dlg-head')];
      const h = heads.find((x) => (x.textContent || '').includes('⌕ 搜索'));
      if (!h) return null;
      return { sub: (h.querySelector('.sub') && h.querySelector('.sub').textContent.trim()) || '' };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 440 行 */
export function frag25() {
  return ((() => {
      const i = document.querySelector('.ss-bar .kw');
      i.value = '我的';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 446 行 */
export function frag26() {
  return ((() => {
      const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('搜索'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 451 行 */
export function frag27() {
  return (document.querySelectorAll('.mask .pcard').length);
}

/** 原片段在 `probe-285-287-ux.mjs` 第 453 行 */
export function frag28() {
  return ((() => {
      const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('刷新'));
      return b ? { has: true, disabled: b.disabled } : { has: false };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 458 行 */
export function frag29() {
  return ((() => {
      const card = document.querySelector('.mask .pcard');
      if (!card) return null;
      return {
        title: (card.querySelector('.pc-title') && card.querySelector('.pc-title').textContent.trim().slice(0, 18)) || '',
        lines: [2, 3].map((n) => (card.querySelector('.pc-line' + n) && card.querySelector('.pc-line' + n).textContent.trim().slice(0, 16)) || ''),
        actions: !!card.querySelector('.cover-actions'),
      };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 470 行 */
export function frag30() {
  return ((() => {
      const masks = [...document.querySelectorAll('.mask')].filter((m) => m.querySelector('.dlg-head') && (m.querySelector('.dlg-head').textContent || '').includes('⌕ 搜索'));
      const x = masks[0] && masks[0].querySelector('.dlg-head .btn.ghost');
      if (x) x.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 482 行 */
export function frag31() {
  return ((() => {
      const b = window.__pinia._s.get('discover');
      const st = b && b.buckets && b.buckets['legado'];
      const stx = window.__pinia._s.get('sources');
      const s = st && stx ? stx.sources.find((x) => x.id === st.sourceId) : null;
      return s ? s.name || s.id : null;
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 490 行 */
export function frag32() {
  return ((() => {
      const head = document.querySelector('.right-head');
      if (!head) return 'no-head';
      const b = [...head.querySelectorAll('button')].find((x) => (x.textContent || '').includes('搜索'));
      if (!b) return 'no-btn';
      return { disabled: b.disabled };
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 499 行 */
export function frag33() {
  return ((() => {
      const head = document.querySelector('.right-head');
      if (!head) return 'no-head';
      const b = [...head.querySelectorAll('button')].find((x) => (x.textContent || '').includes('搜索'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-285-287-ux.mjs` 第 507 行 */
export function frag34() {
  return ((() => {
      const heads = [...document.querySelectorAll('.mask .dlg-head')];
      const h = heads.find((x) => (x.textContent || '').includes('⌕ 搜索'));
      return h ? ((h.querySelector('.sub') && h.querySelector('.sub').textContent.trim()) || '') : null;
    })());
}
