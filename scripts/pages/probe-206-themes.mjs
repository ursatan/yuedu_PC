/**
 * `probe-206-themes.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-206-themes.mjs` 第 183 行 */
export function frag() {
  return ((async () => {
      const it = [...document.querySelectorAll('.settings-nav-item')].find(e => /外观/.test(e.textContent || ''));
      if (it) it.click();
      await new Promise(r => setTimeout(r, 600));
      return true;
    })());
}

/** 原片段在 `probe-206-themes.mjs` 第 190 行 */
export function frag2() {
  return ((() => {
        const t = document.body.innerText;
        return t.includes('导出主题');
      })());
}

/** 原片段在 `probe-206-themes.mjs` 第 202 行 */
export function frag3() {
  return ((() => {
      const rows = [...document.querySelectorAll('.setting-row')];
      return JSON.stringify({
        count: rows.length,
        section: [...document.querySelectorAll('.settings-nav-item.on')].map(e => e.innerText),
        heads: rows.map(r => (r.innerText || '').slice(0, 26)),
      });
    })());
}

/** 原片段在 `probe-206-themes.mjs` 第 211 行 */
export function frag4() {
  return ((() => {
      const rows = [...document.querySelectorAll('.setting-row')];
      const row = rows.find(r => (r.innerText || '').includes('导出主题'));
      if (!row) return { ok: false, rowTexts: rows.map(r => (r.innerText || '').slice(0, 26)) };
      const btns = [...row.querySelectorAll('button, label.btn')].map(b => (b.innerText || '').trim());
      const fileInput = row.querySelector('input[type=file]');
      return {
        ok: true,
        btns,
        hasFileInput: !!fileInput,
        accept: fileInput ? fileInput.getAttribute('accept') : null,
      };
    })());
}

/** 原片段在 `probe-206-themes.mjs` 第 232 行 */
export function frag5() {
  return (window.__pinia._s.get('reader').prefs.uiThemes.length);
}

/** 原片段在 `probe-206-themes.mjs` 第 233 行 */
export function frag6() {
  return ((async () => {
      const row = [...document.querySelectorAll('.setting-row')].find(r => (r.innerText || '').includes('导出主题'));
      if (!row) return 'no-row';
      const b = [...row.querySelectorAll('button')].find(x => /导出全部/.test(x.innerText || ''));
      b.click();
      await new Promise(r => setTimeout(r, 1200));
      return true;
    })());
}

/** 原片段在 `probe-206-themes.mjs` 第 268 行 */
export function frag7() {
  return (window.__pinia._s.get('reader').prefs.uiThemes.some(t => /导入的/.test(t.themeName)));
}

/** 原片段在 `probe-206-themes.mjs` 第 272 行 */
export function frag8() {
  return ((() => {
      const ts = window.__pinia._s.get('reader').prefs.uiThemes.map(t => t.themeName);
      return { names: ts, msg: (document.querySelector('.setting-row') && '') };
    })());
}

/** 原片段在 `probe-206-themes.mjs` 第 293 行 */
export function frag9() {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      const before = r.prefs.uiThemes.length;
      // ① 备份文件（顶层 { books, prefs }，实测 getSnapshot() 就是这个形状）
      const backup = JSON.stringify({ books: [], prefs: {} });
      const r1 = r.importUiThemes(backup);
      // ② 完全不相关的 JSON
      const r2 = r.importUiThemes(JSON.stringify({ hello: 'world' }));
      // ③ 坏 JSON
      const r3 = r.importUiThemes('{ 这不是 json');
      // ④ 主题包但每条都坏
      const r4 = r.importUiThemes(JSON.stringify({
        kind: 'yuedu-themes', v: 1,
        themes: [{ themeName: 'x', primaryColor: 'zzz', accentColor: 'yyy', backgroundColor: 'www', bottomBackground: 'vvv' }],
      }));
      return {
        before,
        after: r.prefs.uiThemes.length,
        e1: r1.error || '', e2: r2.error || '', e3: r3.error || '', e4: r4.error || '',
        r1ok: r1.ok, r2ok: r2.ok, r3ok: r3.ok, r4ok: r4.ok,
      };
    })());
}

/** 原片段在 `probe-206-themes.mjs` 第 327 行 */
export function frag10() {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      const b = r.prefs.uiThemes.length;
      const ok = r.importUiThemes(JSON.stringify({
        kind: 'yuedu-themes', v: 1,
        themes: [{ themeName: '防空转验证用', isNightTheme: false,
          primaryColor: '#111111', accentColor: '#222222',
          backgroundColor: '#333333', bottomBackground: '#444444' }],
      }));
      return { b, a: r.prefs.uiThemes.length, ok: ok.ok, imported: ok.imported };
    })());
}
