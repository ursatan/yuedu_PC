/**
 * `probe-270-style-isolation.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-270-style-isolation.mjs` 第 109 行 */
export function frag() {
  return ((() => {
  const p = document.querySelector('.se-panel');
  if (!p) return { has: false };
  const cs = getComputedStyle(p);
  return { has: true, inline: (p.getAttribute('style') || ''), computed: cs.backgroundColor };
})());
}

/** 原片段在 `probe-270-style-isolation.mjs` 第 228 行 */
export function frag2() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const toc = r.detail?.chapters ?? [];
      if (!toc.length) return { err: 'no-toc' };
      await r.openChapter(toc[Math.min(1, toc.length - 1)]);
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 300));
      return { inChapter: !!r.chapter };
    })());
}
