/**
 * `probe-266-rule-import.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-266-rule-import.mjs` 第 70 行 */
export function frag(a0) {
  return ((() => {
  const ta = document.querySelector('.mask textarea.ta');
  if (!ta) return 'no-ta';
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, a0);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return 'ok';
})());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 79 行 */
export function frag2(a0) {
  return ((() => {
  const b = [...document.querySelectorAll('.mask button')].find((x) => (x.textContent || '').trim() === a0);
  if (!b) return 'no-btn';
  b.click();
  return 'ok';
})());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 86 行 */
export function frag3() {
  return ((() => {
  const stats = [...document.querySelectorAll('.mask .stat')].map((s) => ({
    label: (s.textContent || '').replace(/[0-9]/g, '').trim(),
    n: Number((s.querySelector('b') || {}).textContent || -1),
  }));
  const rows = [...document.querySelectorAll('.mask .tbl tbody tr')].map((tr) =>
    [...tr.querySelectorAll('td')].map((td) => (td.textContent || '').trim()).join(' | '));
  const errs = document.querySelectorAll('.mask .errs li').length;
  const foot = (document.querySelector('.mask .dlg-foot .primary') || {}).textContent || '';
  const errLine = (document.querySelector('.mask .err') || {}).textContent || '';
  const errsText = [...document.querySelectorAll('.mask .errs li')].map((li) => (li.textContent || '').trim());
  return { stats, rows, errs, foot, errLine, errsText };
})());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 188 行 */
export function frag4() {
  return (document.querySelectorAll('.settings-nav-item').length > 0);
}

/** 原片段在 `probe-266-rule-import.mjs` 第 189 行 */
export function frag5() {
  return ((async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '净化');
      if (!b) return 'no-nav:' + [...document.querySelectorAll('.settings-nav-item')].map((x) => x.textContent.trim()).slice(0, 10).join('/');
      b.click();
      await new Promise((x) => setTimeout(x, 800));
      return !!document.querySelector('[data-rr-new]') ? 'ok' : 'no-panel';
    })());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 210 行 */
export function frag6() {
  return ((async () => {
      await window.__pinia._s.get('replaceRules').hydrate();
      const rs = window.__pinia._s.get('replaceRules').sorted;
      return { n: rs.length, hasDup: rs.some((r) => r.pattern === 'DUPPATTERN') };
    })());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 222 行 */
export function frag7() {
  return ((() => {
      const b = document.querySelector('[data-rr-import]');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 228 行 */
export function frag8() {
  return (!!document.querySelector('.mask .dlg-head'));
}

/** 原片段在 `probe-266-rule-import.mjs` 第 269 行 */
export function frag9() {
  return (document.querySelector('[data-rr-import]').click());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 270 行 */
export function frag10() {
  return (!!document.querySelector('.mask textarea.ta'));
}

/** 原片段在 `probe-266-rule-import.mjs` 第 295 行 */
export function frag11() {
  return (document.querySelector('[data-rr-import]').click());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 296 行 */
export function frag12() {
  return (!!document.querySelector('.mask textarea.ta'));
}

/** 原片段在 `probe-266-rule-import.mjs` 第 307 行 */
export function frag13() {
  return (document.querySelector('[data-rr-import]').click());
}

/** 原片段在 `probe-266-rule-import.mjs` 第 308 行 */
export function frag14() {
  return (!!document.querySelector('.mask textarea.ta'));
}

/** 原片段在 `probe-266-rule-import.mjs` 第 316 行 */
export function frag15() {
  return ((() => {
      const b = document.querySelector('.mask .dlg-foot .primary');
      return b ? b.disabled : null;
    })());
}
