/**
 * `probe-258-highlight-advanced.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 89 行 */
export function frag(a0) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  })());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 108 行 */
export function frag2(a0) {
  return ((() => {
  const el = document.querySelectorAll('.rd-content .rd-hl')[a0];
  if (!el) return { has: false };
  const cs = getComputedStyle(el);
  return {
    has: true,
    text: (el.textContent || '').slice(0, 24),
    cls: el.className,
    bgColor: cs.backgroundColor,
    bgImage: cs.backgroundImage,
    bgSize: cs.backgroundSize,
    decoLine: cs.textDecorationLine,
    decoColor: cs.textDecorationColor,
    decoStyle: cs.textDecorationStyle,
    borderTop: cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor,
    boxDeco: cs.boxDecorationBreak || cs.webkitBoxDecorationBreak || '',
    emphasisStyle: cs.textEmphasisStyle,
    emphasisColor: cs.textEmphasisColor,
    emphasisPos: cs.textEmphasisPosition,
    textShadow: cs.textShadow,
    fontFamily: cs.fontFamily,
    inline: (el.getAttribute('style') || '').slice(0, 400),
  };
})());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 170 行 */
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

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 202 行 */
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

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 218 行 */
export function frag5(a0, a1) {
  return ((() => {
  const el = document.querySelector(a0);
  if (!el) return 'no-el';
  el.value = a1;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 227 行 */
export function frag6(a0, a1) {
  return ((() => {
  const el = document.querySelector(a0);
  if (!el) return 'no-el';
  el.value = a1;
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'ok';
})());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 324 行 */
export function frag7() {
  return ((window.__pinia._s.get('reader').currentChapterHighlights[0] || {}).time ?? 0);
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 330 行 */
export function frag8(a0) {
  return ((() => {
        const el = document.querySelectorAll('.rd-content .rd-hl')[a0];
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 351 行 */
export function frag9() {
  return ((() => {
      const shapes = [...document.querySelectorAll('[data-hls-shape]')].map((b) => (b.textContent || '').trim());
      const presets = document.querySelectorAll('[data-hls-preset]').length;
      const decos = ['strike', 'box', 'emphasis'].map((k) => !!document.querySelector('[data-hls-deco="' + k + '"]'));
      return { shapes, presets, decos, hasShadow: !!document.querySelector('[data-hls-shadow]'), hasFont: !!document.querySelector('[data-hls-font]') };
    })());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 472 行 */
export function frag10() {
  return ((() => {
      const cb = document.querySelector('[data-hls-deco="emphasis"]');
      return { disabled: !!cb && cb.disabled, hint: !!document.querySelector('[data-hls-emphasis-blocked]') };
    })());
}

/** 原片段在 `probe-258-highlight-advanced.mjs` 第 484 行 */
export function frag11() {
  return ((() => {
      const cb = document.querySelector('[data-hls-deco="emphasis"]');
      return { disabled: !!cb && cb.disabled };
    })());
}
