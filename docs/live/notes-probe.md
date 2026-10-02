# 排查纪律：探针的三个维度与 13 条教训

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`）——**原文搬运，未删信息**。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。

## ★ 排查纪律：探针的三个维度（少一个就误判）
1. **L1 vs worker**：`probe-chain` 默认假桩=强制 L1；`WORKER=1` 才是服务端同路径。两条都要跑。
2. **进程内 vs 跨请求**：`probe-chain` 是「搜索+详情同进程、同一个 `variables`」⇒
   **验不到跨阶段变量链**（`@put`/`@get`/`java.get`/`cache`）。判据：**search 与 detail 是不是同一个 `ctx.variables`？**
   ⇒ 涉及这些的源必须用**两次独立 `/api/run`** 或**重启过的实例**验。
3. **出口那一眼**：`YUEDU_DEBUG_HTTP=1`（core 真发的 method/URL/头/体前 300 字）；字段级用 `YUEDU_DEBUG_DETAIL=1`。
4. ★ **验收必须带「防空转断言」**：只断言「目标现象消失」是假通过。例：验 CORS 收紧时，
   光测「外站拿不到 ACAO」不够（端点不存在也满足）⇒ 必须补「同一端点、白名单来源必须拿到 ACAO」。
   同类：验「切走再回来状态还在吗」**不能用 `Page.navigate`**（整页重载＝偷换成「刷新后还在吗」）⇒ 用 `location.hash`。
5. ★★ **改了 DOM 就必须回头检查「按选择器断言」的探针**：源管理把分组 `<select>` 换成共用组件后，
   探针里的 `.toolbar select[0]` **变成了「排序」下拉** —— 探针照样跑出结果，断言的是**无关控件**
   （比直接报错更危险）。**改组件/换控件前先 grep 探针里用到的选择器**。
6. **模拟「服务端不可达」不必杀进程**：CDP `Network.setBlockedURLs(['*api/user*'])` 只挡页面请求，
   服务端照常跑、探针自己仍能读写它 ⇒ 不用管端口占用/启动等待，失败时状态也干净。
7. ★ **写探针前先 grep 源码拿选择器，别凭印象写**（2026-10-01 又猜错一批：`.poster-name`/`.pc-line2` 全不存在）。
   实际：发现页 `.pcard` + `.pc-title/.pc-line2/.pc-line3`；搜索页 `.item-card` + `.body > .title/.sub/.summary`。
   **返回 0 看着像界面坏了，实际常是探针选错元素。**
8. ★ **断言必须限定被控对象**（2026-10-01）：跨源搜索 116 张卡里只有 2 张来自 demo，其余真实封面走
   `/api/proxy`（`Fetch` 域只拦 picsum）⇒ 那些卡**本来就该成功**，一视同仁地断言就得到大批「状态机没生效」的假失败。
   修法：先 `markDemoCards()` 打标记，只对该子集断言；且要补一条「切之前该子集**已有真封面**」的防空转断言。
9. ★ `evaluate(\`...\`)` 模板字符串内**注释里不许出现反引号**（如 `.cv-col-t`）⇒ 提前结束字符串，
   报 `ReferenceError: col is not defined` **指向注释行**（极具误导性）。
10. **测 demo 引擎的封面要走搜索页 `#/search?q=demo`** —— 发现页按 `s.kind==='legado'` 过滤，
    demo 是 `kind:'demo'` **永远进不去**。
    ⚠️ `YUEDU_BOOK_DIR` 要指 `data/sources/book-482`（485 个源）；写 `apps/server/sources/book-482`
    （**不存在**）只加载 2 个内置源 ⇒ 页面显示「服务在线 · 2 源」，看着像坏了。
11. **CDP `Fetch` 域能确定性测图片三分支**，不依赖外网也不靠肉眼：补 1×1 PNG（success）·
    挂住不响应（slow→loading）· `Fetch.failRequest`（fail→error）。
12. ★ **列表 key 绝不能用数组下标**：`:key="i"` 在两批数据间 key 相同 ⇒ Vue 判定「同一批节点」⇒
    只更新属性不重建 DOM ⇒ **组件实例被复用** ⇒ 旧封面残留闪现。
    统一用 `utils/list-item.ts` 的 `itemIdentity(it)`。
    配对的另一半：**浏览器换 `<img src>` 不会立即卸载旧图**（要等新图 `decode()`）⇒
    清空必须「**不挂 src**」，不是换 src；且 loading 帧**不画字**。
13. ★★ **用户报「服务离线」先证伪服务端**（2026-10-01，`#178`）：连打 20 次 `GET /api/engines` 全 200
    ⇒ 是**前端误报**，不是服务端掉线。策略真相源**只在 `utils/server-sync.ts`**：
    失败累加到 `OFFLINE_AFTER_FAILURES = 3` 才置离线，**去抖只挡失败、不挡恢复**（一次成功立刻翻回在线）；
    手动探活 `reportServerReachableNow()` 跳过去抖且**无论成败都清零计数**（否则「手动 1 次 + 心跳 2 次」凑够阈值误判）。
    ⚠️ **去抖只放一处** —— 曾在 `stores/sync.ts` 又放一套阈值，两层互相干扰。
    `PING_TIMEOUT_MS` 15s（服务端单进程 Node，忙时轻请求排队，4s 足够误杀）。
