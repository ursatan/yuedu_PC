# #693 工坊三栏细节：左栏贴底、JSON 编辑区撑满、信息流带内容

日期：2026-10-31 · 承接 `#692`

## 起因（用户截图 + 三条要求）

1. 左栏：「编辑分区」要下移、**下边缘与中/右栏对齐**；「源列表」占满「展示牌」与「编辑分区」之间的区域；
2. 中栏：JSON tab 的编辑区要撑满（截图里代码区只到约 1/4 高，下面一大片空白）；
3. 右栏：胶囊不要显示「校验关键字（checkKeyWord）（未配置）」这种占位文案 ——
   配了就显示值（如「仙逆」），没配就不显示；信息流太简单，要参考 Legado 调试信息流。

## ① 左栏：罪魁是一条历史 `max-height`

`.src-panel { max-height: 340px }` —— 高度钉死到 340px，所以不管左栏多高，
源列表都只有 340px，下面留一大块空白（截图里那块红框区域）。

> 教训：**先找 `max-height`/固定高度这种历史样式**，再怀疑 flex 没生效。
> 上一轮已经加了 `.ws-left .src-panel { flex: 1 }`，但它赢不了这条 `max-height`
> （两者不冲突：flex 决定分配，`max-height` 再把它截断）。

改：`max-height: none`，由 `.ws-left`(钉高) + `.src-panel`(flex:1) + `.ws-list`(flex:1, 自己滚) 决定。
「编辑分区」作为不参与伸缩的卡片，被 flex:1 的列表顶到最底 ⇒ **下边缘与中/右栏同一条线**。

## ② 中栏：JSON 编辑区撑满

`.we-body` 本来是 `overflow: auto` + 内容高度，而 JSON tab 的 `CodeField :rows="26"`
是**固定 26 行 ≈ 400px** ⇒ 下面空白。改：

- `.we-body` 在 `tab === 'json'` 时加 `.we-body-fill`（`display:flex; flex-direction:column; overflow:hidden`）；
- 外包一层 `.we-json { flex:1; min-height:0 }`，给 `CodeField` 传 `fill-h`（组件本来就有这个 prop，
  `fillH` ⇒ `.cf-wrap`/`.cf-compact` 都 `height:100%`）；
- 滚动交给编辑器内部，body 不再自己滚。

## ③ 右栏：胶囊 + 信息流

**胶囊**：`checkKeyWord` 有值才渲染那个按钮，文案就是值本身（如「仙逆」）；没值就不渲染。
「我的」是兜底关键词，恒显示。旧版那个「（未配置）」占位既不能点也没信息，纯噪音。

**信息流**：做成**时间轴**（对齐 Legado 调试流）—— 一段一节点，节点上带 ✓/✗/·，
右侧是**本段耗时**，下面是**这一段拿到了什么**。为此后端补了 `VerifyStage.detail / ms`：

| 段 | detail 内容 |
|-|-|
| search | `10 条（关键词「…」）` |
| info | 书名（截 24 字） |
| toc | `1627 章` |
| content | `2 段 · 25 字` 或 `播放直链 m3u8/mp4` |
| explore | `24 条（分类 …）` / `24 条（home 直接给卡片）` |
| exploreInfo/探索Toc/探索Content | 同搜索链 |

耗时：搜索/详情(含目录)/正文各记一段；未跑到的段标「未执行」（上游短路后本来就没有结果，
不能显示成「失败」）。

## 验证（隔离实例 3414）

搜索全链（⭐七猫[官方]v3.9.61，它在源里配了 checkKeyWord ⇒ 胶囊直接用它）：

```
ok=true · 1972ms
  search   ✓  203ms  10 条（关键词「我在末世变废为宝」）
  info     ✓ 1370ms  我在末世变废为宝
  toc      ✓ 1370ms  1627 章
  content  ✓  399ms  2 段 · 25 字
```

发现全链（荔枝短剧）：

```
ok=true · 21607ms
  explore         ✓ 12215ms  24 条（分类 https://liz04.com/api/v1/topic/lizhi-pic…）
  exploreInfo     ✓  6268ms  交换游戏
  exploreToc      ✓  6268ms  35 章
  exploreContent  ✓  9392ms  播放直链 m3u8/mp4
```

`tsc`(facade) + `vue-tsc` 干净；`facade` 唯一失败项（`#481/#518` 403+WAF 重放缓存）改动前就存在。

## 记账

- `explore` 段的 detail 里放的是分类 URL（不是分类名）：后端 `pickFirstExploreUrl` 只回 `{key,value}`，
  没有 title。要显示分类名得把 `name` 一起带出来 —— 小改，等需要再做。
- 详情与目录共用同一个计时起点（目录数据来自详情响应），所以两段 ms 相同；
  严格分段计时要把详情请求再拆一次，收益不大，先这样。
