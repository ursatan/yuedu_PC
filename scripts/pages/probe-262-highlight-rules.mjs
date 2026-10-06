/**
 * `probe-262-highlight-rules.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-262-highlight-rules.mjs` 第 80 行 */
export function frag(a0) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  })());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 144 行 */
export function frag2(a0, a1, a2, a3) {
  return ((() => {
  const p = document.querySelector('.rd-content p[data-p="a0"]');
  if (!p) return 'no-para';
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let total = 0;
  while (walker.nextNode()) {
    const n = walker.currentNode;
    nodes.push({ n, s: total, len: (n.nodeValue || '').length });
    total += (n.nodeValue || '').length;
  }
  if (!nodes.length) return 'no-text';
  if (a1 > total) return 'too-long(' + total + ')';
  const at = (off) => {
    for (const it of nodes) if (off <= it.s + it.len) return [it.n, off - it.s];
    const last = nodes[nodes.length - 1];
    return [last.n, last.len];
  };
  const [sn, so] = at(a2);
  const [en, eo] = at(a3);
  const sel = window.getSelection();
  sel.removeAllRanges();
  const range = document.createRange();
  range.setStart(sn, so);
  range.setEnd(en, eo);
  sel.addRange(range);
  document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  return 'ok:' + sel.toString().slice(0, 12);
})());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 176 行 */
export function frag3(a0, a1) {
  return ((() => {
    const find = (lb) => [...document.querySelectorAll('.rd-selmenu button')]
      .find((x) => (x.textContent || '').trim() === lb);
    let b = find(a0);
    if (!b) {
      const more = document.querySelector('[data-sel-more]');
      if (more) { more.click(); b = find(a1); }
    }
    if (!b) return 'no-btn';
    if (b.disabled) return 'disabled';
    b.click();
    return 'ok';
  })());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 193 行 */
export function frag4(a0, a1) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return 'no-el';
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, a1);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 205 行 */
export function frag5(a0) {
  return ([...document.querySelectorAll('.rd-content .rd-hl')].filter((e) => (e.textContent || '').includes(a0)).length);
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 208 行 */
export function frag6(a0) {
  return ((() => {
  const el = [...document.querySelectorAll('.rd-content .rd-hl')].find((e) => (e.textContent || '').includes(a0));
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 216 行 */
export function frag7() {
  return ((() => {
  const el = document.querySelector('.rd-chapter');
  return el ? el.className : null;
})());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 343 行 */
export function frag8() {
  return ([...document.querySelectorAll('.rd-content p[data-p]')].map((p) => (p.textContent || '')));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 359 行 */
export function frag9() {
  return (window.__pinia._s.get('reader').detail.title ?? '');
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 365 行 */
export function frag10() {
  return (!!document.querySelector('[data-hr-mgr]'));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 371 行 */
export function frag11() {
  return (!!document.querySelector('[data-hr-dlg]'));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 378 行 */
export function frag12() {
  return ((() => {
      const el = document.querySelector('[data-hr-dlg-preview]');
      return el ? { has: true, text: (el.textContent || '').slice(0, 40), marks: el.querySelectorAll('mark.hr-hit').length } : { has: false };
    })());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 386 行 */
export function frag13() {
  return (!document.querySelector('[data-hr-dlg]'));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 387 行 */
export function frag14() {
  return (!!document.querySelector('[data-hr-mgr] [data-hr-row]'));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 398 行 */
export function frag15(a0) {
  return ((() => {
      const el = [...document.querySelectorAll('.rd-content .rd-hl')].find((e) => (e.textContent || '').includes(a0));
      if (!el) return null;
      return { bg: getComputedStyle(el).backgroundColor, cls: el.className };
    })());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 405 行 */
export function frag16() {
  return (window.__pinia._s.get('reader').currentChapterHighlights.length);
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 431 行 */
export function frag17() {
  return (!!document.querySelector('[data-hl-menu]'));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 452 行 */
export function frag18() {
  return ((() => {
      const el = document.querySelector('[data-hr-imp-stats]');
      return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null;
    })());
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 469 行 */
export function frag19() {
  return (window.__pinia._s.get('reader').displayTitle ?? '');
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 501 行 */
export function frag20() {
  return (!!document.querySelector('[data-hl-menu]'));
}

/** 原片段在 `probe-262-highlight-rules.mjs` 第 505 行 */
export function frag21() {
  return ((() => {
        const dlg = document.querySelector('[data-hr-dlg]');
        if (!dlg) return { open: false };
        return {
          open: true,
          pattern: document.querySelector('[data-hr-dlg-pattern]')?.value ?? null,
          scope: document.querySelector('[data-hr-dlg-scope]')?.value ?? null,
          title: dlg.querySelector('.hr-dlg-head strong')?.textContent ?? '',
        };
      })());
}
