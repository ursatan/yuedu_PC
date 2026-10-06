/**
 * `probe-256-highlight.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-256-highlight.mjs` 第 85 行 */
export function frag(a0) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 98 行 */
export function frag2(a0) {
  return ((() => {
  const el = document.querySelectorAll('.rd-content .rd-hl')[a0];
  if (!el) return { has: false };
  const cs = getComputedStyle(el);
  return {
    has: true,
    text: (el.textContent || '').slice(0, 24),
    cls: el.className,
    bg: cs.backgroundColor,
    color: cs.color,
    radiusTL: cs.borderTopLeftRadius,
    radiusBL: cs.borderBottomLeftRadius,
    decoLine: cs.textDecorationLine,
    decoStyle: cs.textDecorationStyle,
    decoThickness: cs.textDecorationThickness,
    ulOffset: cs.textUnderlineOffset,
    weight: cs.fontWeight,
    fontStyle: cs.fontStyle,
    inline: (el.getAttribute('style') || '').slice(0, 200),
  };
})());
}

/** 原片段在 `probe-256-highlight.mjs` 第 157 行 */
export function frag3(a0, a1, a2, a3) {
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

/** 原片段在 `probe-256-highlight.mjs` 第 189 行 */
export function frag4(a0, a1) {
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

/** 原片段在 `probe-256-highlight.mjs` 第 304 行 */
export function frag5() {
  return ((window.__pinia._s.get('reader').currentChapterHighlights[0] || {}).style ?? null);
}

/** 原片段在 `probe-256-highlight.mjs` 第 307 行 */
export function frag6() {
  return ((window.__pinia._s.get('reader').currentChapterHighlights[0] || {}).time ?? 0);
}

/** 原片段在 `probe-256-highlight.mjs` 第 317 行 */
export function frag7(a0) {
  return ((() => {
      const el = document.querySelectorAll('.rd-content .rd-hl')[a0];
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 333 行 */
export function frag8() {
  return (!!document.querySelector('[data-hl-menu]'));
}

/** 原片段在 `probe-256-highlight.mjs` 第 335 行 */
export function frag9() {
  return ((() => {
      const m = document.querySelector('[data-hl-menu]');
      if (!m) return { has: false };
      return { has: true, items: [...m.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) };
    })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 348 行 */
export function frag10() {
  return ((() => {
      const dlg = document.querySelector('[data-hr-dlg]');
      if (!dlg) return { open: false };
      return {
        open: true,
        pattern: document.querySelector('[data-hr-dlg-pattern]')?.value ?? null,
      };
    })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 362 行 */
export function frag11() {
  return (!!document.querySelector('[data-hr-dlg]'));
}

/** 原片段在 `probe-256-highlight.mjs` 第 368 行 */
export function frag12() {
  return (!!document.querySelector('[data-hls-dlg]'));
}

/** 原片段在 `probe-256-highlight.mjs` 第 417 行 */
export function frag13() {
  return ((() => { const el = document.querySelector('[data-hls-ul-width]'); el.value = '3';
      el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 422 行 */
export function frag14() {
  return ((() => { const el = document.querySelector('[data-hls-ul-distance]'); el.value = '9';
      el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 440 行 */
export function frag15() {
  return (!!document.querySelector('[data-hls-dlg]'));
}

/** 原片段在 `probe-256-highlight.mjs` 第 448 行 */
export function frag16() {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      const list = r.currentChapterHighlights.slice().sort((a, b) => b.time - a.time);
      return list.length ? list[0].style : null;
    })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 460 行 */
export function frag17() {
  return (!!document.querySelector('[data-hl-note]'));
}

/** 原片段在 `probe-256-highlight.mjs` 第 463 行 */
export function frag18() {
  return ((() => { const el = document.querySelector('[data-hl-note-input]');
      el.value = '探针备注'; el.dispatchEvent(new Event('input', { bubbles: true })); return el.value; })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 472 行 */
export function frag19() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const el = document.querySelector('.rd-side-tabs .rd-side-tab');
      return { hasTabs: !!el, hl: r.currentHighlights.filter((x) => x.note).length };
    })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 488 行 */
export function frag20() {
  return ((async () => {
        try { return await navigator.clipboard.readText(); } catch (e) { return 'ERR:' + String((e && e.message) || e); }
      })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 494 行 */
export function frag21() {
  return (!!document.querySelector('[data-hl-menu]'));
}

/** 原片段在 `probe-256-highlight.mjs` 第 499 行 */
export function frag22() {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      const h = r.currentChapterHighlights.slice().sort((a, b) => a.time - b.time)[0];
      r.setHighlightStyle(h.time, JSON.stringify({ fill: 'rgba(255,241,118,.5)', underline: 'dashed' }));
      return true;
    })());
}

/** 原片段在 `probe-256-highlight.mjs` 第 513 行 */
export function frag23() {
  return (document.querySelectorAll('.rd-content .rd-hl').length);
}

/** 原片段在 `probe-256-highlight.mjs` 第 518 行 */
export function frag24() {
  return (document.querySelectorAll('.rd-content .rd-hl').length);
}
