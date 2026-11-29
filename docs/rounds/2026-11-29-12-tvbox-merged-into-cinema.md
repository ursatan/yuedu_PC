# 2026-11-29-12 · #891 TVBox 源融进「影院」页

> 用户拍板：**融进影院页**，不另开独立浏览入口。
> 源管理里的 `TvBoxBrowseDialog` 保留，但定位降级为「单源体检」。

---

## 1. 为什么是影院而不是独立页

1. **心智一致**：TVBox 本质是影视源，用户点「影院」就期望看到它；
2. **形态天然对齐**：发现页 = 分类 chips + 卡片网格 + 分页，TVBox 的 `home`/`category` 正好是这个形状；
3. **成本低**：`computeHasExplore` 对 tvbox 已返回 true，`/api/run` 通路已通，
   路由 `meta.kinds` 本来就是数组，只是之前只放了 `maccms`。

---

## 2. 改动

| 位置 | 改动 |
|---|---|
| 路由 | 影院 `meta.kinds: ['maccms', 'tvbox']` |
| store | `discoverableSources` / `sourcesOf` 接受 `string \| string[]` |
| DiscoverView | 新增 `kinds` computed；`sources` 用它取源；`kind` 仍是首个（bucket 键/标题不变） |
| source-caps | 抽出 `sourceTypeOf`（可测），maccms / tvbox 一律 `video` |

引擎调用只看 `sourceId`，与 kind 无关，所以两种源混在同一页是安全的。

---

## 3. 两个必须处理的差异（否则「看起来能用，实际全错」）

### ① 分类即结果

TVBox 的 `home` 经常**只返回分类、不给片子**，这些分类以卡片形态出现在 `items` 里
（`payload.kind === 'category'`）。若原样渲染，用户会看到一排「电影 / 剧集 / 动漫」卡片，
点进去还走详情 —— 完全不对。

现在：若首页 items **全是**分类卡片且还没有分类条，就转成分类条并自动选第一个（触发第一次列表加载）。

### ② 客户端 payload 契约

`VDetailOverlay` 传的是 `const id = JSON.stringify(s.payload ?? {})`，**不是裸 id**。
引擎此前把 `req.id` 直接当 `vod_id` 传给 spider ⇒ 详情永远空，表面看像「源没数据」。

新增：

```
payloadOf(req)       id 是 JSON 就解析，否则视为裸 id
resolvePayloadId()   优先 payload.vodId → payload.id → 裸 id
```

`play` 同理从 payload 取 `flag` / `url`。

### ③ 顺带：TVBox 源被判成「文本」

`sourceTypeOf` 只对 maccms 特判，tvbox 落到 `default → text` ⇒
影院页点「视频」筛选 **0 条**，用户以为源没导进来。已补 `tvbox → video` 并把函数抽到
`source-caps.ts` 以便单测。

---

## 4. 检查

| 包 | 数量 |
|---|---|
| `engine-tvbox` | **145**（+3 payload 契约） |
| `server` | **337**（+3 sourceType） |
| `facade` / `sidecar-jvm` / `core` | 154 / 16 / 1392 |

`pnpm -r typecheck`（含 web）全过。

---

## 5. 尚未做（下一轮）

1. **分页**：TVBox 的 `page.hasMore` 已由引擎给出，但影院页依赖 `nextUrl` 续页的形态，
   TVBox 走 `page+1`，需要在 store 里确认这两条路都通；
2. **搜索**：影院页搜索框目前按 kind 过滤源，TVBox 的 `search` 动作引擎已实现，
   但 toolbar 的门控（`searchUsable`）需要认 tvbox；
3. 源管理对话框定位收窄为「单源体检」的文案与按钮标题还没改。
