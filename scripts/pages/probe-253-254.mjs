/**
 * `probe-253-254.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-253-254.mjs` 第 91 行 */
export function frag() {
  return ((async () => {
    const btn = document.querySelector('.rd-more-wrap > button');
    if (btn && !document.querySelector('.rd-more')) btn.click();
    await new Promise(x => requestAnimationFrame(() => x()));
    return !!document.querySelector('.rd-more');
  })());
}

/** 原片段在 `probe-253-254.mjs` 第 97 行 */
export function frag2(a0) {
  return ((() => {
    const re = new RegExp(a0);
    const it = Array.from(document.querySelectorAll('.rd-more-item')).find(el => re.test(el.textContent || ''));
    if (!it) return null;
    const r = it.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })());
}

/** 原片段在 `probe-253-254.mjs` 第 249 行 */
export function frag3() {
  return ((window.__pinia._s.get('replaceRules') || {}).rules?.length ?? -1);
}

/** 原片段在 `probe-253-254.mjs` 第 253 行 */
export function frag4() {
  return ((async () => {
      location.hash = '#/settings';
      await new Promise(x => setTimeout(x, 1500));
      return location.hash;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 258 行 */
export function frag5() {
  return ((() => {
      const btns = Array.from(document.querySelectorAll('button,a,[role=tab]'))
        .map(e => (e.textContent || '').trim()).filter(Boolean).slice(0, 40);
      return { href: location.href, hasPanel: !!document.querySelector('.rr-panel'), btns };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 264 行 */
export function frag6() {
  return ((async () => {
      // 分区切换器是 .settings-nav-item（div，不是 button/a）⇒ 按类名找
      const btn = Array.from(document.querySelectorAll('.settings-nav-item'))
        .find(e => (e.textContent || '').trim() === '净化');
      if (btn) btn.click();
      await new Promise(x => setTimeout(x, 900));
      return !!document.querySelector('.rr-panel');
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 272 行 */
export function frag7() {
  return (!!document.querySelector('.rr-panel'));
}

/** 原片段在 `probe-253-254.mjs` 第 275 行 */
export function frag8() {
  return ((() => {
      const all = document.querySelector('[data-rr-all]');
      const rows = document.querySelectorAll('[data-rr-row]');
      return { hasAll: !!all, isCheckbox: all ? all.type === 'checkbox' : false, rows: rows.length };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 284 行 */
export function frag9() {
  return ((() => {
      const el = document.querySelector('[data-rr-all]');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 291 行 */
export function frag10() {
  return ((() => {
      const rows = document.querySelectorAll('[data-rr-row]');
      let sel = 0;
      rows.forEach(el => { if (el.classList.contains('sel')) sel += 1; });
      const info = document.querySelector('.rr-batch-info');
      return { sel, total: rows.length, info: info ? info.textContent.trim() : '', checked: document.querySelector('[data-rr-all]').checked };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 304 行 */
export function frag11() {
  return ((() => {
      const q = (s) => { const e = document.querySelector(s); return !!e && e.offsetParent !== null; };
      return { invert: q('[data-rr-invert]'), none: q('[data-rr-none]'), batch: q('[data-rr-en]'), dis: q('[data-rr-dis]') };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 315 行 */
export function frag12() {
  return ((() => {
      const rows = document.querySelectorAll('[data-rr-row]');
      let sel = 0;
      rows.forEach(el => { if (el.classList.contains('sel')) sel += 1; });
      return { sel, total: rows.length, checked: document.querySelector('[data-rr-all]').checked };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 326 行 */
export function frag13() {
  return ((() => {
      const cb = document.querySelector('.rr-check:not([data-rr-all])');
      if (cb) cb.click();
      return true;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 332 行 */
export function frag14() {
  return ((() => {
      const all = document.querySelector('[data-rr-all]');
      return { indeterminate: all.indeterminate, checked: all.checked };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 348 行 */
export function frag15() {
  return ((async () => {
      const btn = document.querySelector('.rd-more-wrap > button');
      if (!btn) return { err: 'no-btn' };
      btn.click();
      await new Promise(x => requestAnimationFrame(() => x()));
      const items = Array.from(document.querySelectorAll('.rd-more-item'));
      const rep = items.find(el => /替换净化/.test(el.textContent || ''));
      const st = rep ? rep.querySelector('[data-replace-state]') : null;
      return {
        count: items.length,
        hasReplace: !!rep,
        hasEffective: items.some(el => /起效替换/.test(el.textContent || '')),
        state: st ? (st.textContent || '').trim() : null,
        attr: st ? st.getAttribute('data-replace-state') : null,
        scope: st ? st.getAttribute('data-replace-scope') : null,
      };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 402 行 */
export function frag16() {
  return ((() => {
      const k = 'yuedu.reader.toolbar.pins';
      let v = {};
      try { v = JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { v = {}; }
      v.replace = true;
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 415 行 */
export function frag17() {
  return ((() => {
      const b = document.querySelector('[data-tool="replace"]');
      if (!b) return { err: 'no-pinned-btn' };
      return {
        text: (b.textContent || '').trim(),
        on: b.classList.contains('primary'),
        title: b.getAttribute('title') || '',
        state: window.__pinia._s.get('reader').replaceEnabled,
      };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 437 行 */
export function frag18() {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      const ps = r.displayParagraphs || (r.chapter && r.chapter.paragraphs) || [];
      for (const p of ps) {
        const t = String(p || '').trim();
        if (t.length >= 4) return t.slice(0, 2);
      }
      return '';
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 463 行 */
export function frag19(a0) {
  return ((async () => {
      const s = window.__pinia._s.get('replaceRules');
      if (!s) return { err: 'no-store' };
      if (typeof s.hydrate === 'function') await s.hydrate();
      return { count: s.rules.length, has: s.rules.some(x => x.id === a0) };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 476 行 */
export function frag20(a0) {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.reloadCurrentChapter();
      for (let i = 0; i < 60 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 200));
      await new Promise(x => setTimeout(x, 400));
      return {
        has: Array.from(r.effectiveReplaceIds || []).includes(a0),
        count: (r.effectiveReplaceIds || []).length,
        first: (r.displayParagraphs || [])[0] || '',
      };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 495 行 */
export function frag21(a0) {
  return ((() => {
      const dlg = document.querySelector('[data-eff-dlg]');
      const rowEl = document.querySelector('[data-eff-row="a0"]');
      return {
        hasDlg: !!dlg,
        hasRow: !!rowEl,
        name: rowEl ? (rowEl.querySelector('[data-eff-name]')?.textContent || '').trim() : null,
        rowCount: document.querySelectorAll('[data-eff-row]').length,
      };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 510 行 */
export function frag22(a0) {
  return ((() => {
      const el = document.querySelector('[data-eff-row="a0"]');
      if (el) el.click();
      return true;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 516 行 */
export function frag23() {
  return ((() => {
      const d = document.querySelector('[data-rr-dlg]');
      const p = document.querySelector('[data-rr-dlg-pattern]');
      const hasAll = ['name', 'group', 'pattern', 'replacement', 'scope', 'exclude', 'regex', 'enabled', 'timeout']
        .every((k) => !!document.querySelector('[data-rr-dlg-' + k + ']'));
      return { hasDlg: !!d, pattern: p ? p.value : null, hasAll };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 526 行 */
export function frag24() {
  return ((() => { document.querySelector('[data-rr-dlg-cancel]')?.click(); return true; })());
}

/** 原片段在 `probe-253-254.mjs` 第 530 行 */
export function frag25(a0) {
  return ((() => { document.querySelector('[data-eff-off="a0"]')?.click(); return true; })());
}

/** 原片段在 `probe-253-254.mjs` 第 536 行 */
export function frag26(a0) {
  return (!document.querySelector('[data-eff-row="a0"]'));
}

/** 原片段在 `probe-253-254.mjs` 第 538 行 */
export function frag27() {
  return ((() => { document.querySelector('[data-eff-close-btn]')?.click(); return true; })());
}

/** 原片段在 `probe-253-254.mjs` 第 543 行 */
export function frag28() {
  return ((() => {
      const content = document.querySelector('.rd-content');
      if (!content) return { err: 'no-content' };
      const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
      let node = null;
      while (walker.nextNode()) {
        const t = walker.currentNode.nodeValue || '';
        if (t.trim().length >= 4) { node = walker.currentNode; break; }
      }
      if (!node) return { err: 'no-text' };
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, Math.min(3, node.nodeValue.length));
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      // 菜单在 **mouseup** 后才弹（拖选过程中不弹）⇒ 必须真的派发一次
      node.parentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return { text: sel.toString() };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 565 行 */
export function frag29() {
  return ((() => {
      const m = document.querySelector('.rd-selmenu');
      if (!m) return { has: false };
      const direct = (el) => Array.from(el.querySelectorAll(':scope > button')).map(b => (b.textContent || '').trim());
      return {
        has: true,
        primary: direct(m),
        subOpen: !!document.querySelector('[data-sel-more-menu]'),
      };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 588 行 */
export function frag30() {
  return ((() => {
      const b = document.querySelector('[data-sel-more]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 605 行 */
export function frag31() {
  return ((() => {
      const box = document.querySelector('[data-sel-more-menu]');
      const sel = window.getSelection();
      const menu = document.querySelector('.rd-selmenu');
      if (!box) return { has: false };
      const b = box.getBoundingClientRect();
      const s = (sel && sel.rangeCount) ? sel.getRangeAt(0).getBoundingClientRect() : null;
      const m = menu ? menu.getBoundingClientRect() : null;
      return {
        has: true,
        items: Array.from(box.querySelectorAll('button')).map(x => (x.textContent || '').trim()),
        dir: box.getAttribute('data-sel-more-dir'),
        box: { t: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height), l: Math.round(b.left), r: Math.round(b.right) },
        menu: m ? { t: Math.round(m.top), b: Math.round(m.bottom) } : null,
        selTop: s ? Math.round(s.top) : null,
        selBottom: s ? Math.round(s.bottom) : null,
        menuBelow: menu ? menu.classList.contains('below') : null,
        vh: window.innerHeight,
        inView: b.left >= 0 && b.top >= 0 && b.right <= window.innerWidth && b.bottom <= window.innerHeight,
      };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 652 行 */
export function frag32() {
  return ((() => {
      const b = Array.from(document.querySelectorAll('[data-sel-more-menu] button'))
        .find(x => (x.textContent || '').trim() === '替换');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 662 行 */
export function frag33() {
  return ((() => {
      const d = document.querySelector('[data-rr-dlg]');
      const p = document.querySelector('[data-rr-dlg-pattern]');
      const s = document.querySelector('[data-rr-dlg-scope]');
      return { hasDlg: !!d, pattern: p ? p.value : null, scope: s ? s.value : null };
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 672 行 */
export function frag34() {
  return ((() => {
      const d = document.querySelector('[data-rr-dlg]');
      const c = d && d.querySelector('.rr-dlg-head button');
      if (c) c.click();
      return true;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 682 行 */
export function frag35() {
  return ((async () => {
      location.hash = '#/settings';
      await new Promise(x => setTimeout(x, 1500));
      const btn = Array.from(document.querySelectorAll('.settings-nav-item'))
        .find(e => (e.textContent || '').trim() === '净化');
      if (btn) btn.click();
      await new Promise(x => setTimeout(x, 900));
      return true;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 691 行 */
export function frag36() {
  return (!!document.querySelector('.rr-panel'));
}

/** 原片段在 `probe-253-254.mjs` 第 693 行 */
export function frag37() {
  return ((() => {
      const b = document.querySelector('[data-rr-edit]');
      if (b) b.click();
      return true;
    })());
}

/** 原片段在 `probe-253-254.mjs` 第 699 行 */
export function frag38() {
  return ((() => ({
      hasDlg: !!document.querySelector('[data-rr-dlg]'),
      hasInline: !!document.querySelector('.rr-edit'),
    }))());
}

/** 原片段在 `probe-253-254.mjs` 第 705 行 */
export function frag39() {
  return ((() => { document.querySelector('[data-rr-dlg-cancel]')?.click(); return true; })());
}
