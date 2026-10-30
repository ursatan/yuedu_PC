# #684 影视详情分段加载 + 播放器自适应 + 查看器规则类型全通 + 黄果短剧封面/域名

日期：2026-10-30 · 上一轮：`2026-10-30-02-vod-overlay-682.md`

## ① 黄果短剧🔞：`bookSourceUrl` 换新域名 + 封面规则（用户指定 `9a82a2.jxqgmx5ga.cc`）

**域名**：站点已从 `l205.arj2ftl0.cc` 302 到 `9a82a2.jxqgmx5ga.cc`。
改 `bookSourceUrl` 会连带改变源 id（`books.origin` 关联）——先查过：**没有任何书架/影视库条目挂在旧 id 上**，
所以直接在运行中的服务上 `PUT /api/sources/…` 改了（服务端 `replaceSourceById` **保留原 id**，只更新内容）。

**封面**（两张页面的取值来源不同，这是原规则取错的原因）：

| 位置 | 原规则 | 问题 | 新规则 |
|-|-|-|-|
| 发现页 | `@js:` 取第一个 `data-src` + 加 `?hgimgv=2` | 逻辑对，但没限定容器 | `class.hg-drama-card__cover@tag.img@data-src\|\|tag.img@data-src` |
| 详情页 | `@js:` 里 `data-history` 的 `"cover"`，兜底取页面第一个 `data-src` | **`data-history` 已不存在**；而页面上第一个 `data-src` 是**侧边推荐**的封面 ⇒ 详情页显示别人的海报 | `class.hg-web-play__poster@tag.img@data-src\|\|meta[property=og:image]@content\|\|meta[name=twitter:image]@content` |

实测（同一张剧集页 `video/10841`）：
- 原规则取到 `2026102819210691987.jpg`（侧边推荐「鳄鱼缅北」）；
- 正确封面是 `2026102921584768935.jpg`（本剧，`og:image` 与 `.hg-web-play__poster` 一致）。

改后实测：发现页 21 条**全部有封面**；详情页封面正确、目录 3 章（站点 `data-track-total-episode=3`）。

> ⚠️ 封面 URL 带 `auth_key=<时间戳>-…`，站点按小时轮换 ⇒ 缓存久的封面会 403。这是站点策略，规则层面无解。

## ② 影视详情页：详情与目录**分开回传、先到先渲染**

用户要求对齐 Legado 书籍详情页：详情先完成就先加载。

- 服务端 `/api/run/stream` 本来就有能力：引擎在**目录开始解析前**调 `ctx.onPartial(baseDetail)`
  推一帧 info（`#512` 就是为阅读浮层做的），`done` 帧再带完整目录；
- **阅读浮层（书籍详情）早已接上**（`stores/reader.ts` 的 `fetchDetail(..., onInfo)`）；
- 缺口只在**影视详情浮窗** `VDetailOverlay.vue`：它走的是普通 `runAction`，等全部完成才渲染。
  现在改成 `runDetailStream`：`info` 帧到了就把头部（标题/封面/作者/简介）铺出来、`loading` 归 false，
  选集区显示「目录加载中…」；`done` 帧到了再补选集。流式不可用时回退到普通请求（行为不变）。

## ③ 播放页视频：按内容比例自适应（用户两张截图）

两张图是**同一个根因**：`.mp-shell` 恒 `width:100%` + `aspect-ratio:16/9` —— 高度只由宽度算，
既不保证吃满可用高度（截图 1 下方一大块黑），也不保证不溢出（截图 2 窗口很扁时视频比面板还高）。

改成先量父容器再算盒子（`MediaPlayer.vue` 的 `relayout()`）：

```
h = 可用高;  w = h × 内容比例
若 w > 可用宽 ⇒ w = 可用宽, h = w / 内容比例     ← 双向夹取，永不溢出
若 w < h × 9/16 ⇒ w = min(h × 9/16, 可用宽)      ← 用户要求的「最小宽度 = 高度 9/16」
```

- 内容比例来自 `<video>` 的 `loadedmetadata`（`videoWidth/videoHeight`）——竖屏短剧与横屏不同，
  只按 16:9 猜必留黑边；`artplayer` 的 `ready` 早于它，所以监听的是视频元素自身的事件；
- `ResizeObserver` 盯父容器（窗口缩放/选集浮层开合都会变），`destroy()` 里断开；
- 父容器没有确定高度（阅读浮层里被折叠等）⇒ 清空内联样式，回退旧行为；
- `PlayerOverlay` 的 `.pl-stage` 改成 flex 居中（盒子不再是 100% 宽，不居中会贴左）。

## ④ 源码查看器：规则框支持所有类型（用户报「XPath 匹配失败」）

用户给的 `//div[@data-xpch="card-list"]//article` 在查看器里**匹配失败**。

真因**不在 XPath** —— `AnalyzeRule` 直跑能出 2 条。是 `#677` 加的值模式用 `lastIndexOf('@')` 切末段：

```
head = '//div['                          ← 非法 XPath ⇒ 抛异常 ⇒ 界面「探针失败：」（消息还是空的）
tail = 'data-xpch="card-list"]//article'
```

修法三处（都在 `probe.ts` + `diagnose.ts`）：
1. **只在括号外找 `@`**（`[` `]` `(` `)` 内不算）—— CSS 属性选择器 `.item[href="/x"]@text` 同样是这个坑；
2. 认 XPath 的两种取值尾段：`…/text()`（head 去掉 `/text()`）与 `…/@attr`（head 去掉多余 `/`）；
3. 切分产物求值失败时**退回引擎整条求值**（`getStringList`），别把整次探针判「探针失败」；
   同时补 `diagnose.ts` 的错误映射：`xpath` 库抛的是 `Position 10: Expected nodeTest after axisSpecifier attribute`，
   旧正则匹配不到 ⇒ 落到 `UNKNOWN`「未识别的错误」。现在归到「选择器本身不成立（解析不了）」并带上原始位置信息。

修后同一物料上八种写法均通过：

```
//div[@data-xpch="card-list"]//article      → 2 元素
//div[@data-xpch='card-list']/article       → 2
@css:div[data-xpch="card-list"] article     → 2
div[data-xpch="card-list"] article          → 2
//article//h3/text()                        → 2（值：高三爱情故事）
//article/@data-xpch                         → 2（值：card-drama）
@js:…                                       → 1（脚本值）
$.data[*].name                              → 2（JSON）
```

> 用户原文里写的是 `//div[@//data-xpch/="card-list"]//article`（多了 `//` 和 `/`）——那是**规则本身**的笔误，
> 正确写法是 `//div[@data-xpch="card-list"]//article`。即使写成合法形式，改前也一样失败，
> 所以这次修的是查看器，不是让用户改规则。**写坏的形态现在会直说**：
> 「选择器本身不成立（解析不了）：Position 10: Expected nodeTest after axisSpecifier attribute」。

## 依赖与镜像（用户要求）

- `pnpm` 其实在（`corepack pnpm` = 11.24.0；Bash/PowerShell 的 PATH 里没有，`cmd` 里有）；
- 项目 `.npmrc` 追加 `registry=https://registry.npmmirror.com/`（国内网络优先）；
- `corepack pnpm install` 跑通，`pnpm-lock.yaml` 只 +3 行（`packages/core` 的 js-beautify 声明落地），
  `packages/core/node_modules/js-beautify` 变成 pnpm 正常链接（替换掉上一轮手工 junction）。

## 验证

- 新增 `probe-xpath-684` **7 条**（谓词 XPath / 引号变体 / `/text()` / `/@attr` / 属性选择器含 `@` / 各模式不互相打坏 / 写坏的谓词给可读报错 / 切分失败退回整条求值）；
- `core` 全量绿 · `tsc`(core) + `vue-tsc` 干净 · bundle 19.1MB · dist 重建；
- 黄果短剧实测（对运行中的服务）：发现页 21/21 有封面、详情页封面正确、目录 3 章、整链四段全通；
- 影视详情分段加载、播放器自适应需要**重启 + 刷新**后在界面确认（这两项没有自动化 UI 断言）。
