/**
 * `probe-247-share-layout.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-247-share-layout.mjs` 第 151 行 */
export function frag() {
  return ((async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const list = await (await fetch('/api/sources?kind=demo')).json();
        const srcId = list.sources && list.sources[0] && list.sources[0].id;
        if (!srcId) return { err: 'no-demo-source' };
        const resp = await fetch('/api/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: '探针' }),
        });
        const j = await resp.json();
        const items = (j && j.items) || [];
        const hit = items.find(x => x && x.kind === 'book') || items[0];
        if (!hit) return { err: 'no-hit', got: items.length };
        // ★ openDetail 的第二参**必须带 payload 字段**（首行 if (!src || !it.payload) return）
        r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
        for (let i = 0; i < 80; i += 1) {
          if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
          await new Promise(x => setTimeout(x, 300));
        }
        const toc = (r.detail && r.detail.chapters) || [];
        if (!toc.length) return { err: 'no-toc', detailErr: r.detailErr };
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { open: r.open, hasChapter: !!r.chapter, toc: toc.length,
                 canOverride: r.canOverrideReadStyle,
                 paras: (r.chapter && r.chapter.paragraphs || []).length };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })());
}

/** 原片段在 `probe-247-share-layout.mjs` 第 187 行 */
export function frag2() {
  return ((async () => {
      const btn = [...document.querySelectorAll('.se-head button')].find(b => (b.textContent || '').includes('样式'));
      if (!btn) return { no: true, btns: [...document.querySelectorAll('.se-head button')].map(b => (b.textContent || '').trim()) };
      btn.click();
      await new Promise(x => setTimeout(x, 1000));
      return { hasPanel: !!document.querySelector('[data-read-style-panel]') };
    })());
}

/** 原片段在 `probe-247-share-layout.mjs` 第 196 行 */
export function frag3() {
  return ((() => {
      const p = document.querySelector('[data-read-style-panel]');
      if (!p) return { open: false };
      const cb = p.querySelector('[data-share-layout]');
      const rect = cb ? cb.getBoundingClientRect() : null;
      const cs = cb ? getComputedStyle(cb) : null;
      return {
        open: true,
        blocked: p.classList.contains('rsp-blocked'),
        hasCheckbox: !!cb,
        visible: !!(rect && rect.width > 0 && rect.height > 0 && cs && cs.display !== 'none' && cs.visibility !== 'hidden'),
        checked: cb ? cb.checked : null,
        labelText: cb && cb.closest('label') ? cb.closest('label').innerText.trim() : '',
        hint: (p.querySelector('[data-share-hint]') || {}).innerText || '',
        tabs: [...p.querySelectorAll('[data-tab]')].map(e => e.getAttribute('data-tab')),
        scopeText: (document.querySelector('[data-style-scope]') || {}).innerText || '',
      };
    })());
}

/** 原片段在 `probe-247-share-layout.mjs` 第 237 行 */
export function frag4() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const cb = document.querySelector('[data-read-style-panel] [data-share-layout]');
      const before = r.prefs.shareLayout;
      cb.click();
      await new Promise(x => setTimeout(x, 800));
      const p = document.querySelector('[data-read-style-panel]');
      return {
        before, after: r.prefs.shareLayout,
        blockedNow: p.classList.contains('rsp-blocked'),
        hint: (p.querySelector('[data-share-hint]') || {}).innerText || '',
        scope: (document.querySelector('[data-style-scope]') || {}).innerText || '',
      };
    })());
}

/** 原片段在 `probe-247-share-layout.mjs` 第 260 行 */
export function frag5() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const g0 = r.prefs.textSize;
      r.patchPrefs({ textSize: g0 + 3 });
      await new Promise(x => setTimeout(x, 600));
      return { g0, g1: r.prefs.textSize, eff: r.readStyle.textSize };
    })());
}
