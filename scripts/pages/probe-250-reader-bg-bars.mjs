/**
 * `probe-250-reader-bg-bars.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 136 行 */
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
        // 页脚必须显示，否则 A 组是「假通过」（页脚压根没渲染 ⇒ 当然不重叠）
        r.patchPrefs({ footerMode: 0, headerMode: 1, footerPaddingTop: 6, footerPaddingBottom: 6 });
        await new Promise(x => setTimeout(x, 400));
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { hasChapter: !!r.chapter };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 172 行 */
export function frag2() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      // 滚到接近末尾：只有滚到底才能真正测出「页脚下缘有没有正文」
      const sc = document.querySelector('.se-scroll');
      const body = document.querySelector('.se-body');
      const foot = document.querySelector('.rd-tip-footer');
      const head = document.querySelector('.rd-tip-header');
      if (!sc || !body) return { err: 'no-elems' };
      sc.scrollTop = sc.scrollHeight;
      await new Promise(x => setTimeout(x, 700));
      const fb = foot ? foot.getBoundingClientRect() : null;
      const bb = body.getBoundingClientRect();
      const cs = (el) => (el ? getComputedStyle(el) : null);
      // 正文内容盒的**下沿**（去掉 padding 之后才是真正的文字下沿）
      const padB = parseFloat(cs(body).paddingBottom) || 0;
      return {
        footExists: !!foot,
        footH: fb ? fb.height : 0,
        footTop: fb ? fb.top : null,
        footBottom: fb ? fb.bottom : null,
        headH: head ? head.getBoundingClientRect().height : 0,
        contentBottom: bb.bottom - padB,
        bodyPadBottom: padB,
        bodyPadTop: parseFloat(cs(body).paddingTop) || 0,
        scrollH: sc.scrollHeight, clientH: sc.clientHeight,
        scrolledToEnd: Math.abs(sc.scrollHeight - sc.clientHeight - sc.scrollTop) < 4,
      };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 216 行 */
export function frag3() {
  return ((async () => {
      const sc = document.querySelector('.se-scroll');
      const body = document.querySelector('.se-body');
      const foot = document.querySelector('.rd-tip-footer');
      sc.scrollTop = Math.floor(sc.scrollHeight / 2);
      await new Promise(x => setTimeout(x, 600));
      const fb = foot.getBoundingClientRect();
      const bb = body.getBoundingClientRect();
      const padB = parseFloat(getComputedStyle(body).paddingBottom) || 0;
      return { footTop: fb.top, contentBottom: bb.bottom - padB };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 232 行 */
export function frag4() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgStr: '#EEEEEE', bgAlpha: 100, bgImgPath: '护眼漫绿' });
      await new Promise(x => setTimeout(x, 800));
      const panel = document.querySelector('.se-panel');
      const read = () => {
        const pc = getComputedStyle(panel);
        // 伪元素的 opacity 用 getComputedStyle(panel, '::before') 读
        const before = getComputedStyle(panel, '::before');
        return {
          panelBg: pc.backgroundColor,
          beforeImg: before.backgroundImage,
          beforeOpacity: before.opacity,
          beforeSize: before.backgroundSize,
        };
      };
      const at100 = read();
      r.patchPrefs({ bgAlpha: 40 });
      await new Promise(x => setTimeout(x, 800));
      const at40 = read();
      r.patchPrefs({ bgAlpha: 0 });
      await new Promise(x => setTimeout(x, 800));
      const at0 = read();
      return { at100, at40, at0 };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 274 行 */
export function frag5() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: null, bgAlpha: 100 });
      await new Promise(x => setTimeout(x, 700));
      const full = getComputedStyle(document.querySelector('.se-panel')).backgroundColor;
      r.patchPrefs({ bgAlpha: 40 });
      await new Promise(x => setTimeout(x, 700));
      const half = getComputedStyle(document.querySelector('.se-panel')).backgroundColor;
      return { full, half };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 290 行 */
export function frag6() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({
        bgImgPath: '山水墨影', bgAlpha: 100,
        toolbarTransparent: true, headerTransparent: true, footerTransparent: true,
        toolbarAlpha: 100, headerAlpha: 100, footerAlpha: 100,
      });
      await new Promise(x => setTimeout(x, 800));
      const read = () => {
        const g = (sel) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el).backgroundColor : '(none)';
        };
        return { head: g('.se-head'), header: g('.rd-tip-header'), footer: g('.rd-tip-footer') };
      };
      const transparent = read();
      // 关掉页眉透明 + 给一个**具体的**不透明度
      r.patchPrefs({ headerTransparent: false, headerAlpha: 30 });
      await new Promise(x => setTimeout(x, 800));
      const h30 = read();
      r.patchPrefs({ headerAlpha: 90 });
      await new Promise(x => setTimeout(x, 800));
      const h90 = read();
      // 标题栏单独关掉
      r.patchPrefs({ toolbarTransparent: false, toolbarAlpha: 50 });
      await new Promise(x => setTimeout(x, 800));
      const t50 = read();
      r.patchPrefs({ headerTransparent: true, headerAlpha: 100, toolbarTransparent: true, toolbarAlpha: 100 });
      await new Promise(x => setTimeout(x, 800));
      return { transparent, h30, h90, t50, back: read() };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 337 行 */
export function frag7() {
  return ((() => {
      const panel = document.querySelector('.se-panel');
      const head = document.querySelector('.se-head');
      if (!panel || !head) return { err: 'no-elems' };
      const before = getComputedStyle(panel, '::before');
      return {
        headIsChildOfPanel: panel.contains(head),
        beforeImg: before.backgroundImage,
        headRect: head.getBoundingClientRect().toJSON(),
        panelRect: panel.getBoundingClientRect().toJSON(),
      };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 358 行 */
export function frag8() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.patchPrefs({ bgImgPath: null, bgAlpha: 100 });
      await new Promise(x => setTimeout(x, 400));
      r.setViewMode('paged');
      await new Promise(x => setTimeout(x, 2500));
      const body = document.querySelector('.se-body');
      const nav = document.querySelector('[data-page-label]');
      const cs = body ? getComputedStyle(body) : null;
      return {
        viewMode: r.viewMode,
        isPaged: body ? body.classList.contains('se-paged') : false,
        colW: cs ? cs.columnWidth : null,
        nav: nav ? nav.textContent.trim() : '(no-nav)',
        padTop: cs ? parseFloat(cs.paddingTop) : null,
        padBottom: cs ? parseFloat(cs.paddingBottom) : null,
      };
    })());
}

/** 原片段在 `probe-250-reader-bg-bars.mjs` 第 389 行 */
export function frag9() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.setViewMode('scroll');
      await new Promise(x => setTimeout(x, 1500));
      const body = document.querySelector('.se-body');
      const cs = body ? getComputedStyle(body) : null;
      return {
        isPaged: body ? body.classList.contains('se-paged') : null,
        colW: cs ? cs.columnWidth : null,
        // ★ 判「inline 残留」必须看 **inline style**，不能看 computed ——
        //   .se-body 样式表里本来就有 overflow:auto（滚动模式必须有），
        //   computed 永远是 auto ⇒ 用它断言必然假失败（探针第一版就踩了这个）。
        inlineOverflowX: body ? (body.style.overflowX || '(空)') : null,
        inlineColWidth: body ? (body.style.columnWidth || '(空)') : null,
        padTop: cs ? parseFloat(cs.paddingTop) : null,
        padBottom: cs ? parseFloat(cs.paddingBottom) : null,
      };
    })());
}
