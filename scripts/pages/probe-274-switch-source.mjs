/**
 * `probe-274-switch-source.mjs` 的**页面片段**（`D8` 方案 B：外置成真实 JS，不再写进模板字符串）。
 *
 * 这些函数跑在**页面**里（探针通过 CDP `Runtime.evaluate` 求值），
 * 因此只能依赖参数与页面全局 —— 不要引用本目录以外的变量。
 * 好处：注释里可以随便写反引号，`node --check` 与编辑器都按普通 JS 处理。
 */

/** 原片段在 `probe-274-switch-source.mjs` 第 137 行 */
export function frag() {
  return ((async () => {
      const r = window.__pinia._s.get('reader');
      const list = await (await fetch('/api/sources?kind=demo')).json();
      const srcId = list.sources[0].id;
      const resp = await fetch('/api/run', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sourceId: srcId, action: 'search', keyword: 'x' }) });
      const hit = ((await resp.json()).items || [])[0];
      r.openDetail(srcId, { title: hit.title, cover: hit.cover, payload: hit.payload || hit });
      for (let i = 0; i < 60; i += 1) { if (!r.detailLoading && r.detail && r.detail.chapters && r.detail.chapters.length) break; await new Promise((x) => setTimeout(x, 300)); }
      const toc = r.detail.chapters || [];
      if (!r.inCurrentShelf) r.addToShelf();
      await new Promise((x) => setTimeout(x, 400));
      await r.openChapter(toc[2]); // 第 3 章
      for (let i = 0; i < 80 && r.contentLoading; i += 1) await new Promise((x) => setTimeout(x, 300));
      return { ch: r.chapter && r.chapter.title, shelf: r.shelf.length, srcId };
    })());
}

/** 原片段在 `probe-274-switch-source.mjs` 第 155 行 */
export function frag2() {
  return (window.__pinia._s.get('reader').currentKey);
}

/** 原片段在 `probe-274-switch-source.mjs` 第 159 行 */
export function frag3() {
  return ((async () => {
      const more = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('更多'));
      if (!more) return 'no-more';
      more.click();
      await new Promise((x) => setTimeout(x, 500));
      const it = document.querySelector('[data-more="switch"]');
      if (!it) return 'no-item';
      it.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-274-switch-source.mjs` 第 170 行 */
export function frag4() {
  return ((() => {
      const mask = document.querySelector('.mask .dlg');
      if (!mask) return null;
      // ★ 必须等 loading 结束再取数（第一次轮询时往往还在转 —— waitFor 拿到 truthy 就返回）
      if (mask.textContent.includes('正在跨源搜索')) return null;
      const btns = [...mask.querySelectorAll('.sw-refs button')];
      const cur = btns.filter((x) => x.disabled);
      const other = btns.filter((x) => !x.disabled);
      return { cur: cur.length, other: other.length, curText: cur[0] && cur[0].textContent };
    })());
}

/** 原片段在 `probe-274-switch-source.mjs` 第 184 行 */
export function frag5() {
  return ((() => {
      const mask = document.querySelector('.mask .dlg');
      if (!mask) return 'no-dlg';
      const other = [...mask.querySelectorAll('.sw-refs button')].find((x) => !x.disabled);
      if (!other) return 'no-other';
      other.click();
      return 'ok';
    })());
}

/** 原片段在 `probe-274-switch-source.mjs` 第 193 行 */
export function frag6() {
  return ((() => {
        const r = window.__pinia._s.get('reader');
        if (r.detailLoading || r.contentLoading) return null;
        return { ch: r.chapter && r.chapter.title, src: r.sourceId, shelf: r.shelf.length,
                 keys: r.shelf.map((b) => String(b.key).slice(0, 10)) };
      })());
}

/** 原片段在 `probe-274-switch-source.mjs` 第 204 行 */
export function frag7(a0) {
  return ((() => {
      const r = window.__pinia._s.get('reader');
      const old0 = r.shelf.find((b) => b.key === a0);
      return { oldKept: !!old0, oldGroup: old0 ? old0.group : null };
    })());
}

/** 原片段在 `probe-274-switch-source.mjs` 第 213 行 */
export function frag8() {
  return (!!window.__pinia && !!window.__pinia._s.get('search'));
}

/** 原片段在 `probe-274-switch-source.mjs` 第 215 行 */
export function frag9() {
  return ((() => {
      const ss = window.__pinia._s.get('search');
      return { keyword: ss.keyword, cand: ss.candidates.length, merged: ss.mergedHits.length, searching: ss.searching };
    })());
}
