/**
 * `probe-224-paged.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-224-paged.mjs` 第 160 行 */
export function frag() {
  return ((() => { const st = window.__pinia._s.get('sources'); return st.sources.length; })());
}

/** 原片段在 `probe-224-paged.mjs` 第 169 行 */
export function frag2() {
  return ((() => {
      const btn = document.querySelector('[data-service-btn]');
      const oldRestart = document.querySelector('[data-restart-btn]');
      const oldStop = document.querySelector('[data-stop-btn]');
      return {
        hasService: !!btn,
        oldRestartGone: !oldRestart,
        oldStopGone: !oldStop,
        // ★ 必须是内联 SVG（用户要求「设置SVG图标」），不是 emoji/字符
        svgCount: btn ? btn.querySelectorAll('svg').length : 0,
        gearCircles: btn ? btn.querySelectorAll('svg circle').length : 0,
        title: btn ? btn.getAttribute('title') : '',
      };
    })());
}

/** 原片段在 `probe-224-paged.mjs` 第 190 行 */
export function frag3() {
  return ((async () => {
      const btn = document.querySelector('[data-service-btn]');
      if (!btn) return 'no-btn';
      btn.click();
      await new Promise(r => setTimeout(r, 400));
      const menus = [...document.querySelectorAll('.el-dropdown-menu__item')].filter(el => el.offsetParent !== null);
      return menus.map(m => m.textContent.trim());
    })());
}

/** 原片段在 `probe-224-paged.mjs` 第 201 行 */
export function frag4() {
  return ((() => { document.body.click(); return 'closed'; })());
}

/** 原片段在 `probe-224-paged.mjs` 第 207 行 */
export function frag5() {
  return ((() => { const r = window.__pinia._s.get('reader'); r.setViewMode('paged'); return r.viewMode; })());
}

/** 原片段在 `probe-224-paged.mjs` 第 209 行 */
export function frag6() {
  return (window.__pinia._s.get('reader').viewMode);
}

/** 原片段在 `probe-224-paged.mjs` 第 210 行 */
export function frag7() {
  return (localStorage.getItem('yuedu-reader-view-mode:v1'));
}

/** 原片段在 `probe-224-paged.mjs` 第 221 行 */
export function frag8() {
  return ((async () => {
      try {
        const r = window.__pinia._s.get('reader');
        const st = window.__pinia._s.get('sources');
        if (!st.loaded) await st.loadMeta();
        // ★★ 用**真源 + 真搜索**（探针终于能拿到书了）：
        //   上轮卡在 openDetail 返回 detail=null，根因有二（都已实测确认）：
        //   ① openDetail(src, it) 的第二参**必须带 payload 字段**（它第一行就
        //      if (!src || !it.payload) return;）⇒ 直接传 {url:...} 会被**静默 return**。
        //   ② 它**不是 async**（内部 void loadDetail(it)）⇒ await 它等于 await 一个 undefined，
        //      必须自己轮询 detail / detailLoading。
        //   载荷从 /api/run 的 search 结果里取（it.payload），这是用户真实在走的路径。
        const src = st.sources.find(s => s.kind === 'legado' && s.state.enabled && s.state.searchEnabled)
          || st.sources.find(s => s.kind === 'demo');
        if (!src) return 'no-source';
        const resp = await fetch('/api/run', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sourceId: src.id, action: 'search', keyword: '我的' }),
        });
        const j = await resp.json();
        const items = (j && j.items) || [];
        const hit = items.find(x => x && x.kind === 'book') || items[0];
        if (!hit) return 'no-search-hit:' + (j && j.error ? j.error : '');
        r.openDetail(src.id, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
        for (let i = 0; i < 100; i += 1) {
          if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
          await new Promise(x => setTimeout(x, 300));
        }
        const toc = (r.detail && r.detail.chapters) || [];
        if (!toc.length) return 'no-toc err=' + (r.detailErr || '') + ' loading=' + r.detailLoading;
        // ★ 调**大字号**撑到多页（demo 每章只 12 段，一屏放得下 ⇒ 那样翻页是空操作）
        r.setFont(34);
        await new Promise(x => setTimeout(x, 500));
        await r.openChapter(toc[Math.min(2, toc.length - 1)]);
        for (let i = 0; i < 100 && r.contentLoading; i += 1) await new Promise(x => setTimeout(x, 300));
        return 'ok:' + ((r.chapter && r.chapter.paragraphs ? r.chapter.paragraphs.length : 0)) + '段/' + toc.length + '章';
      } catch (e) { return 'err:' + String((e && e.message) || e); }
    })());
}

/** 原片段在 `probe-224-paged.mjs` 第 282 行 */
export function frag9() {
  return ((() => {
        const body = document.querySelector('.se-body');
        if (!body) return { err: 'no .se-body' };
        const cs = getComputedStyle(body);
        const colW = body.clientWidth;
        const gap = parseFloat(cs.columnGap) || 0;
        return {
          hasPagedClass: body.classList.contains('se-paged'),
          columnWidth: cs.columnWidth,
          columnGap: cs.columnGap,
          columnFill: cs.columnFill,
          overflowX: cs.overflowX,
          overflowY: cs.overflowY,
          colW, gap,
          scrollWidth: body.scrollWidth,
          // 页数 = scrollWidth / (列宽 + 列间距) —— 与 measurePages() 同一公式
        // 页数 = scrollWidth / (列宽 + 列间距) —— 与 measurePages() 同一公式
        pageCount: Math.max(1, Math.round(body.scrollWidth / (colW + gap))),
        // ★ 标题栏可见性（用户报「切到分页后标题栏整条消失」）
        headVisible: (() => {
          const h = document.querySelector('.se-head');
          if (!h) return false;
          const r = h.getBoundingClientRect();
          return r.height > 10 && r.top >= -1;
        })(),
        panelH: (document.querySelector('.se-panel') || {}).clientHeight,
          scrollLeft: body.scrollLeft,
        };
      })());
}

/** 原片段在 `probe-224-paged.mjs` 第 328 行 */
export function frag10() {
  return ((async () => {
        const body = document.querySelector('.se-body');
        const colW = body.clientWidth, gap = parseFloat(getComputedStyle(body).columnGap) || colW;
        // 用 store 的 gotoPage 等价路径：直接点导航条「下一页」按钮
        const next = document.querySelector('[data-page-next]');
        if (!next) return { err: 'no next btn' };
        next.click();
        await new Promise(r => setTimeout(r, 700));
        const rect = body.getBoundingClientRect();
        // 找第 2 页里第一个可见的段落（判「内容在视口内」而不是只看 scrollLeft）
        const paras = [...body.querySelectorAll('.rd-content p')];
        const visible = paras.filter(p => {
          const pr = p.getBoundingClientRect();
          return pr.bottom > rect.top + 4 && pr.top < rect.bottom - 4;
        }).length;
        return {
          scrollLeft: body.scrollLeft,
          moved: body.scrollLeft > 0,
          visibleParas: visible,
          label: document.querySelector('[data-page-label]')?.textContent?.trim(),
          prevDisabled: document.querySelector('[data-page-prev]')?.disabled,
        };
      })());
}

/** 原片段在 `probe-224-paged.mjs` 第 359 行 */
export function frag11() {
  return ((async () => {
        const prev = document.querySelector('[data-page-prev]');
        prev.click();
        await new Promise(r => setTimeout(r, 700));
        return 'back';
      })());
}

/** 原片段在 `probe-224-paged.mjs` 第 365 行 */
export function frag12() {
  return ((() => {
        const prev = document.querySelector('[data-page-prev]');
        return { scrollLeft: document.querySelector('.se-body').scrollLeft, prevDisabled: prev?.disabled, label: document.querySelector('[data-page-label]')?.textContent?.trim() };
      })());
}

/** 原片段在 `probe-224-paged.mjs` 第 374 行 */
export function frag13() {
  return ((() => { const r = window.__pinia._s.get('reader'); r.setViewMode('scroll'); return r.viewMode; })());
}

/** 原片段在 `probe-224-paged.mjs` 第 376 行 */
export function frag14() {
  return ((() => {
        const body = document.querySelector('.se-body');
        const host = document.querySelector('.se-panel');
        // ★ 滚动容器是 **.se-scroll**（#230 起），不是 .se-body ——
        //   量错对象会得出「切回后不能滚」这种**假失败**（我第一版就量了 body）。
        const sc = document.querySelector('.se-scroll');
        const cs = getComputedStyle(body);
        return {
          hasPaged: body.classList.contains('se-paged'),
          hostPaged: host?.classList.contains('se-paged-host'),
          columnWidth: cs.columnWidth,
          overflowY: cs.overflowY,
          scrollLeft: body.scrollLeft,
          // 「能不能滚」看滚动容器：它的 scrollHeight 是否超过可视高度
          canScroll: !!sc && sc.scrollHeight > sc.clientHeight + 4,
          scScrollH: sc ? sc.scrollHeight : -1,
          scClientH: sc ? sc.clientHeight : -1,
          // ★ 同时确认分页的 inline 样式**全清干净**（用户截图 4 的横向滚动条就是这么来的）
          inlineLeft: (body.getAttribute('style') || '').replace(/\s+/g, ' ').trim(),
          // 标题栏必须在（用户报「切到分页后标题栏整条消失」⇒ 退不出该模式）
          headVisible: (() => {
            const h = document.querySelector('.se-head');
            if (!h) return false;
            const r = h.getBoundingClientRect();
            return r.height > 10 && r.top >= -1;
          })(),
        };
      })());
}
