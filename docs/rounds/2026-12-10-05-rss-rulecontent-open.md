# 2026-12-10 · `#1008` RSS 卡片退化加载原网页（ruleDescription / ruleContent 未执行）

## 1. 症状

用户报告「国产黑料（优）」「🍊柚子短剧」「24凹凸吧 / 凹凸 / 24MM / AI24」等一批 RSS 源：
发现页点卡片后**不进正文**，不执行 `ruleDescription` / `ruleContent`，阅读器里直接加载原网页。

## 2. 真因（回归）

- `DiscoverView.vue` 的 RSS 分支在 705b332（12-06「RSS 卡片有 link 一律开网页型阅读页」）里
  把所有带 `link` 的 RSS 卡片**无条件**送去 `reader.openWeb`（`/api/proxy` 取原页）；
- 上游 `resolveRssReadLoadTarget`（`ReadRssViewModel.kt:46-59`）的判据是逐篇的：
  ① 文章 `description` 非空 ⇒ 直接当正文；② `ruleContent` 非空 ⇒ 执行正文规则；
  ③ 两者都空（或 `singleUrl`）⇒ 才 `loadUrl` 加载原网页。
- 705b332 把 ② 整段跳过 ⇒ 用户库里 65 个有 `ruleContent` 的 RSS 源全部退化到原网页
  （`/api/sources` 实测 94 个 rss：hasRC 65 · hasRD 4 · 两者皆空 27）。

## 3. 修复

1. 服务端新增能力位 `hasContentRule`（`ruleContent` 或 `ruleDescription` 非空），
   与 `webViewOnly`（`singleUrl`，还承担「发现页单卡片」语义）**分开**，避免纯 RSS 源丢分类。
   判据唯一实现：`apps/server/src/source-caps.ts#computeHasContentRule`。
2. `rssNeedsRawPage()`（`apps/web/src/utils/rss-open-mode.ts`）按上游三层判据分流：
   内嵌 description/content ⇒ 引擎；无正文规则 / singleUrl ⇒ 原网页；其余 ⇒ `readFirstDirect`
   （引擎执行 `ruleContent`）。`DiscoverView` 的「点卡片」与「打开」两处同判据。
3. 单测：服务端 `computeHasContentRule` 判据 + 对偶；web `rssNeedsRawPage` 三条分支。

## 4. 实测（隔离实例 3410 + 临时数据目录副本，跑完已清理）

| 检查 | 结果 |
|---|---|
| `/api/sources`（国产黑料/柚子/24MM） | `hasContentRule: true`、`webViewOnly: false` |
| `POST /api/run action=content`（国产黑料） | **200** · 7861 B · 含「正在抓取视频流」「后台解析超时」（只出现在 ruleContent 产物里） |
| 浏览器实测（发现页→国产黑料→点第一张卡） | 阅读器正文是**规则生成的播放器页**（含「后台解析超时」+「返回原网页点播放」），**不是原站页面** |
| 24MM / 柚子短剧 content | 200，html 为 ruleContent 产物（图集/自绘播放器） |

> 对照：修复前同一操作走 `openWeb`，正文是站点原页，不可能出现「后台解析超时」这句
> （全仓库仅在源规则产物里出现，`apps/web/src` grep 0 命中）。

## 5. 门禁

`pnpm -r typecheck` 0 · web 用例 **808/808** · server source-caps **11/11** ·
`pnpm --filter @yuedu/web build` 56s · `server-bundle.mjs` 已重打（20.4MB）· 3000 已重启
（`/api/sources` HTTP 200）· `node scripts/docs-size.mjs` 超标 **0**。

## 6. 边界

- 站点侧仍可能（如「凹凸吧」`tuao.cc` 列表 0 条 / 域名跳转）导致取不到文章，这与本缺陷无关；
- 有 `ruleContent` 但页面依赖源 `preloadJs` 嗅探（如国产黑料的 `hijacked_video_url`）时，
  规则页会显示「后台解析超时」自带兜底 —— 那是源自身设计，不再是「加载原网页」。
