/**
 * `probe-245-246.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-245-246.mjs` 第 188 行 */
export function frag() {
  return ((() => {
      const btn = document.querySelector('[data-service-btn]');
      const wrap = btn && btn.parentElement;
      const footer = document.querySelector('.nav-footer');
      if (!btn || !wrap || !footer) return { ok: false };
      const fb = footer.getBoundingClientRect();
      const wb = wrap.getBoundingClientRect();
      const bb = btn.getBoundingClientRect();
      const cs = getComputedStyle(wrap);
      return {
        ok: true,
        wrapTag: wrap.tagName + '.' + wrap.className,
        wrapIsFlexItem: getComputedStyle(footer).display === 'flex',
        marginLeft: cs.marginLeft,
        // 关键量：wrapper 右边缘 与 footer 内容右边缘 的距离。
        // padding 是 14px，所以「靠右对齐」= 这个差值 ≈ padding（而不是 0 或几十 px）。
        gapRight: Math.round(fb.right - paddingOf(footer) - wb.right),
        footerPadRight: paddingOf(footer),
        wrapW: Math.round(wb.width),
        btnW: Math.round(bb.width),
        // 断言用：wrapper 是不是 footer 里最靠右的可见子元素
        lastChildRight: Math.round(fb.right - paddingOf(footer)),
        othersRight: [...footer.children]
          .filter(el => el !== wrap && el.offsetParent !== null && !el.classList.contains('sync-tag'))
          .map(el => Math.round(fb.right - paddingOf(footer) - el.getBoundingClientRect().right)),
      };
      function paddingOf(el) { return parseFloat(getComputedStyle(el).paddingRight) || 0; }
    })());
}

/** 原片段在 `probe-245-246.mjs` 第 240 行 */
export function frag2() {
  return ((async () => {
      const r = await fetch('/api/system/restart', { method: 'POST' });
      return r.ok;
    })());
}

/** 原片段在 `probe-245-246.mjs` 第 275 行 */
export function frag3() {
  return ((async () => {
      try { const r = await fetch('/api/system/shutdown', { method: 'POST' }); const j = await r.json(); return j.ok === true; }
      catch (e) { return false; }
    })());
}
