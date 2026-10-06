/**
 * `probe-299-reader-max-scroll.mjs` 的**页面片段**（D8 方案 B：外置成真实 JS）。
 * 这些函数跑在**页面**里：只依赖参数与页面全局；注释可写反引号（普通 JS）。
 */

/** 开一本 demo 源的书并进入正文（照 probe-251 的 frag 抄） */
export function fragOpenDemo() {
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
        await new Promise((x) => setTimeout(x, 300));
      }
      const toc = (r.detail && r.detail.chapters) || [];
      if (!toc.length) return { err: 'no-toc' };
      if (!r.inCurrentShelf) r.addToShelf();
      await new Promise((x) => setTimeout(x, 500));
      await r.openChapter(toc[0]);
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 300));
      return { hasChapter: !!r.chapter, viewMode: r.viewMode };
    } catch (e) { return { err: String((e && e.message) || e) }; }
  })());
}

/**
 * 量几何。mode：'before'（非最大化基线）/ 'maxed-scroll' / 'maxed-paged'。
 * 返回关键元素的矩形与派生量；全部读 getBoundingClientRect（视口坐标）。
 */
export function fragMeasure() {
  return ((() => {
    const q = (s) => document.querySelector(s);
    const rectOf = (s) => {
      const el = q(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { l: +r.left.toFixed(1), r: +r.right.toFixed(1), w: +r.width.toFixed(1), t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), h: +r.height.toFixed(1) };
    };
    const body = q('.se-body');
    const bodyExtra = body
      ? { clientW: body.clientWidth, scrollH: body.scrollHeight, clientH: body.clientHeight, colW: body.style.getPropertyValue('column-width') || '' }
      : null;
    return {
      mask: rectOf('.se-mask'),
      maskMaxed: !!q('.se-mask.maxed'),
      panel: rectOf('.se-panel'),
      body: rectOf('.se-body'),
      bodyPaged: !!q('.se-body.se-paged'),
      content: rectOf('.rd-content'),
      head: rectOf('.rd-tip-header'),
      foot: rectOf('.rd-tip-footer'),
      floatbar: rectOf('.rd-floatbar'),
      bodyExtra,
      vw: window.innerWidth, vh: window.innerHeight,
      viewMode: window.__pinia._s.get('reader').viewMode,
    };
  })());
}

/** 点「最大化 / 还原」按钮（按 title 找，限定在 .se-head 里 —— 技能第 13 条：scope 限定） */
export function fragToggleMaxed() {
  return ((() => {
    const btn = [...document.querySelectorAll('.se-head button')]
      .find((x) => /最大化|还原窗口大小/.test(x.getAttribute('title') || ''));
    if (!btn) return 'no-btn';
    btn.click();
    return 'ok';
  })());
}

/** 切视图模式（store 直改，比 UI 点击稳；返回切后的实际值） */
export function fragSetViewMode(m) {
  return ((async () => {
    const r = window.__pinia._s.get('reader');
    r.setViewMode(m);
    await new Promise((x) => setTimeout(x, 600));
    // 等类名真的换过来（Vue 渲染是异步的）
    for (let i = 0; i < 20; i += 1) {
      const on = !!document.querySelector(m === 'paged' ? '.se-body.se-paged' : '.se-body:not(.se-paged)');
      if (on) break;
      await new Promise((x) => setTimeout(x, 200));
    }
    return { viewMode: r.viewMode, pagedClass: !!document.querySelector('.se-body.se-paged') };
  })());
}
