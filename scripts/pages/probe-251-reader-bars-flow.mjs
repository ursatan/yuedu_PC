/**
 * `probe-251-reader-bars-flow.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 141 行 */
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
        // 页眉常显（headerMode=1）+ 页脚显示（footerMode=0）：两条栏位必须在渲染，
        // 否则 B 组「不透字」是假通过（栏位压根不在）。
        r.patchPrefs({ headerMode: 1, footerMode: 0 });
        await new Promise(x => setTimeout(x, 400));
        await r.openChapter(toc[Math.min(1, toc.length - 1)]);
        for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return { hasChapter: !!r.chapter };
      } catch (e) { return { err: String((e && e.message) || e) }; }
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 178 行 */
export function frag2() {
  return ((async () => {
      const btn = document.querySelector('.rd-more-wrap > button');
      if (!btn) return { err: 'no-btn' };
      btn.click();
      // ★ Vue 渲染是异步的：click 后要等一个微任务+一帧，DOM 里才有 .rd-more
      await new Promise((x) => requestAnimationFrame(() => x()));
      return { opened: !!document.querySelector('.rd-more') };
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 189 行 */
export function frag3() {
  return ((() => {
      const menu = document.querySelector('.rd-more');
      const head = document.querySelector('.se-head');
      if (!menu || !head) return { err: 'no-menu' };
      const mr = menu.getBoundingClientRect();
      const hr = head.getBoundingClientRect();
      // 「按钮显示设置」是**最后一项** —— 用它做端到端点击目标（点中间项会误开目录/朗读等）
      const items = menu.querySelectorAll('.rd-more-item');
      const last = items[items.length - 1];
      const lr = last ? last.getBoundingClientRect() : null;
      return {
        menuBottom: mr.bottom, menuTop: mr.top, menuH: mr.height,
        menuCX: mr.left + mr.width / 2, menuCY: mr.top + mr.height / 2,
        lastX: lr ? lr.left + lr.width / 2 : null, lastY: lr ? lr.top + lr.height / 2 : null,
        headBottom: hr.bottom,
        overhangsIntoScroll: mr.bottom > hr.bottom + 8,
      };
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 215 行 */
export function frag4() {
  return ((() => {
      const menu = document.querySelector('.rd-more');
      if (!menu) return { err: 'no-menu' };
      const mr = menu.getBoundingClientRect();
      const el = document.elementFromPoint(mr.left + mr.width / 2, mr.top + mr.height / 2);
      return { hitMenu: !!el && menu.contains(el), tag: el ? el.className || el.tagName : '(null)' };
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 240 行 */
export function frag5() {
  return ((() => {
      const x = document.querySelector('.rd-toolset-x'); if (x) x.click();
      return true;
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 244 行 */
export function frag6() {
  return ((() => {
      const btn = document.querySelector('.rd-more-wrap > button'); if (btn) btn.click();
      return true;
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 252 行 */
export function frag7() {
  return ((async () => {
      const body = document.querySelector('.se-body');
      const head = document.querySelector('.rd-tip-header');
      const foot = document.querySelector('.rd-tip-footer');
      const sc = document.querySelector('.se-scroll');
      if (!body || !head || !foot || !sc) return { err: 'no-elems' };
      const rb = body.getBoundingClientRect();
      const rh = head.getBoundingClientRect();
      const rf = foot.getBoundingClientRect();
      const css = (el) => getComputedStyle(el);
      // ★ 防空转前置证据：正文真的长到放不下、且能滚
      const scrollable = body.scrollHeight > body.clientHeight + 200;
      body.scrollTop = Math.floor(body.scrollHeight / 2);
      await new Promise(x => setTimeout(x, 500));
      const rb2 = body.getBoundingClientRect();
      return {
        headH: rh.height, footH: rf.height,
        headBottom: rh.bottom, bodyTop: rb.top, bodyBottom: rb.bottom, footTop: rf.top,
        // 滚动后正文格盒子不动（栏位固定、只有内容滚）
        bodyTopAfterScroll: rb2.top, bodyBottomAfterScroll: rb2.bottom,
        scrolled: body.scrollTop > 0,
        scrollable,
        scrollRatio: body.scrollHeight / body.clientHeight,
        scOverflow: css(sc).overflow,
        headPos: css(head).position,
        footPos: css(foot).position,
      };
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 306 行 */
export function frag8() {
  return ((() => {
      const head = document.querySelector('.rd-tip-header');
      const foot = document.querySelector('.rd-tip-footer');
      if (!head || !foot) return { err: 'no-bars' };
      const at = (el) => {
        const r = el.getBoundingClientRect();
        const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { self: !!e && (e === el || el.contains(e)), tag: e ? (e.className || e.tagName) : '(null)' };
      };
      return { head: at(head), foot: at(foot) };
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 328 行 */
export function frag9() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      r.setViewMode('paged');
      await new Promise(x => setTimeout(x, 2500));
      const body = document.querySelector('.se-body');
      const foot = document.querySelector('.rd-tip-footer');
      const nav = document.querySelector('[data-page-label]');
      const rf = foot ? foot.getBoundingClientRect() : null;
      const rb = body ? body.getBoundingClientRect() : null;
      return {
        isPaged: body ? body.classList.contains('se-paged') : false,
        nav: nav ? nav.textContent.trim() : '(no-nav)',
        footTop: rf ? rf.top : null, bodyBottom: rb ? rb.bottom : null,
      };
    })());
}

/** 原片段在 `probe-251-reader-bars-flow.mjs` 第 352 行 */
export function frag10() {
  return ((async () => { window.__pinia._s.get('reader').setViewMode('scroll'); return true; })());
}
