/**
 * `probe-267-import-preview.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-267-import-preview.mjs` 第 154 行 */
export function frag() {
  return (!!document.querySelector('.mask textarea, textarea'));
}

/** 原片段在 `probe-267-import-preview.mjs` 第 166 行 */
export function frag2() {
  return ((() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('导入'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 174 行 */
export function frag3(a0) {
  return ((() => {
      const ta = document.querySelector('.mask textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, a0);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 182 行 */
export function frag4() {
  return ((() => {
      const nums = [...document.querySelectorAll('.pv-n')].map((s) => ({
        label: (s.textContent || '').replace(/[0-9]/g, '').trim(),
        n: Number((s.querySelector('b') || {}).textContent || -1),
      }));
      const foot = [...document.querySelectorAll('.dlg-btns .primary')].map((b) => (b.textContent || '').trim()).join('');
      const by = {}; for (const x of nums) by[x.label] = x.n;
      return { by, foot };
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 195 行 */
export function frag5(a0) {
  return ((() => {
      const b = [...document.querySelectorAll('.mask .dlg-btns button, .mask button')].find((x) => (x.textContent || '').trim() === a0);
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 215 行 */
export function frag6() {
  return ((() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('导入'));
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 221 行 */
export function frag7(a0) {
  return ((() => {
      const ta = document.querySelector('.mask textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, a0);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 231 行 */
export function frag8() {
  return ([...document.querySelectorAll('.dlg-btns .primary')].map((b) => (b.textContent || '').trim()).join(''));
}

/** 原片段在 `probe-267-import-preview.mjs` 第 234 行 */
export function frag9() {
  return ((() => { const b = document.querySelector('.dlg-btns .primary'); return b ? b.disabled : null; })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 257 行 */
export function frag10() {
  return ((async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '外观');
      if (!b) return 'no-nav';
      b.click();
      await new Promise((x) => setTimeout(x, 800));
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 267 行 */
export function frag11() {
  return ((() => {
      const b = document.querySelector('[data-theme-import]');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 284 行 */
export function frag12() {
  return ((() => {
      const el = [...document.querySelectorAll('h3')].find((x) => (x.textContent || '').includes('导入主题'));
      if (!el) return null;
      const txt = el.closest('div')?.textContent || '';
      const num = (label) => {
        const m = txt.match(new RegExp(label + '\\s*(\\d+)'));
        return m ? Number(m[1]) : -1;
      };
      return { total: num('共解析'), fresh: num('新增'), dup: num('重复'), err: num('错误') };
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 299 行 */
export function frag13() {
  return ((() => {
      const b = [...document.querySelectorAll('.mask button.chip')].find((x) => (x.textContent || '').includes('重复 → 覆盖'));
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 307 行 */
export function frag14() {
  return ((() => {
      const on = [...document.querySelectorAll('.mask button.chip')].map((b) => ({ t: (b.textContent || '').trim(), on: b.className.includes('on') }));
      return on;
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 314 行 */
export function frag15() {
  return ((() => {
      const b = document.querySelector('[data-theme-import-commit]');
      if (!b) return 'no-btn';
      window.__probeImportCount = (b.textContent || '').trim();
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 331 行 */
export function frag16() {
  return (document.querySelector('[data-theme-import]').click());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 333 行 */
export function frag17(a0) {
  return ((() => {
      const ta = document.querySelector('.mask textarea');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, a0);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 341 行 */
export function frag18() {
  return ((() => {
      const el = [...document.querySelectorAll('h3')].find((x) => (x.textContent || '').includes('导入主题'));
      const txt = el ? (el.closest('div')?.textContent || '') : '';
      const m = txt.match(/共解析\s*(\d+)/);
      return m ? Number(m[1]) : -1;
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 348 行 */
export function frag19() {
  return ((() => {
      const b = document.querySelector('[data-theme-import-commit]');
      if (!b || b.disabled) return 'disabled';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 372 行 */
export function frag20() {
  return ((async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '净化');
      if (!b) return 'no-nav';
      b.click();
      await new Promise((x) => setTimeout(x, 800));
      return !!document.querySelector('[data-rr-new]') ? 'ok' : 'no-panel';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 381 行 */
export function frag21() {
  return ((() => {
      const rows = [...document.querySelectorAll('.rr-row')].filter((r) => /探针R1|探针R2/.test(r.textContent || ''));
      if (rows.length < 2) return 'rows=' + rows.length;
      for (const r of rows) r.querySelector('.rr-check').click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 388 行 */
export function frag22() {
  return (document.querySelector('[data-rr-batch-del]') ? 'ok' : 'no-btn');
}

/** 原片段在 `probe-267-import-preview.mjs` 第 391 行 */
export function frag23() {
  return ((() => { document.querySelector('[data-rr-batch-del]').click(); return 'ok'; })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 404 行 */
export function frag24() {
  return ((async () => {
      const b = [...document.querySelectorAll('.settings-nav-item')].find((x) => (x.textContent || '').trim() === '外观');
      if (b) { b.click(); await new Promise((x) => setTimeout(x, 800)); }
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 412 行 */
export function frag25() {
  return ((() => {
      const b = document.querySelector('[data-theme-dd] > button');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 419 行 */
export function frag26() {
  return ((() => {
      const items = [...document.querySelectorAll('.theme-dd-item')];
      const target = items.find((x) => x.textContent.includes('裸单主题Z'));
      const locked = items.filter((x) => !!x.querySelector('.theme-dd-lock')).length;
      if (!target) return { err: 'no-item:' + items.length };
      const del = target.querySelector('.theme-dd-del');
      if (!del) return { err: 'no-del' };
      del.click();
      return { ok: true, total: items.length, locked };
    })());
}

/** 原片段在 `probe-267-import-preview.mjs` 第 431 行 */
export function frag27() {
  return ((() => {
      const b = document.querySelector('[data-theme-dd] > button');
      if (!b) return { err: 'no-btn' };
      b.click();
      return new Promise((res) => setTimeout(() => {
        const items = [...document.querySelectorAll('.theme-dd-item')].map((x) => ({
          name: (x.querySelector('.theme-dd-name') || {}).textContent || '',
          del: !!x.querySelector('.theme-dd-del'),
          lock: !!x.querySelector('.theme-dd-lock'),
        }));
        res({ items, active: window.__pinia._s.get('reader').activeUiThemeName });
      }, 300));
    })());
}
