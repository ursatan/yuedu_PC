/**
 * `probe-264-text-length.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-264-text-length.mjs` 第 80 行 */
export function frag(a0, a1) {
  return ((() => {
    const btns = [...document.querySelectorAll('[data-read-style-panel] .rsp-btn')]
      .filter((b) => (b.textContent || '').trim() === a0);
    const b = btns[a1];
    if (!b) return { err: 'no-btn', n: btns.length };
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, n: btns.length, disabled: b.disabled, on: (b.className || '').includes('on') };
  })());
}

/** 原片段在 `probe-264-text-length.mjs` 第 96 行 */
export function frag2(a0) {
  return ((() => {
  const bar = document.querySelector('[data-tip-zone="' + a0 + '"]');
  if (!bar) return { has: false };
  const t = (sel) => { const e = bar.querySelector(sel); return e ? (e.textContent || '') : null; };
  return { has: true, l: t('.rd-tip-l'), m: t('.rd-tip-m'), r: t('.rd-tip-r') };
})());
}

/** 原片段在 `probe-264-text-length.mjs` 第 104 行 */
export function frag3(a0, a1) {
  return ((() => {
  const row = [...document.querySelectorAll('[data-read-style-panel] .rsp-row')].find((r) => {
    const l = r.querySelector('.rsp-label');
    return l && (l.textContent || '').trim() === a0;
  });
  if (!row) return 'no-row';
  const el = row.querySelector('input');
  if (!el) return 'no-input';
  el.scrollIntoView({ block: 'center' });
  el.value = a1;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})());
}

/** 原片段在 `probe-264-text-length.mjs` 第 224 行 */
export function frag4() {
  return ((async () => {
      const moreBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('更多'));
      if (!moreBtn) return 'no-more-btn';
      moreBtn.click();
      await new Promise(x => setTimeout(x, 500));
      const item = document.querySelector('[data-more="style"]');
      if (!item) return 'no-style-item';
      item.click();
      await new Promise(x => setTimeout(x, 700));
      if (!document.querySelector('[data-read-style-panel]')) return 'no-panel';
      const tab = document.querySelector('[data-tab="info"]');
      if (!tab) return 'no-info-tab';
      tab.click();
      await new Promise(x => setTimeout(x, 600));
      return 'ok';
    })());
}

/** 原片段在 `probe-264-text-length.mjs` 第 245 行 */
export function frag5() {
  return ((() => {
      const panel = document.querySelector('[data-read-style-panel]');
      const btnsAll = [...panel.querySelectorAll('.rsp-btn')];
      const mine = btnsAll.filter((b) => (b.textContent || '').trim() === '正文字数');
      // 每组下拉（.rsp-btns）里它的位置 —— 必须是最后一个
      const groups = [...panel.querySelectorAll('.rsp-btns')].filter((g) =>
        [...g.querySelectorAll('.rsp-btn')].some((b) => (b.textContent || '').trim() === '正文字数'));
      const isLast = groups.map((g) => {
        const bs = [...g.querySelectorAll('.rsp-btn')];
        return (bs[bs.length - 1].textContent || '').trim() === '正文字数';
      });
      const ph = panel.querySelector('.rsp-ph');
      return {
        count: mine.length,
        groupCount: groups.length,
        allLast: isLast.length > 0 && isLast.every(Boolean),
        phText: ph ? (ph.innerText || '') : '(没有 .rsp-ph)',
      };
    })());
}

/** 原片段在 `probe-264-text-length.mjs` 第 280 行 */
export function frag6() {
  return ((() => {
      const ps = [...document.querySelectorAll('.rd-content p[data-p]')];
      const store = (window.__pinia._s.get('reader').displayParagraphs || []);
      const norm = (s) => (s || '').replace(/\s+/gu, '').length;
      return {
        domParas: ps.length,
        storeParas: store.length,
        domLen: ps.reduce((n, p) => n + norm(p.textContent), 0),
        storeLen: store.reduce((n, p) => n + norm(p), 0),
      };
    })());
}
