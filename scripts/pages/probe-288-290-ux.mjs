/**
 * `probe-288-290-ux.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-288-290-ux.mjs` 第 98 行 */
export function frag(a0) {
  return ((() => {
    const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes(a0));
    if (!row) return 'no-row';
    const more = [...row.querySelectorAll('td.src-ops > button')].find((b) => (b.textContent || '').trim() === '⋯');
    if (!more) return 'no-dots';
    more.click();
    return 'ok';
  })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 108 行 */
export function frag2() {
  return ((() => {
    const item = [...document.querySelectorAll('.src-ops-menu .src-ops-mi')].find((b) => (b.textContent || '').includes('搜索'));
    if (!item) return 'no-item';
    item.click();
    return 'ok';
  })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 262 行 */
export function frag3() {
  return (document.querySelector('.src-popup'));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 267 行 */
export function frag4() {
  return ((function () {
      const el = document.querySelector('.sp-search input');
      if (!el) return { err: 'no-input' };
      el.focus();
      el.dispatchEvent(new CompositionEvent('compositionstart', { data: 'yi' }));
      el.value = 'yi';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new CompositionEvent('compositionupdate', { data: '一' }));
      el.value = '一';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new CompositionEvent('compositionend', { data: '一半小说' }));
      el.value = '一半小说';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return { val: el.value, popupAlive: !!document.querySelector('.src-popup'), focused: document.activeElement === el };
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 283 行 */
export function frag5() {
  return (({ rows: document.querySelectorAll('.sp-row').length, popupAlive: !!document.querySelector('.src-popup'), focused: document.activeElement === document.querySelector('.sp-search input') }));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 290 行 */
export function frag6() {
  return ((function () { const b = document.querySelector('.src-popup').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 294 行 */
export function frag7() {
  return (!!document.querySelector('.src-popup'));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 301 行 */
export function frag8() {
  return (!document.querySelector('.src-popup'));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 308 行 */
export function frag9() {
  return (document.querySelector('.src-popup'));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 310 行 */
export function frag10() {
  return ((async () => {
      const ss = window.__pinia._s.get('search');
      ss.scopeEngine = 'demo';
      await new Promise((x) => setTimeout(x, 60));
      ss.pickedSourceId = 'demo';
      ss.keyword = '我的';
      await ss.doSearch();
      const scope = ss.perSrc['demo'];
      if (!scope) return { err: 'no-scope' };
      scope.pages[0].push({
        kind: 'book', title: '信息超长的书名会被截断但正文区会很高',
        subtitle: '这是一段非常长的副标题用来把卡片正文撑高 —— '.repeat(6),
        cover: '', payload: { author: '长信息作者', lastChapter: '第999章' },
      });
      await new Promise((x) => setTimeout(x, 600));
      const cards = [...document.querySelectorAll('.sg-card')];
      const card = cards[cards.length - 1];
      if (!card) return { err: 'no-card', view: ss.viewSourceId, sg: document.querySelectorAll('.single-grid').length, cards: cards.length, perPages: (ss.perSrc['demo'] && ss.perSrc['demo'].pages ? ss.perSrc['demo'].pages.map((p) => p.length) : null), scrollHtml: (document.querySelector('.result-scroll') && document.querySelector('.result-scroll').innerHTML.replace(/s+/g, ' ').slice(0, 260)) || null, busy: [...ss.busySourceIds] };
      const wrap = card.querySelector('.cover-wrap');
      const acts = card.querySelector('.cover-actions');
      if (!wrap || !acts) return { err: 'no-wrap' };
      // 封面 = wrap 的第一个子元素（CoverImage 根：img.cv-img 或 div.cv-gen —— cover 为空时走 cv-gen）
      const cover = wrap.firstElementChild;
      const wr = wrap.getBoundingClientRect();
      const ar = acts.getBoundingClientRect();
      const cr = cover ? cover.getBoundingClientRect() : null;
      return {
        wrapH: Math.round(wr.height),
        coverH: cr ? Math.round(cr.height) : null,
        actBottom: Math.round(ar.bottom),
        coverBottom: cr ? Math.round(cr.bottom) : null,
        cards: cards.length,
      };
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 350 行 */
export function frag11() {
  return ((async () => {
      const ss = window.__pinia._s.get('search');
      ss.pickedSourceId = null;
      await ss.doSearch();
      return true;
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 356 行 */
export function frag12() {
  return (!!document.querySelector('.item-card .cover-wrap'));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 357 行 */
export function frag13() {
  return ((() => {
      const card = [...document.querySelectorAll('.item-card')].find((c) => c.querySelector('.cover-wrap'));
      if (!card) return null;
      const wrap = card.querySelector('.cover-wrap');
      const cover = wrap.firstElementChild;
      const wr = wrap.getBoundingClientRect();
      const cr = cover ? cover.getBoundingClientRect() : null;
      const ar = card.querySelector('.cover-actions').getBoundingClientRect();
      return { wrapH: Math.round(wr.height), coverH: cr ? Math.round(cr.height) : null, actBottom: Math.round(ar.bottom), coverBottom: cr ? Math.round(cr.bottom) : null };
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 381 行 */
export function frag14() {
  return (!!document.querySelector('.mask .sw-ctrl'));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 382 行 */
export function frag15() {
  return ((() => {
      const dlg = document.querySelector('.mask .dlg');
      const sel = dlg.querySelector('.sw-n');
      return sel ? { val: Number(sel.value), opts: [...sel.options].map((o) => o.textContent.trim()) } : null;
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 389 行 */
export function frag16() {
  return (window.__aggCalls);
}

/** 原片段在 `probe-288-290-ux.mjs` 第 390 行 */
export function frag17() {
  return ((() => {
      const sel = document.querySelector('.mask .sw-n');
      sel.value = '10';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 397 行 */
export function frag18() {
  return (({ calls: window.__aggCalls, scope: (document.querySelector('.sw-scope') && document.querySelector('.sw-scope').textContent.trim()) || '' }));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 401 行 */
export function frag19() {
  return ([...document.querySelectorAll('.sw-ctrl button')].map((b) => (b.textContent || '').trim()));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 405 行 */
export function frag20() {
  return ((() => { const m = document.querySelector('.mask'); const x = m && m.querySelector('.dlg-head .btn.ghost'); if (x) x.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 414 行 */
export function frag21() {
  return ((() => { localStorage.removeItem('yuedu.srcSearchHistory'); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 418 行 */
export function frag22() {
  return ((() => {
      const i = document.querySelector('.ss-bar .kw');
      i.value = '桩词';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 424 行 */
export function frag23() {
  return ((() => { const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('搜索')); if (b) b.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 425 行 */
export function frag24() {
  return (document.querySelectorAll('.mask .pcard').length);
}

/** 原片段在 `probe-288-290-ux.mjs` 第 428 行 */
export function frag25() {
  return ((() => { const m = [...document.querySelectorAll('.mask')].find((x) => (x.textContent || '').includes('⌕ 搜索')); const x = m && m.querySelector('.dlg-head .btn.ghost'); if (x) x.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 431 行 */
export function frag26() {
  return (({
      kw: (document.querySelector('.ss-bar .kw') && document.querySelector('.ss-bar .kw').value) || '',
      cards: document.querySelectorAll('.mask .pcard').length,
      idle: [...document.querySelectorAll('.mask .dlg-body .hint')].map((h) => h.textContent.trim()).join('|')
    }));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 442 行 */
export function frag27() {
  return ((() => { const i = document.querySelector('.ss-bar .kw'); i.focus(); i.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 444 行 */
export function frag28() {
  return ((() => {
      const p = document.querySelector('.hist-panel');
      if (!p) return null;
      return { chips: [...p.querySelectorAll('.hist-chip')].map((c) => (c.textContent || '').replace('×', '').trim()), hasClear: !!p.querySelector('.hist-clear') };
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 451 行 */
export function frag29() {
  return ((() => { const x = document.querySelector('.hist-chip .hist-x'); if (x) x.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 453 行 */
export function frag30() {
  return (({ chips: [...document.querySelectorAll('.hist-chip')].map((c) => (c.textContent || '').replace('×', '').trim()), ls: localStorage.getItem('yuedu.srcSearchHistory') }));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 458 行 */
export function frag31() {
  return ((() => {
      const i = document.querySelector('.ss-bar .kw');
      i.value = '桩词';
      i.dispatchEvent(new Event('input', { bubbles: true }));
      const b = [...document.querySelectorAll('.ss-bar button')].find((x) => (x.textContent || '').includes('搜索'));
      if (b) b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 466 行 */
export function frag32() {
  return (document.querySelectorAll('.mask .pcard').length >= 10);
}

/** 原片段在 `probe-288-290-ux.mjs` 第 467 行 */
export function frag33() {
  return ((() => { const i = document.querySelector('.ss-bar .kw'); i.focus(); i.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 469 行 */
export function frag34() {
  return ((() => { const c = document.querySelector('.hist-clear'); if (c) c.click(); return 'ok'; })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 471 行 */
export function frag35() {
  return (({ chips: document.querySelectorAll('.hist-chip').length, ls: localStorage.getItem('yuedu.srcSearchHistory') }));
}

/** 原片段在 `probe-288-290-ux.mjs` 第 476 行 */
export function frag36() {
  return (document.querySelectorAll('.mask .pcard').length);
}

/** 原片段在 `probe-288-290-ux.mjs` 第 477 行 */
export function frag37() {
  return ((() => {
      const b = document.querySelector('.mask .dlg-body');
      b.scrollTop = b.scrollHeight;
      b.dispatchEvent(new Event('scroll', { passive: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 483 行 */
export function frag38(a0) {
  return ((() => {
      const n = document.querySelectorAll('.mask .pcard').length;
      return n > a0 ? n : null;
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 490 行 */
export function frag39() {
  return ((() => {
      const b = document.querySelector('.mask .dlg-body');
      b.scrollTop = b.scrollHeight;
      b.dispatchEvent(new Event('scroll', { passive: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-288-290-ux.mjs` 第 496 行 */
export function frag40() {
  return ((() => {
      const txt = [...document.querySelectorAll('.mask .dlg-body .hint')].map((h) => h.textContent.trim()).join('|');
        return /已到底/.test(txt) ? txt : null;
    })());
}
