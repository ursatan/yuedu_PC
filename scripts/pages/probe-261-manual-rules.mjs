/**
 * `probe-261-manual-rules.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-261-manual-rules.mjs` 第 84 行 */
export function frag() {
  return ((() => {
  const ps = [...document.querySelectorAll('.rd-content p[data-p]')];
  return ps.map((p) => p.textContent || '').join('\n');
})());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 192 行 */
export function frag2() {
  return ((async () => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('更多'));
      if (!b) return 'no-more';
      b.click();
      await new Promise((x) => setTimeout(x, 500));
      const it = [...document.querySelectorAll('.rd-more-item')].find((x) => (x.textContent || '').includes('手动规则集'));
      if (!it) return 'no-item:' + [...document.querySelectorAll('.rd-more-item')].map((x) => (x.textContent || '').trim().slice(0, 8)).join('/');
      it.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 204 行 */
export function frag3() {
  return ((() => {
      const b = [...document.querySelectorAll('.dlg-head b')].find((x) => (x.textContent || '').includes('手动规则集'));
      if (!b) return null;
      return { rows: document.querySelectorAll('.mr-check').length };
    })());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 212 行 */
export function frag4() {
  return ((() => {
      const sw = document.querySelector('.mr-switch input');
      if (sw && !sw.checked) { sw.click(); }
      return 'ok';
    })());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 218 行 */
export function frag5() {
  return ((() => {
      const rows = [...document.querySelectorAll('.mr-row')];
      let n = 0;
      for (const row of rows) {
        const t = row.textContent || '';
        if (t.includes('A-演示') || t.includes('B-停用-正文')) {
          const c = row.querySelector('.mr-check');
          if (c && !c.checked) { c.click(); n += 1; }
        }
      }
      return n;
    })());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 231 行 */
export function frag6() {
  return ((() => { document.querySelector('[data-manual-save]').click(); return 'ok'; })());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 274 行 */
export function frag7() {
  return ((async () => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('更多'));
      if (b) { b.click(); await new Promise((x) => setTimeout(x, 500)); }
      const it = [...document.querySelectorAll('.rd-more-item')].find((x) => (x.textContent || '').includes('手动规则集'));
      if (it) it.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-261-manual-rules.mjs` 第 282 行 */
export function frag8() {
  return ((() => {
      const sw = document.querySelector('.mr-switch input');
      if (sw && sw.checked) sw.click();
      return 'ok';
    })());
}
