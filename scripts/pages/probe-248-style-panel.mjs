/**
 * `probe-248-style-panel.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-248-style-panel.mjs` 第 130 行 */
export function frag() {
  return ((async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const list = await (await fetch('/api/sources?kind=demo')).json();
        const srcId = list.sources && list.sources[0] && list.sources[0].id;
        if (!srcId) return { err: 'no-demo' };
        const resp = await fetch('/api/run', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }),
        });
        const hit = ((await resp.json()).items || [])[0];
        if (!hit) return { err: 'no-hit' };
        r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
        for (let i = 0; i < 80; i += 1) {
          if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
          await new Promise(x => setTimeout(x, 300));
        }
        const toc = (r.detail && r.detail.chapters) || [];
        if (!toc.length) return { err: 'no-toc' };
        // ★ 放进书架（本书覆盖存在书架条目上，不放则 canOverride 恒假）
        if (!r.inCurrentShelf) r.addToShelf();
        await new Promise(x => setTimeout(x, 500));
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { open: r.open, hasChapter: !!r.chapter, canOverride: r.canOverrideReadStyle };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })());
}

/** 原片段在 `probe-248-style-panel.mjs` 第 163 行 */
export function frag2() {
  return ((async () => {
      const btn = [...document.querySelectorAll('.se-head button')].find(b => (b.textContent || '').includes('样式'));
      if (btn) btn.click();
      await new Promise(x => setTimeout(x, 1000));
      return true;
    })());
}

/** 原片段在 `probe-248-style-panel.mjs` 第 175 行 */
export function frag3() {
  return ((() => {
      const p = document.querySelector('[data-read-style-panel]');
      if (!p) return { open: false };
      return { open: true, tabs: [...p.querySelectorAll('[data-tab]')].map(e => e.getAttribute('data-tab')) };
    })());
}

/** 原片段在 `probe-248-style-panel.mjs` 第 191 行 */
export function frag4() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      // ★ 预设区是 v-if=activeSection==='preset' ⇒ **必须先切到那一页**，否则按钮不存在
      //   （第一版报 'no-p3' 就是漏了这一步）
      document.querySelector('[data-tab="preset"]').click();
      await new Promise(x => setTimeout(x, 500));
      // 回到全局（共用）模式，确保测的是「预设 → 生效」而不是写进本书覆盖
      r.patchPrefs({ shareLayout: true });
      await new Promise(x => setTimeout(x, 400));
      const g0 = { bg: r.readStyle.bgStr, ul: r.readStyle.underlineMode };
      // 点「预设3」（C2D8AA）
      const btn = document.querySelector('[data-preset="p3"]');
      if (!btn) return { err: 'no-p3', tab: !!document.querySelector('[data-tab="preset"]'),
                         presets: [...document.querySelectorAll('[data-preset]')].map(e => e.getAttribute('data-preset')) };
      btn.click();
      await new Promise(x => setTimeout(x, 900));
      const body = document.querySelector('.rd-content');
      const cs = body ? getComputedStyle(body) : null;
      return {
        g0,
        effBg: r.readStyle.bgStr,
        effUl: r.readStyle.underlineMode,
        // ★ 真实渲染证据：正文背景是不是真的变成预设色
        domBg: cs ? cs.backgroundColor : null,
        domColor: cs ? cs.color : null,
        domDecoration: cs ? cs.textDecorationLine : null,
      };
    })());
}

/** 原片段在 `probe-248-style-panel.mjs` 第 230 行 */
export function frag5() {
  return (window.__pinia._s.get('reader').patchPrefs({ shareLayout: false }));
}

/** 原片段在 `probe-248-style-panel.mjs` 第 234 行 */
export function frag6() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      // 先确保在「本书覆盖」模式，否则 withBook 会读到全局值
      r.patchPrefs({ shareLayout: false });
      await new Promise(x => setTimeout(x, 400));
      // 造一个「有本书覆盖」的状态（模拟用户点过一次预设）
      r.patchBookReadStyle({ bgStr: '#123456', textColor: '#654321' });
      await new Promise(x => setTimeout(x, 500));
      const withBook = r.readStyle.bgStr;
      // 勾「共用布局」⇒ 读取端必须**忽略**本书覆盖
      r.patchPrefs({ shareLayout: true });
      await new Promise(x => setTimeout(x, 500));
      const withShare = r.readStyle.bgStr;
      const body = document.querySelector('.rd-content');
      const domBg = body ? getComputedStyle(body).backgroundColor : null;
      // 取消勾选 ⇒ 本书覆盖重新生效
      r.patchPrefs({ shareLayout: false });
      await new Promise(x => setTimeout(x, 500));
      const back = r.readStyle.bgStr;
      return { withBook, withShare, domBg, back,
               coverKept: r.currentReadStyleOverride ? r.currentReadStyleOverride.bgStr : null };
    })());
}

/** 原片段在 `probe-248-style-panel.mjs` 第 267 行 */
export function frag7() {
  return ((async () => {
      const p = document.querySelector('[data-read-style-panel]');
      const rowAt = (key) => {
        p.querySelector('[data-tab="' + key + '"]').click();
        return new Promise(res => setTimeout(() => {
          res(!!p.querySelector('[data-share-layout-row]'));
        }, 350));
      };
      const out = {};
      for (const k of ['layout', 'font', 'padding', 'info', 'title', 'anim']) out[k] = await rowAt(k);
      out.preset = await rowAt('preset');
      return out;
    })());
}
