# 2026-10-18（`#510`/`#511` 搜索页 5 个缺陷 —— 全部按 Legado 语义修）

用户实测路径：发现页 → 右侧分类条上方功能组件区 → 搜索按钮 → 关键字「夜无疆」→ 跳搜索页。
5 个问题逐条定位到代码行，无一处靠猜。

## ① 关键词变成「不选」

**真因**：`DiscoverView.onCatAction` 取关键词用的是
`Object.values(b.value.inputs).find((v) => v && v.trim())` —— 取「**任意一个有值的 input**」，
同组下拉（`select`）/开关（`toggle`）的当前项（用户看到的「不选」）被当成关键词。

**正确语义**（实测源七猫 3.9.61 的按钮 action 原文）：

```js
java.searchBook(infoMap['☃关键词:书名/作者🔖'] || '', `${source.bookSourceName}::${source.getKey()}`);
```

⇒ Legado 的惯例是「action 里**显式引用哪个控件**，就用哪个控件的值」。

**修**：优先解析 action 里的 `infoMap['<key>']` 键去 `inputs` 取值；兜底取同组第一个有值的
`text` 控件（键名口径与 `CatToolbar.inputKey` 一致：`rawLabel ?? label`）；都取不到 ⇒ 不跳转。

## ② 单源却对全部候选源发起

**真因**：跳转只传 `query: { q: kw }`，搜索页拿不到「用户要搜哪个源」⇒ 走默认聚合搜索。

**正确语义**：Legado `java.searchBook(key, sourceKey)` 的**第二参**才表示「只搜该源」；
不带第二参时语义是**跨源搜索**，不该擅自收窄。

**修**：`/getKey\s*\(\s*\)/` 命中 ⇒ 跳转带 `source: b.value.sourceId`；否则仍按跨源搜索。
搜索页 `onMounted` 读 `query.source` 写入 `pickedSourceId`（`doSearch` 已有收窄逻辑，见
`#277`），并在用户随后自己改选源时不再被 query 拽回去。

## ③ 筛单源后卡片（详情/阅读/封面）点击无响应 ★ 功能故障

**真因（契约级证据）**：

```
contract/types.ts:138  UnifiedItem = { id, kind, title, cover, subtitle, summary, tags, payload }
                       ↑ 没有 sourceId
hub.ts:1616            emit({ type: 'items', sourceId: s.id, items: r.items })
                       ↑ sourceId 只在 SSE 事件外层，不在条目上
```

单源视图的 `openRaw(it)` / `readFirst(it)` 直接读 `it.sourceId` ⇒ 拿到**空串** ⇒
`reader.openDetail('')` 什么也打不开（表观就是「点了没反应」）。
聚合视图之所以正常：`search-merge.refOf(sourceId, it)` 显式把事件上的 sid 注进了引用。

**修**：在**唯一写入点** `search.writePage` 统一补齐
`items.map((it) => it['sourceId'] ? it : { ...it, sourceId: sid })`（服务端将来若自带则以它为准）。
顺带修好单源卡片上「源名 / 耗时」的显示（它们也读 `it.sourceId`）。

## ④ 「正在搜索该源」与「正在加载下一页」同显

**真因**：两处都用同一个 `ss.busySourceIds.has(ss.viewSourceId)` 判断，首屏搜索（`flatPages` 为空）时
上方显示「正在搜索该源」、底部哨兵同时显示「正在加载下一页」。

**修**：哨兵判据加 `&& flatPages.length` —— 只有**已有数据、再拉下一页**时才叫「加载下一页」。

## ⑤ 聚合结果未按匹配度排序（`#511`）

**真因**：`aggregatePerSrc` 的排序是
`b.sources.length - a.sources.length || b.updatedAt - a.updatedAt` —— 只看「来源数 + 更新时间」，
**完全不看匹配度**。于是「只有 1 个源命中、但标题完全等于关键词」的最佳匹配，会被
「3 个源都擦边」的无关条目压到后面。

**修**：新增 `searchRelevance(title, author, keyword)`（对齐 Legado `SearchModel.getSort` 档位）：
完全相等 +1000 > 前缀 +800 > 包含 +600 > 被包含 +400；作者相等 +300 / 包含 +200；
标题与关键词长度差扣分（**封顶 99**，只做同档位微调，不跨档）。排序键改为
**匹配度 → 来源数 → 更新时间**。比较用 `normalizeTitleForDedup`（去空格/标点/集号），
避免「斗罗大陆 1」因符号落到不同档。`MergedHit` 增加 `author` 字段（引擎写在 `payload.author`）。
调用方传**已落地的搜索词**（`searchedKeyword`），不是正在输入的 `keyword`。

## 验证

1. **纯函数断言**（`.tmp-510/verify511.mts`，全部通过）：

   ```
   档位：夜无疆 1000 · 夜无疆 上部 798 · 新夜无疆传 598 · 疆无夜 0
   排序：4 组结果里「夜无疆」（仅 1 源）排第一、「夜无疆 番外」第二
   反向对照：不传 keyword ⇒ 退回旧口径（来源数优先，2 源擦边条目居首）⇒ 证明改动只影响匹配度
   ```

2. **契约级证据**：`UnifiedItem` 无 `sourceId` + `hub.ts` 只在事件外层带 sid（见 ③）。
3. `vue-tsc --noEmit` 通过；`pnpm --filter @yuedu/web build` 成功（dist 已重建）。

⚠️ **未做真机点击验证**：验证当天七猫 API 对连续请求限流（`search` 返回 0 并弹
「严禁倒卖」toast），无法构造「有结果的单源列表」去点卡片。修复点是有明确契约证据的
唯一写入点，请用户重启后按「搜索 → 点单源 › 详情/阅读」实测确认。
