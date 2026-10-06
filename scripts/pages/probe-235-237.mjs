/**
 * `probe-235-237.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-235-237.mjs` 第 129 行 */
export function frag() {
  return ((async () => { try { await window.__pinia._s.get('reader').hydratePrefs(); return 'ok'; } catch (e) { return 'err'; } })());
}

/** 原片段在 `probe-235-237.mjs` 第 136 行 */
export function frag2() {
  return (window.__pinia._s.get('reader').patchReadStyle({ showHeaderLine: true, showFooterLine: true }));
}

/** 原片段在 `probe-235-237.mjs` 第 138 行 */
export function frag3() {
  return ((() => {
      const st = window.__pinia._s.get('reader');
      st.patchReadStyle({
        headerTextSize: 22, headerTextColor: '#ff0000', headerDividerColor: '#00c000', headerLineStyle: 'wave',
        footerTextSize: 9, footerTextColor: '#0000ff', footerDividerColor: '#c0c000', footerLineStyle: 'double',
      });
      return { hdr: st.readStyle.headerTextSize, ftr: st.readStyle.footerTextSize, hs: st.readStyle.headerLineStyle, fs: st.readStyle.footerLineStyle };
    })());
}

/** 原片段在 `probe-235-237.mjs` 第 149 行 */
export function frag4() {
  return ((() => {
      const p = window.__pinia._s.get('reader').prefs;
      return { hdr: p.headerTextSize, ftr: p.footerTextSize, hs: p.headerLineStyle, sh: p.showHeaderLine, sf: p.showFooterLine, common: p.tipTextSize };
    })());
}

/** 原片段在 `probe-235-237.mjs` 第 160 行 */
export function frag5() {
  return (location.hash = '#/shelf');
}

/** 原片段在 `probe-235-237.mjs` 第 163 行 */
export function frag6() {
  return ((() => {
        for (const sc of ['.bs-tools button', '.empty-btns button']) {
          const b = [...document.querySelectorAll(sc)].find((x) => (x.textContent || '').includes('导入本地书'));
          if (b) { b.click(); return true; }
        }
        return false;
      })());
}

/** 原片段在 `probe-235-237.mjs` 第 174 行 */
export function frag7() {
  return (!!document.querySelector('.ats-panel input[type=file]'));
}

/** 原片段在 `probe-235-237.mjs` 第 187 行 */
export function frag8() {
  return (document.querySelectorAll('.imp-item').length === 1);
}

/** 原片段在 `probe-235-237.mjs` 第 190 行 */
export function frag9() {
  return (document.querySelectorAll('.imp-item').length);
}

/** 原片段在 `probe-235-237.mjs` 第 192 行 */
export function frag10() {
  return ((() => {
        const b = [...document.querySelectorAll('.ats-foot .btn.primary')].find((x) => /导入/.test(x.textContent || ''));
        if (!b) return 'no-btn';
        b.click();
        return 'ok';
      })());
}

/** 原片段在 `probe-235-237.mjs` 第 203 行 */
export function frag11() {
  return ((async () => {
        const r = await (await fetch('/api/user/books')).json();
        return r.length ? r[r.length - 1].bookUrl : null;
      })());
}

/** 原片段在 `probe-235-237.mjs` 第 214 行 */
export function frag12() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      await r.hydrateShelf();
      const b = r.bookShelf[r.bookShelf.length - 1];
      if (!b) return 'no-book';
      try { await r.openShelfBook(b, { read: false }); return 'ok'; }
      catch (e) { return 'err:' + String(e && e.message ? e.message : e); }
    })());
}

/** 原片段在 `probe-235-237.mjs` 第 229 行 */
export function frag13() {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      return { open: r.open, it0: !!r.it0, n: r.detail?.chapters?.length ?? -1, idx: r.chapterIdx, hasChapter: !!r.chapter, err: r.detailErr || '' };
    })());
}

/** 原片段在 `probe-235-237.mjs` 第 237 行 */
export function frag14() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const ch = r.detail?.chapters?.[0];
      if (!ch) return 'no-ch';
      try { await r.openChapter(ch); return 'ok'; } catch (e) { return 'err:' + String(e && e.message ? e.message : e); }
    })());
}

/** 原片段在 `probe-235-237.mjs` 第 245 行 */
export function frag15() {
  return (!!document.querySelector('.rd-content'));
}

/** 原片段在 `probe-235-237.mjs` 第 248 行 */
export function frag16() {
  return (!!document.querySelector('.rd-content'));
}

/** 原片段在 `probe-235-237.mjs` 第 250 行 */
export function frag17() {
  return ((() => {
      const q = (s) => document.querySelector(s);
      const h = q('[data-tip-zone="header"]'), f = q('[data-tip-zone="footer"]');
      if (!h || !f) return null;
      const cs = (el) => { const c = getComputedStyle(el); return {
        fs: c.fontSize, color: c.color, line: el.getAttribute('data-line'),
        bd: c.borderBottomColor, bt: c.borderTopColor, bds: c.borderBottomStyle, bts: c.borderTopStyle,
        afterH: getComputedStyle(el, '::after').height,
        afterImg: getComputedStyle(el, '::after').backgroundImage.slice(0, 30),
      }; };
      return { h: cs(h), f: cs(f) };
    })());
}

/** 原片段在 `probe-235-237.mjs` 第 278 行 */
export function frag18() {
  return (window.__pinia._s.get('reader').patchReadStyle({ headerLineStyle: 'dashed', footerLineStyle: 'dotted' }));
}

/** 原片段在 `probe-235-237.mjs` 第 286 行 */
export function frag19() {
  return (window.__pinia._s.get('reader').patchReadStyle({ headerTextSize: null, headerTextColor: null, headerLineStyle: 'solid' }));
}
