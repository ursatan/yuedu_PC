/**
 * `#208` ⑤ UI 集成探针的**页面片段**（`D8`=B 外置形态）。
 *
 * 契约：每个 `export function fragX(...)` 都返回一个**可序列化的值**（对象/字符串/布尔），
 * 由 `scripts/probe-208-ui.mjs` 用 `evalJs(pageSrc(PG.fragX, ...args))` 调用。
 * 这里写的是**真 JS 源码**（可以正常用反引号/注释），不再受「模板串里写反引号」那类坑约束。
 *
 * ⚠️ 别把 `document.querySelector` 的结果直接返回（DOM 节点不能序列化）—— 一律取字段。
 */

/** 点设置页左栏的某个分区（按显示名找）。返回 'ok' / 'no-item' */
export function fragOpenSection(a0) {
  return ((() => {
    const it = [...document.querySelectorAll('.settings-nav-item')]
      .find((e) => (e.textContent || '').trim() === a0);
    if (!it) return 'no-item';
    it.click();
    return 'ok';
  })());
}

/** 点选择器命中的第一个元素。返回 'ok' / 'no-el' */
export function fragClick(a0) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return 'no-el';
    el.click();
    return 'ok';
  })());
}

/** 选择器是否存在 */
export function fragExists(a0) {
  return document.querySelector(a0) !== null;
}

/** 选择器的 textContent（折叠空白、截断） */
export function fragText(a0) {
  return ((() => {
    const el = document.querySelector(a0);
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300) : '';
  })());
}

/**
 * 设置页「数据备份」分区里 WebDAV 区块的状态快照。
 * `plannedTag` 专门钉「规划中」占位标签**已消失**（本轮交付的核心可见变化）。
 * ⚠️ 只扫 `.settings-content .tag`，否则会把别的分区的 tag 也算进来。
 */
export function fragWdState() {
  return ((() => {
    const q = (s) => document.querySelector(s);
    const rep = q('[data-wd-report]');
    const stats = [...document.querySelectorAll('[data-wd-report] .wd-stat')]
      .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim());
    return {
      hasBlock: !!q('[data-wd-block]'),
      plannedTag: [...document.querySelectorAll('.settings-content .tag')]
        .some((t) => (t.textContent || '').trim() === '规划中'),
      testDisabled: q('[data-wd-test]') ? q('[data-wd-test]').disabled : null,
      saveDisabled: q('[data-wd-save]') ? q('[data-wd-save]').disabled : null,
      syncDisabled: q('[data-wd-sync]') ? q('[data-wd-sync]').disabled : null,
      pullDisabled: q('[data-wd-pull]') ? q('[data-wd-pull]').disabled : null,
      delDisabled: q('[data-wd-del]') ? q('[data-wd-del]').disabled : null,
      passPlaceholder: q('[data-wd-pass]') ? q('[data-wd-pass]').placeholder : '',
      msg: q('[data-wd-msg]') ? (q('[data-wd-msg]').textContent || '').trim() : '',
      msgClass: q('[data-wd-msg]') ? q('[data-wd-msg]').className : '',
      report: rep ? (rep.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : '',
      reportStats: stats,
    };
  })());
}

/** 填 WebDAV 表单（v-model 靠 input 事件，必须显式派发） */
export function fragFillWd(a0) {
  return ((() => {
    const set = (sel, val) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };
    return {
      url: set('[data-wd-url]', a0.url),
      user: set('[data-wd-user]', a0.username),
      pass: set('[data-wd-pass]', a0.password),
      dir: set('[data-wd-dir]', a0.dir || ''),
    };
  })());
}

/** 云端备份列表内容 */
export function fragBkList() {
  return ((() => {
    const items = [...document.querySelectorAll('[data-wd-backup-list-body] .bk-item')];
    return items.map((b) => {
      const name = b.querySelector('b');
      const sub = b.querySelector('span');
      const btn = b.querySelector('button');
      return {
        name: name ? (name.textContent || '').trim() : '',
        sub: sub ? (sub.textContent || '').trim() : '',
        btn: btn ? (btn.textContent || '').trim() : '',
      };
    });
  })());
}

/** 「源分享」分区状态快照 */
export function fragDlState() {
  return ((() => {
    const q = (s) => document.querySelector(s);
    const cur = q('[data-dl-current]');
    const msg = q('[data-dl-msg]');
    const tr = q('[data-dl-test-result]');
    const reset = q('[data-dl-reset]');
    const save = q('[data-dl-save]');
    return {
      hasCur: !!cur,
      curText: cur ? (cur.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : '',
      chips: [...document.querySelectorAll('[data-dl-defaults] .chip')].map((c) => (c.textContent || '').trim()),
      msg: msg ? (msg.textContent || '').trim() : '',
      msgClass: msg ? msg.className : '',
      testResult: tr ? (tr.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 400) : '',
      resetDisabled: reset ? reset.disabled : null,
      saveDisabled: save ? save.disabled : null,
    };
  })());
}

/** 往某个 textarea 里塞文本（v-model 靠 input 事件） */
export function fragSetTextarea(a0, a1) {
  return ((() => {
    const el = document.querySelector(a0);
    if (!el) return 'no-el';
    el.value = a1;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })());
}

/**
 * 找源管理某一行（按行内文本）的 ⋯ 按钮，**返回它在视口坐标里的中心点**（不点）。
 *
 * ★★ 为什么必须滚进视口：`getBoundingClientRect()` 给的是**视口坐标**，而表格里有 502 行
 * ⇒ 靠后的行 `top` 会是 9000+。真实鼠标事件（`Input.dispatchMouseEvent`）用的也是视口坐标，
 * 点在视口外等于没点（本轮实测：坐标 `y=9313`，菜单当然打不开）。
 *
 * ★★★ 为什么**不能**用 `window.scrollBy`：本仓 `theme.css` 有 `body { overflow: hidden }`
 * （`#190` 文档层禁滚），页面滚动**全部**由 `MainLayout.vue` 的 `el-main.omni-content`
 * （`overflow:auto; height:calc(100vh-52px)`）承担 ⇒ **文档层根本不动**，`window.scrollBy`
 * 是**恒 no-op**（本轮实测：滚了之后 `top` 依旧是 9313，看着像「修复没生效」）。
 * 正解 = `el.scrollIntoView()`：它会把**所有可滚祖先**（含这种内层滚动容器）一起滚到位。
 *
 * ★ 为什么不在这里 `el.click()`：合成 click 会冒泡到 `document`，而 `SourceManagerView`
 * 的 `onDocClickForOps` 正是把 `opsMenuFor` 置空的 ⇒ 菜单开完立刻被收起。
 * 与 `probe-282` 同一条约定：**浮层一律用真实鼠标事件验**。
 * ⚠️ 辅助逻辑必须**写在函数体内**：`pageSrc` 只序列化被调用的那一个函数（`fn.toString()`），
 * 模块级的辅助函数不会跟着过去 ⇒ 页面里会 `ReferenceError`。
 */
export function fragOpsOpen(a0) {
  return ((() => {
    const row = [...document.querySelectorAll('tbody tr')].find((r) => (r.textContent || '').includes(a0));
    if (!row) return 'no-row';
    const more = [...row.querySelectorAll('td:last-child button')].find((b) => (b.textContent || '').trim() === '⋯');
    if (!more) return 'no-more';
    if (!more.getBoundingClientRect().width) return 'zero-size';
    more.scrollIntoView({ block: 'center', inline: 'center' });
    const r = more.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) return 'offscreen';
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })());
}

/**
 * 强制重取源列表（`loadMeta(true)`）。
 *
 * ★★ **必须做**：前端源 store 是应用启动时 `loadMeta()` 拉的那一份（**已缓存**），
 * 而探针是用 `/api/sources/import` **直接打服务端**导入的 ⇒ 不强制重取的话
 * 服务端有 502 条、界面上只有 501 条，表格里**根本没有这一行**。
 * 本轮实测：诊断打出来 `rowCount:501 / bodyText:false`（整个 DOM 里都没有那个源名）
 * —— 症状看起来像「⋯ 菜单坏了」，真因只是 store 没刷新（`probe-292` 踩过同一个坑）。
 */
export function fragRefreshSources() {
  return ((async () => {
    const st = window.__pinia._s.get('sources');
    await st.loadMeta(true);
    return st.sources.length;
  })());
}

/** 诊断：源管理表格当前到底渲染了什么（找行失败时打出来，别靠猜） */
export function fragRowsDiag(a0) {
  return ((() => {
    const rows = [...document.querySelectorAll('tbody tr')];
    const hit = rows.find((r) => (r.textContent || '').includes(a0));
    return {
      rowCount: rows.length,
      firstRows: rows.slice(0, 3).map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60)),
      hitIndex: hit ? rows.indexOf(hit) : -1,
      hitCells: hit ? [...hit.querySelectorAll('td')].length : 0,
      hitOps: hit ? [...hit.querySelectorAll('td:last-child button')].map((b) => (b.textContent || '').trim()) : [],
      bodyText: (document.body.textContent || '').includes(a0),
      tables: document.querySelectorAll('table').length,
      emptyTip: (document.querySelector('.empty') || {}).textContent || '',
    };
  })());
}

/** 读当前展开的 ⋯ 菜单项 */
export function fragOpsItems() {
  return ((() => {
    const menu = document.querySelector('.src-ops-menu');
    if (!menu) return { exists: false, items: [] };
    return { exists: true, items: [...menu.querySelectorAll('button')].map((b) => (b.textContent || '').trim()) };
  })());
}

/** 找 ⋯ 菜单里含某文本的项，**返回屏幕坐标**（不点，理由同 `fragOpsOpen`；辅助逻辑同样内联） */
export function fragOpsClick(a0) {
  return ((() => {
    const menu = document.querySelector('.src-ops-menu');
    if (!menu) return 'no-menu';
    const b = [...menu.querySelectorAll('button')].find((x) => (x.textContent || '').includes(a0));
    if (!b) return 'no-item';
    b.scrollIntoView({ block: 'center', inline: 'center' });
    const r = b.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) return 'offscreen';
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })());
}

/** 口令导入对话框状态 */
export function fragPpState() {
  return ((() => {
    const q = (s) => document.querySelector(s);
    const one = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');
    const dec = q('[data-pp-decoded]');
    const bad = q('[data-pp-decodefail]');
    const uns = q('[data-pp-unsupported]');
    const pv = q('[data-pp-preview]');
    const imp = q('[data-pp-import]');
    const fb = q('[data-pp-fetch]');
    const stat = (t) => {
      const m = new RegExp(t + '\\s*(\\d+)').exec(one(pv));
      return m ? Number(m[1]) : -1;
    };
    return {
      open: !!q('[data-pp-input]'),
      decoded: one(dec).slice(0, 300),
      decodeFail: one(bad).slice(0, 200),
      unsupported: one(uns).slice(0, 200),
      previewText: one(pv).slice(0, 300),
      valid: stat('新增'),
      duplicates: stat('重复'),
      importDisabled: imp ? imp.disabled : null,
      importLabel: imp ? (imp.textContent || '').trim() : '',
      fetchDisabled: fb ? fb.disabled : null,
    };
  })());
}

/** 分享口令对话框状态 */
export function fragShareState() {
  return ((() => {
    const q = (s) => document.querySelector(s);
    const one = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');
    const ta = q('[data-share-passphrase]');
    return {
      open: !!document.querySelector('.dlg-head b'),
      ok: one(q('[data-share-ok]')),
      fail: one(q('.fail-bar')),
      passphrase: ta ? ta.value : '',
      url: one(q('[data-share-url]')),
      hint: one(q('.dlg-body .hint')),
    };
  })());
}
