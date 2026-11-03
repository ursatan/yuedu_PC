# 排查纪律：探针的三个维度 + 通用教训 + 页面片段外置（D8-B）

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 拆出（`#213`），2026-10-06（`#263`）再按「通用 / UI」二分册：
> **本文 = 纪律总纲 + 通用教训 + 页面片段外置**；**浏览器 UI 专案**见 [`notes-probe-ui.md`](notes-probe-ui.md)。
> 全文快照 → `../archive/notes-probe-full-20261006.md`（`#263` 压缩掉的论证都在里面）。
> ⚠️ 条目编号已按 `#263` 分册**重排**（对照快照文件）。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。

## ★ 探针的三个维度（少一个就误判）

1. **L1 vs worker**：`probe-chain` 默认假桩=强制 L1；`WORKER=1` 才是服务端同路径。两条都要跑。
2. **进程内 vs 跨请求**：`probe-chain` 是「搜索+详情同进程、同一个 `variables`」⇒ **验不到跨阶段变量链**
   （`@put`/`@get`/`java.get`/`cache`）。判据：**search 与 detail 是不是同一个 `ctx.variables`？**
   ⇒ 涉及这些的源必须用**两次独立 `/api/run`** 或**重启过的实例**验。
3. **出口那一眼**：`YUEDU_DEBUG_HTTP=1`（core 真发的 method/URL/头/体前 300 字）；字段级用 `YUEDU_DEBUG_DETAIL=1`。
4. ★ **验收必须带「防空转断言」**：只断言「目标现象消失」是假通过。例：验 CORS 收紧时，光测「外站拿不到
   ACAO」不够（端点不存在也满足）⇒ 必须补「同一端点、白名单来源必须拿到 ACAO」。同类：验「切走再回来
   状态还在吗」**不能用 `Page.navigate`**（整页重载＝偷换成「刷新后还在吗」）⇒ 用 `location.hash`。
5. ★★ **改了 DOM 就必须回头检查「按选择器断言」的探针**：源管理把分组 `<select>` 换成共用组件后，探针里的
   `.toolbar select[0]` **变成了「排序」下拉** —— 探针照样跑出结果，断言的是**无关控件**（比直接报错更危险）。
   **改组件 / 换控件前先 grep 探针里用到的选择器。**

## 通用教训（与界面无关的那些）

6. **模拟「服务端不可达」不必杀进程**：CDP `Network.setBlockedURLs(['*api/user*'])` 只挡页面请求，服务端
   照常跑、探针自己仍能读写它 ⇒ 不用管端口占用 / 启动等待，失败时状态也干净。
7. ★ **写探针前先 grep 源码拿选择器，别凭印象写**（2026-10-01 又猜错一批：`.poster-name`/`.pc-line2` 全不存在）。
   **返回 0 看着像界面坏了，实际常是探针选错元素。**
8. ★ **断言必须限定被控对象**（2026-10-01）：跨源搜索 116 张卡里只有 2 张来自 demo，其余真实封面走
   `/api/proxy` ⇒ 那些卡**本来就该成功**，一视同仁地断言就得到大批假失败。修法：先 `markDemoCards()`
   打标记、只对该子集断言；且补「切之前该子集**已有真封面**」的防空转断言。
9. ★ `evaluate(\`...\`)` 模板字符串内**注释里不许出现反引号**（如 `.cv-col-t`）⇒ 提前结束字符串，报
   `ReferenceError: col is not defined` **指向注释行**（极具误导性）。根治见下面的 §D8-B。
10. **测 demo 引擎的封面要走搜索页 `#/search?q=demo`** —— 发现页按 `s.kind==='legado'` 过滤，demo 是
    `kind:'demo'` **永远进不去**。⚠️ `#651` 起源从 `data/yuedu.db` 读（`YUEDU_BOOK_DIR`/`YUEDU_CMS_DIR` 已退役）；
    写不存在的路径只加载 2 个内置源 ⇒ 页面显示「服务在线 · 2 源」，看着像坏了。
11. **CDP `Fetch` 域能确定性测图片三分支**，不依赖外网也不靠肉眼：补 1×1 PNG（success）· 挂住不响应
    （slow→loading）· `Fetch.failRequest`（fail→error）。
12. ★ **列表 key 绝不能用数组下标**：`:key="i"` 在两批数据间 key 相同 ⇒ Vue 判定「同一批节点」⇒
    只更新属性不重建 DOM ⇒ **组件实例被复用** ⇒ 旧封面残留闪现。统一用 `utils/list-item.ts` 的
    `itemIdentity(it)`。配对：**浏览器换 `<img src>` 不会立即卸载旧图**（要等新图 `decode()`）⇒
    清空必须「**不挂 src**」；且 loading 帧**不画字**。
13. ★★ **用户报「服务离线」先证伪服务端**（`#178`，2026-10-01）：连打 20 次 `GET /api/engines` 全 200
    ⇒ 是**前端误报**，不是服务端掉线。策略真相源**只在 `utils/server-sync.ts`**：失败累加到
    `OFFLINE_AFTER_FAILURES = 3` 才置离线，**去抖只挡失败、不挡恢复**（一次成功立刻翻回在线）；手动探活
    `reportServerReachableNow()` 跳过去抖且**无论成败都清零计数**。
    ⚠️ **去抖只放一处** —— 曾在 `stores/sync.ts` 又放一套阈值，两层互相干扰。`PING_TIMEOUT_MS` 15s。

---

## §D8-B 页面片段外置（`D8`=B，2026-10-06 交付 `d25f425`）

**用户拍板 `D8`=B**：把内联在模板字符串里的页面侧 JS 片段**外置成真实 `.js` 文件**，根治第 9 条那个坑
（本仓累计踩 7 次）。**实现形态**（不要自己另发明一套）：

- 页面片段写进 `scripts/pages/<探针名>.mjs`，每个片段是一个**真函数**：
  `export function fragX(a0, a1) { return ((() => { … })()); }` —— 反引号在普通注释里合法、编辑器按 JS
  高亮、`node --check` 天然覆盖。
- 探针侧只写 `evalJs(pageSrc(PG.fragX, 实参…))`；`scripts/_page.mjs` 的 `pageSrc(fn, ...args)` =
  `'(' + fn.toString() + ')(' + args.map(JSON.stringify).join(', ') + ')'`。
- `scripts/check-script-syntax.mjs` **加了一条判据**：「`evalJs(...)` 的第一个实参不许是模板字符串」
  ⇒ 以后想退回内联写法会被预检直接拦下。

### 迁移期踩的三个坑（都是**语义**级别的，不是语法）

14. ★★★ **`${expr}` 提成参数不会丢闭包，但「双重编码」会**：旧写法 `` `${JSON.stringify(srcId)}` ``
    求值后**已经是一层 JSON**；改成 `pageSrc(PG.frag, JSON.stringify(srcId))` 时 `pageSrc` **内部又
    `JSON.stringify` 一次** ⇒ 页面收到 `"\"demo\""`。**实参必须是裸值 `srcId`**（剥掉一层）。反过来：
    **裸插值必须数字化**（`pageSrc` 对**字符串**会加一对引号、对**数字**不会）⇒ 白名单
    `NUMERIC_BARE = {RID, i, from, to, para, index, d4a}` 这类裸插值直接传数字。
15. ★★★ **必须用 cooked 文本，不能用原文（最难发现的一条）**：旧写法的模板串是**先被求值再发给页面**的
    ⇒ 源码里写 `\\n`、页面实际拿到 `\n`。新写法是真 JS 源码、`fn.toString()` **原样取回** ⇒ 若照抄「原文」，
    页面里就变成 `split('\\n')`，**语义直接变了**（不报错、只是结果不对）。⇒ 一律取求值后的文本：
    `a0.head.text` / `sp.literal.text`（`NoSubstitutionTemplateLiteral.text` 本就是 cooked）。
    ⚠️ TS 模板节点区间：`head` 原文 = `` `X${ ``；`templateSpans[i].literal` 原文 = `` }Y${ ``
    （**插值 i 之后**的文本）；最后一段 = `` }Z` ``。**核对必须逐字节重建整条模板比对**（我曾把边界写反过）。
16. ★★ **`pageSrc` 只序列化「被调用的那一个函数」**（`fn.toString()`）⇒ 模块级辅助函数、`const` 常量
    **都不会跟着过去**，页面里会 `ReferenceError` ⇒ 辅助逻辑**必须内联进函数体**。
