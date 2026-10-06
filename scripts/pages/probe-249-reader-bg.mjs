/**
 * `probe-249-reader-bg.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-249-reader-bg.mjs` 第 146 行 */
export function frag() {
  return ((async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const list = await (await fetch('/api/sources?kind=demo')).json();
        const srcId = list.sources && list.sources[0] && list.sources[0].id;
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
        if (!r.inCurrentShelf) r.addToShelf();
        await new Promise(x => setTimeout(x, 500));
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { hasChapter: !!r.chapter };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })());
}

/** 原片段在 `probe-249-reader-bg.mjs` 第 178 行 */
export function frag2() {
  return ((() => {
      const scroll = document.querySelector('.se-scroll');
      const body = document.querySelector('.se-body');
      const content = document.querySelector('.rd-content');
      const head = document.querySelector('.rd-tip-header');
      const foot = document.querySelector('.rd-tip-footer');
      const tool = document.querySelector('.se-head');
      if (!scroll || !content) return { err: 'no-elems' };
      const cs = (el) => (el ? getComputedStyle(el) : null);
      return {
        // 背景挂在滚动容器上
        scrollHasImg: cs(scroll).backgroundImage !== 'none',
        scrollBg: cs(scroll).backgroundColor,
        // 三层都**没有自己的背景** ⇒ 透下来
        bodyBg: cs(body).backgroundColor,
        contentBg: cs(content).backgroundColor,
        headBg: head ? cs(head).backgroundColor : null,
        footBg: foot ? cs(foot).backgroundColor : null,
        // 工具栏必须有背景（上游工具栏不在 PageView 内）
        toolBg: tool ? cs(tool).backgroundColor : null,
        headExists: !!head, footExists: !!foot,
      };
    })());
}

/** 原片段在 `probe-249-reader-bg.mjs` 第 204 行 */
export function frag3() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: '护眼漫绿' });
      await new Promise(x => setTimeout(x, 700));
      const scroll = document.querySelector('.se-scroll');
      const content = document.querySelector('.rd-content');
      const head = document.querySelector('.rd-tip-header');
      const cs = (el) => (el ? getComputedStyle(el) : null);
      return {
        img: cs(scroll).backgroundImage,
        size: cs(scroll).backgroundSize,
        contentBg: cs(content).backgroundColor,
        headBg: head ? cs(head).backgroundColor : null,
        headIsChildOfScroll: !!(head && scroll.contains(head)),
        contentIsChildOfScroll: !!content && scroll.contains(content),
      };
    })());
}

/** 原片段在 `probe-249-reader-bg.mjs` 第 233 行 */
export function frag4() {
  return ((() => {
      const f = document.querySelector('.rd-tip-footer');
      return f ? getComputedStyle(f).backgroundColor : '(no-footer)';
    })());
}

/** 原片段在 `probe-249-reader-bg.mjs` 第 243 行 */
export function frag5() {
  return ((() => {
      const t = document.querySelector('.se-head');
      if (!t) return null;
      const cs = getComputedStyle(t);
      return { bgImage: cs.backgroundImage, bgColor: cs.backgroundColor };
    })());
}

/** 原片段在 `probe-249-reader-bg.mjs` 第 253 行 */
export function frag6() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ shareLayout: true, bgImgPath: null, bgImgPathNight: null, bgImgPathEInk: null });
      await new Promise(x => setTimeout(x, 400));
      // 直接调合并链（与应用预设同一条：redirectPresetColors → commit）
      const mod = await import('/assets/' + [...document.scripts].map(s => s.src.split('/').pop())[0]).catch(() => null);
      r.patchPrefs({ bgImgPath: '宁静夜色' });
      await new Promise(x => setTimeout(x, 600));
      const g = { ...r.prefs };
      return {
        day: g.bgImgPath, night: g.bgImgPathNight, eink: g.bgImgPathEInk,
        scrollImg: getComputedStyle(document.querySelector('.se-scroll')).backgroundImage.slice(0, 70),
      };
    })());
}

/** 原片段在 `probe-249-reader-bg.mjs` 第 273 行 */
export function frag7() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: null });
      await new Promise(x => setTimeout(x, 600));
      return { img: getComputedStyle(document.querySelector('.se-scroll')).backgroundImage };
    })());
}
