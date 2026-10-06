/**
 * `probe-282-pin-unify.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-282-pin-unify.mjs` 第 73 行 */
export function frag(a0) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 87 行 */
export function frag2(a0) {
  return ((() => { location.hash = a0; return true; })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 215 行 */
export function frag3() {
  return (window.__pinia._s.get('sources').loadMeta(true));
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 217 行 */
export function frag4() {
  return ((document.querySelector('tbody tr')?.textContent || '').trim().slice(0, 24));
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 222 行 */
export function frag5() {
  return ((() => {
      const o = document.querySelector('select option:nth-child(1)');
      return o ? { v: o.value, t: (o.textContent || '').trim().slice(0, 24) } : null;
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 229 行 */
export function frag6() {
  return ((() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('普通源丙'));
      // #287 起 ops 第一个按钮是 🔍 搜索（其后才是置顶/⋯）⇒ 不能再取第一个按钮，
      // 改用 SourcePinButton 根类名 .pin-btn 定位（此前点到 🔍 会打开搜索浮层，置顶没发生）
      const btn = row && row.querySelector('td:last-child .pin-btn');
      if (!btn) return 'no-btn';
      const r = btn.getBoundingClientRect();
      window.__m3xy = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return 'ok';
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 246 行 */
export function frag7() {
  return ((() => {
        const o = document.querySelector('select option:nth-child(1)');
        return o ? o.value : null;
      })());
}

/**
 * 原片段在 `probe-282-pin-unify.mjs` 第 258 行。
 * `a0` = 行关键词（源名片段）。**必须能换行**：`#296` 的「同色」断言要在
 * **未置顶**的行上量（置顶行的 `↑` 处于 `.on` 高亮态，本来就该与另两枚不同）。
 */
export function frag8(a0) {
  return ((() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes(a0));
      if (!row) return { found: false };
      const ops = row.querySelectorAll('td:last-child button');
      return {
        found: true,
        labels: [...ops].map((b) => (b.textContent || '').trim()),
        titles: [...ops].map((b) => b.getAttribute('title') || ''),
        /**
         * `#296`：操作列三枚按钮的**几何 + 颜色**实况。
         * 用 `getBoundingClientRect()` 量真实高度与上下边（不靠估算），
         * 用 `getComputedStyle` 取**解析后**的色值（两边同格式才好比）。
         */
        geo: [...ops].map((b) => {
          const r = b.getBoundingClientRect();
          const cs = getComputedStyle(b);
          const rd = (n) => Math.round(n * 100) / 100;
          return {
            h: rd(r.height),
            top: rd(r.top),
            cy: rd(r.top + r.height / 2),
            bg: cs.backgroundColor,
            border: cs.borderTopColor,
            color: cs.color,
          };
        }),
      };
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 279 行 */
export function frag9() {
  return ((() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('置顶源甲'));
      const btn = row && [...row.querySelectorAll('td:last-child button')].find((b) => (b.textContent || '').trim() === '⋯');
      if (!btn) return 'no-btn';
      btn.scrollIntoView({ block: 'center' });
      const r = btn.getBoundingClientRect();
      window.__m1xy = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return 'ok';
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 294 行 */
export function frag10() {
  return ((() => {
        const m = document.querySelector('.src-ops-menu');
        return m ? [...m.querySelectorAll('.src-ops-mi')].map((b) => (b.textContent || '').trim()) : null;
      })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 307 行 */
export function frag11() {
  return ((() => {
      const rows = [...document.querySelectorAll('tbody tr')];
      const row = rows.find((r) => (r.textContent || '').includes('登录源乙'));
      const btn = row && [...row.querySelectorAll('td:last-child button')].find((b) => (b.textContent || '').trim() === '⋯');
      if (!btn) return 'no-btn';
      const r = btn.getBoundingClientRect();
      window.__m2xy = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      return 'ok';
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 321 行 */
export function frag12() {
  return ((() => {
        const m = document.querySelector('.src-ops-menu');
        return m ? [...m.querySelectorAll('.src-ops-mi')].map((b) => (b.textContent || '').trim()) : null;
      })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 328 行 */
export function frag13() {
  return ((() => {
        const m = document.querySelector('.src-ops-menu');
        const b = m && [...m.querySelectorAll('.src-ops-mi')].find((x) => (x.textContent || '').includes('删除'));
        if (!b) return 'no-btn';
        b.click(); return 'ok';
      })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 344 行 */
export function frag14() {
  return ((() => {
      const b = document.querySelector('.fd-btn');
      if (!b) return null;
      const caret = b.querySelector('.fd-caret');
      if (!caret) return null;
      const br = b.getBoundingClientRect(), cr = caret.getBoundingClientRect();
      return { gapRight: Math.round(br.right - cr.right), inRightHalf: cr.left > br.left + br.width / 2 };
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 356 行 */
export function frag15() {
  return ((() => { const s = window.__pinia._s.get('sources'); s.wsEngine = 'legado'; return s.wsEngine; })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 358 行 */
export function frag16() {
  return ((() => {
      const out = [];
      for (const b of [...document.querySelectorAll('.fd-btn')]) {
        const caret = b.querySelector('.fd-caret');
        if (!caret) continue;
        const br = b.getBoundingClientRect(), cr = caret.getBoundingClientRect();
        out.push({ gapRight: Math.round(br.right - cr.right), inRightHalf: cr.left > br.left + br.width / 2 });
      }
      return out;
    })());
}

/** 原片段在 `probe-282-pin-unify.mjs` 第 373 行 */
export function frag17() {
  return ((() => {
      const b = document.querySelector('[data-theme-dd] .theme-dd-btn');
      if (!b) return { has: false };
      const caret = b.querySelector('.theme-dd-caret');
      if (!caret) return { has: true, caret: false };
      const br = b.getBoundingClientRect(), cr = caret.getBoundingClientRect();
      return { has: true, caret: true, gapRight: Math.round(br.right - cr.right), inRightHalf: cr.left > br.left + br.width / 2 };
    })());
}
