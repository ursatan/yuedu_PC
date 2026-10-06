/**
 * `probe-269-restore-removed.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-269-restore-removed.mjs` 第 170 行 */
export function frag() {
  return ((() => {
      const b = document.querySelector('[data-restore-open]');
      if (!b) return null;
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-269-restore-removed.mjs` 第 178 行 */
export function frag2() {
  return ((() => {
        const box = [...document.querySelectorAll('.dlg-head b')].find((x) => (x.textContent || '').includes('恢复已删除'));
        if (!box) return null;
        const rows = document.querySelectorAll('.restore-check').length;
        const checked = document.querySelectorAll('.restore-check:checked').length;
        const commit = (document.querySelector('[data-restore-commit]') || {}).textContent || '';
        return { rows, checked, commit: commit.trim() };
      })());
}

/** 原片段在 `probe-269-restore-removed.mjs` 第 194 行 */
export function frag3() {
  return ((() => {
      const boxes = [...document.querySelectorAll('.restore-check')];
      const b = boxes.find((x) => x.value.includes('probe-restore-b'));
      if (!b) return 'no-box';
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-269-restore-removed.mjs` 第 203 行 */
export function frag4() {
  return ((() => {
      const commit = (document.querySelector('[data-restore-commit]') || {}).textContent || '';
      return commit.trim();
    })());
}

/** 原片段在 `probe-269-restore-removed.mjs` 第 208 行 */
export function frag5() {
  return ((() => { document.querySelector('[data-restore-commit]').click(); return 'ok'; })());
}

/** 原片段在 `probe-269-restore-removed.mjs` 第 221 行 */
export function frag6() {
  return ((() => {
      const b = document.querySelector('[data-restore-open]');
      if (!b) return null;
      b.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-269-restore-removed.mjs` 第 229 行 */
export function frag7() {
  return ((() => {
      const b = [...document.querySelectorAll('.mask button')].find((x) => (x.textContent || '').trim() === '清空已删除');
      if (!b) return 'no-btn';
      b.click();
      return 'ok';
    })());
}
