/**
 * `probe-268-new-source.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-268-new-source.mjs` 第 94 行 */
export function frag() {
  return ((() => {
  const b = [...document.querySelectorAll('.we-actions button')].find((x) => (x.textContent || '').includes('创建源'));
  if (!b || b.disabled) return 'no-btn';
  b.click();
  return 'ok';
})());
}

/** 原片段在 `probe-268-new-source.mjs` 第 103 行 */
export function frag2() {
  return ((() => {
    const c = document.querySelector('.ws-mid .cm-content');
    if (!c) return 'no-cm';
    c.focus();
    document.execCommand('selectAll');
    return 'ok';
  })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 178 行 */
export function frag3() {
  return ((() => {
      const first = document.querySelector('.ws-list .ws-item');
      if (!first || !first.textContent.includes('新建源')) return null;
      const card = document.querySelector('.ws-left .card');
      return {
        firstName: first.textContent.trim(),
        hint: card?.textContent?.includes('未保存的新源') ?? false,
        editor: !!document.querySelector('.ws-mid .cm-editor'),
      };
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 198 行 */
export function frag4() {
  return ((() => {
      const b = [...document.querySelectorAll('.we-actions button')].find((x) => (x.textContent || '').includes('创建源'));
      return b && !b.disabled ? true : null;
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 213 行 */
export function frag5() {
  return ((() => {
      const b = [...document.querySelectorAll('.we-actions button')].find((x) => (x.textContent || '').includes('创建源'));
      return b && !b.disabled ? true : null;
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 228 行 */
export function frag6() {
  return ((document.querySelector('.we-msg') || {}).textContent || '');
}

/** 原片段在 `probe-268-new-source.mjs` 第 234 行 */
export function frag7() {
  return ((() => {
      // ★ 精确匹配占位名：真源名「探针新建源」也含「新建源」三个字，宽匹配会永远红
      const draftRow = [...document.querySelectorAll('.ws-list .ws-item')].some((x) => (x.textContent || '').includes('·legado 新建源'));
      const hint = (document.querySelector('.ws-left .card')?.textContent || '').includes('未保存的新源');
      return !draftRow && !hint ? { ok: true } : null;
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 245 行 */
export function frag8() {
  return ((() => {
      const first = document.querySelector('.ws-list .ws-item');
      if (!first || !first.textContent.includes('新建源')) return null;
      return first.textContent.trim();
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 263 行 */
export function frag9() {
  return ((() => {
      const wsNew = !!document.querySelector('.ws-newbar button');
      const navBtn = [...document.querySelectorAll('.header-actions button')].length > 0;
      return wsNew && navBtn ? { wsNew, navBtn } : null;
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 271 行 */
export function frag10() {
  return ((() => {
      const btns = [...document.querySelectorAll('.header-actions button')];
      if (!btns.length) return 'no-btn';
      btns[0].click();
      return 'ok';
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 278 行 */
export function frag11() {
  return ((() => {
      const items = [...document.querySelectorAll('.el-dropdown-menu__item')].map((x) => (x.textContent || '').trim());
      return items.length >= 2 ? items : null;
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 286 行 */
export function frag12() {
  return ((() => {
      const it = [...document.querySelectorAll('.el-dropdown-menu__item')].find((x) => (x.textContent || '').includes('legado'));
      if (it) it.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-268-new-source.mjs` 第 291 行 */
export function frag13() {
  return (location.hash.includes('workshop') && location.hash.includes('new=legado') ? location.hash : null);
}

/** 原片段在 `probe-268-new-source.mjs` 第 294 行 */
export function frag14() {
  return ((() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('新建源'));
      const imp = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('导入源'));
      if (!b || !imp) return null;
      const all = [...document.querySelectorAll('button')];
      return all.indexOf(imp) < all.indexOf(b) ? 'ok' : 'order';
    })());
}
