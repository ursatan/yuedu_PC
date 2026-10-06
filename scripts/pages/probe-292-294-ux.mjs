/**
 * `probe-292-294-ux.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-292-294-ux.mjs` 第 159 行 */
export function frag(a0) {
  return ((() => {
    const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === a0);
    if (!row) return 'no-row';
    const dots = row.querySelector('td.src-ops button[title="更多操作"]');
    if (!dots) return 'no-dots';
    dots.click();
    return 'opened';
  })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 169 行 */
export function frag2(a0, a1) {
  return ((() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === a0);
      const menu = row && row.querySelector('.src-ops-menu');
      if (!menu) return 'no-menu';
      const items = [...menu.querySelectorAll('.src-ops-mi')];
      const hit = items.find((x) => (x.textContent || '').includes(a1));
      if (!hit) return 'no-item:' + items.map((x) => (x.textContent || '').trim()).join('|');
      hit.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 279 行 */
export function frag3() {
  return ((async () => {
      const st = window.__pinia._s.get('sources');
      await st.loadMeta(true);
      return st.sources.filter((s) => s.hasSearch === false).length;
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 294 行 */
export function frag4() {
  return ((() => {
      const el = document.querySelector('.mask .ss-bar .kw');
      if (!el) return 'no-kw';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, '封面');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 302 行 */
export function frag5() {
  return ((() => { const b = document.querySelector('.mask .ss-bar .btn.primary'); if (b) b.click(); return 'ok'; })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 303 行 */
export function frag6() {
  return ((() => {
      if (!document.querySelectorAll('.mask .pcard').length) return null;
      const el = document.querySelector('.mask .pcard .poster');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        cls: el.className,
        size: cs.backgroundSize, pos: cs.backgroundPosition,
        w: Math.round(r.width), h: Math.round(r.height),
        cards: document.querySelectorAll('.mask .pcard').length,
      };
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 326 行 */
export function frag7() {
  return ((async () => {
      // 关掉当前浮层，重开（走源管理 ⋯）
      const closeBtn = [...document.querySelectorAll('.mask .dlg-head button')].find((x) => (x.textContent || '').includes('✕'));
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 300));
      return window.__sg.aborts;
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 337 行 */
export function frag8() {
  return ((() => {
      const el = document.querySelector('.mask .ss-bar .kw');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, '慢搜');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.mask .ss-bar .btn.primary').click();
      return 'ok';
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 346 行 */
export function frag9() {
  return ((async () => {
      const closeBtn = [...document.querySelectorAll('.mask .dlg-head button')].find((x) => (x.textContent || '').includes('✕'));
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 200));
      return window.__sg.aborts;
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 358 行 */
export function frag10() {
  return ((() => ({
      cards: document.querySelectorAll('.mask .pcard').length,
      idle: [...document.querySelectorAll('.mask .dlg-body .hint')].map((h) => h.textContent.trim()).join('|'),
    }))());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 365 行 */
export function frag11() {
  return ((async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      const el = document.querySelector('.mask .ss-bar .kw');
      setter.call(el, 'AAA');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.mask .ss-bar .btn.primary').click();
      await new Promise((r) => setTimeout(r, 300));
      const busyBtn = document.querySelector('.mask .ss-bar .btn.primary');
      const busy = { disabled: busyBtn.disabled, label: (busyBtn.textContent || '').trim() };
      setter.call(el, 'BBB');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.mask .ss-bar .btn.primary').click();
      await new Promise((r) => setTimeout(r, 2200));
      return {
        // ⚠️ 只数**第 1 页**的请求：loadNext（不足一屏自动续载）会用同一个关键词
        //   再打一次 /api/aggregate/search（第 2 页），桩也会记进去 —— 数全部的话
        //   拿到的是 ["AAA","BBB","BBB"]，「用户点了几次搜索」就判错了。
        //   ★ 本行以上**绝不能出现反引号**：外层是模板字符串，反引号会把它提前终止（本文件已踩 3 次）。
        keywords: window.__sg.reqs.filter(function (r) { return r.page === 1; }).slice(-2).map(function (r) { return r.kw; }),
        allReqs: window.__sg.reqs,
        aborts: window.__sg.aborts,
        busy,
        titles: [...document.querySelectorAll('.mask .pc-title')].map((x) => (x.textContent || '').trim()),
      };
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 400 行 */
export function frag12() {
  return ((async () => {
      const closeBtn = [...document.querySelectorAll('.mask .dlg-head button')].find((x) => (x.textContent || '').includes('✕'));
      if (closeBtn) closeBtn.click();
      await new Promise((r) => setTimeout(r, 300));
      return 'ok';
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 410 行 */
export function frag13() {
  return ((() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === 'demo');
      if (!row) return null;
      const btns = [...row.querySelectorAll('td.src-ops > button')];
      return { n: btns.length, titles: btns.map((b) => b.title || (b.textContent || '').trim()) };
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 417 行 */
export function frag14() {
  return ((() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === 'demo');
      row.querySelector('td.src-ops button[title="更多操作"]').click();
      return 'ok';
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 423 行 */
export function frag15() {
  return ((() => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === 'demo');
      const items = [...(row.querySelector('.src-ops-menu') || { querySelectorAll: () => [] }).querySelectorAll('.src-ops-mi')].map((x) => (x.textContent || '').trim());
      return items;
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 429 行 */
export function frag16() {
  return ((() => { const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === 'demo'); row.querySelector('td.src-ops button[title="更多操作"]').click(); return 'ok'; })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 438 行 */
export function frag17(a0) {
  return ((() => {
        const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === a0);
        if (!row) return 'no-row';
        const sw = row.children[5].querySelector('.switch');
        if (!sw) return 'no-switch';
        const before = sw.className;
        sw.click();
        return { cls: before, off: sw.className.includes('off') };
      })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 457 行 */
export function frag18(a0) {
  return ((() => { const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === a0); if (row) row.querySelector('td.src-ops button[title="更多操作"]').click(); return 'ok'; })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 461 行 */
export function frag19() {
  return ((async () => {
      const row = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === 'demo');
      const sw = row.children[5].querySelector('.switch');
      const before = sw.className.includes('on');
      sw.click();
      await new Promise((r) => setTimeout(r, 700));
      const row2 = [...document.querySelectorAll('.tbl tbody tr')].find((tr) => (tr.title || '').split('\n').pop() === 'demo');
      const after = row2.children[5].querySelector('.switch').className.includes('on');
      row2.children[5].querySelector('.switch').click(); // 还原
      await new Promise((r) => setTimeout(r, 700));
      return { before, after };
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 478 行 */
export function frag20() {
  return ((async () => {
      const disc = window.__pinia._s.get('discover');
      const stx = window.__pinia._s.get('sources');
      const legado = stx.sources.filter((s) => s.kind === 'legado');
      const can = legado.find((s) => s.hasSearch !== false);
      const cant = legado.find((s) => s.hasSearch === false);
      const probe = async (id) => {
        disc.buckets['legado'].sourceId = id;
        await new Promise((r) => setTimeout(r, 400));
        const head = document.querySelector('.right-head');
        return !!(head && [...head.querySelectorAll('button')].some((x) => (x.textContent || '').includes('搜索')));
      };
      const withCan = can ? await probe(can.id) : null;
      const withCant = cant ? await probe(cant.id) : null;
      return { canId: can && can.id, cantId: cant && cant.id, withCan, withCant };
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 501 行 */
export function frag21() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const list = await (await fetch('/api/sources?kind=demo')).json();
      const srcId = list.sources && list.sources[0] && list.sources[0].id;
      const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
      const hit = ((await resp.json()).items || [])[0];
      if (!hit) return { err: 'no-hit' };
      // ① 详情 → 加书架
      r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
      for (let i = 0; i < 80; i += 1) {
        if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break;
        await new Promise((x) => setTimeout(x, 250));
      }
      const toc = (r.detail && r.detail.chapters) || [];
      if (toc.length < 10) return { err: 'toc-too-short', n: toc.length };
      if (!r.inCurrentShelf) r.addToShelf();
      await new Promise((x) => setTimeout(x, 500));
      // ② 读第 26 章（下标 25）⇒ 产生进度
      const target = 25;
      await r.openChapter(toc[target]);
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 250));
      const readIdx = r.chapterIdx;
      // ③ 关闭，改走「详情」路径（read:false）
      const key = r.currentKey;
      r.close();
      await new Promise((x) => setTimeout(x, 400));
      const b = r.shelf.find((x) => x.key === key);
      if (!b) return { err: 'no-shelf-book' };
      await r.openShelfBook(b, { read: false });
      for (let i = 0; i < 80 && r.detailLoading; i += 1) await new Promise((x) => setTimeout(x, 250));
      await new Promise((x) => setTimeout(x, 500));
      const cur = document.querySelector('.rd-toc .rd-ch.is-cur');
      const tocEl = document.querySelector('.rd-toc');
      const cr = cur && cur.getBoundingClientRect();
      const lr = tocEl && tocEl.getBoundingClientRect();
      const allCh = [...document.querySelectorAll('.rd-toc .rd-ch')];
      /**
       * ★ 防空转（这条是本轮吃过的亏换来的）：把进度章改成 28 再还原，看高亮跟不跟着动。
       *
       * 为什么必须有：#294 第一版把模板表达式搬进 script setup 的函数时漏了 .value
       * （模板会自动解包 ref，脚本里不会）⇒ isAudio 这个 ComputedRef **恒为真** ⇒
       * 所有章节都落进音频分支 ⇒ 一章都不高亮。当时「上次读到哪章」这个数字是对的
       * （lastReadIdx=25），只断言数字会**全绿通过**，而界面上一个选中态都没有 ——
       * 静默改值能跟着动，才证明这条绑定真的活着。
       * ★ 本段注释里不能出现反引号：外层就是模板字符串（本文件已因此炸过 3 次）。
       */
      const r2 = window.__pinia._s.get('reader');
      const before = (allCh[25] && allCh[25].className) || null;
      r2.lastReadIdx = 28;
      await new Promise((x) => setTimeout(x, 350));
      const at28 = [...document.querySelectorAll('.rd-ch.is-cur')].map((x) => (x.textContent || '').trim());
      r2.lastReadIdx = 25;
      await new Promise((x) => setTimeout(x, 350));
      const back = [...document.querySelectorAll('.rd-ch.is-cur')].map((x) => (x.textContent || '').trim());
      return {
        readIdx, lastReadIdx: r.lastReadIdx, chapterIdx: r.chapterIdx, hasChapter: !!r.chapter,
        targetTitle: (toc[target] && toc[target].title) || '',
        curText: cur ? (cur.textContent || '').trim() : null,
        inside: !!(cr && lr && cr.top >= lr.top - 1 && cr.bottom <= lr.bottom + 1),
        tocH: lr ? Math.round(lr.height) : 0, tocScrollH: tocEl ? tocEl.scrollHeight : 0,
        live: { before, at28, back },
      };
    })());
}

/** 原片段在 `probe-292-294-ux.mjs` 第 580 行 */
export function frag22() {
  return ((async () => {
      const style = document.createElement('style');
      style.id = 'probe-toc-shrink';
      style.textContent = '.rd-toc { max-height: 110px !important; }';
      document.head.appendChild(style);
      const r = window.__pinia._s.get('reader');
      const key = r.currentKey;
      const b = r.shelf.find((x) => x.key === key);
      r.close();
      await new Promise((x) => setTimeout(x, 300));
      await r.openShelfBook(b, { read: false });
      for (let i = 0; i < 80 && r.detailLoading; i += 1) await new Promise((x) => setTimeout(x, 250));
      await new Promise((x) => setTimeout(x, 600));
      const tocEl = document.querySelector('.rd-toc');
      const cur = tocEl && tocEl.querySelector('.rd-ch.is-cur');
      const cr = cur && cur.getBoundingClientRect();
      const lr = tocEl && tocEl.getBoundingClientRect();
      const out = {
        scrollTop: tocEl ? Math.round(tocEl.scrollTop) : -1,
        tocH: lr ? Math.round(lr.height) : 0, scrollH: tocEl ? tocEl.scrollHeight : 0,
        inside: !!(cr && lr && cr.top >= lr.top - 1 && cr.bottom <= lr.bottom + 1),
      };
      style.remove();
      return out;
    })());
}
