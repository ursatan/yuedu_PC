# 前端两件：站点定制管理列表（`#635`）+ 远端字体本地回落（`#627`）

**日期**：2026-11-02
**本轮编号**：`#714`（backlog `#635`）、`#713`（backlog `#627`）
**写权限**：仅 `apps/web/**`（`packages/**`、`data/**`、`docs/live/backlog.md` 均未改）

## 1. `#635` 设置页「定制管理列表」（`#714`）

### 存储 / API 现状（先摸清再动手）

- 配置：`data/site-customize.json`，按**域名**存（`SiteCustomize = { host, css?, js?, readerMode?, updatedAt? }`），
  core 纯函数（`normalizeSiteHost` / `siteHostMatches` / `matchSiteCustomize`）是唯一判据。
- 服务端 `site-customize-store.upsert()` 会**重建条目**、丢弃未知字段 ⇒ `enabled` 发过去不会落盘。
  本轮又禁改 `apps/server` ⇒ 启停只能做**本机偏好**（localStorage），并在唯一读出口过滤。
  代价已在界面注明：换浏览器 / 清缓存后回到「全部启用」。
- 前端唯一接线层：`apps/web/src/site-customize.ts`（`fetchSiteCustomize` / `listSiteCustomize` /
  `saveSiteCustomize` / `removeSiteCustomize` / `onSiteCustomizeChange`）。

### 实际改动（文件 + 要点）

| 文件 | 改动 |
|-|-|
| `apps/web/src/utils/site-customize-manage.ts`（新增） | 启停清单读写（非法 JSON / 非数组 / 隐私模式一律不抛）、`siteSourceRefs`（复用 `siteHostMatches` 做源归属）、`formatSiteUpdatedAt`（脏值显示 `—` 不显示 1970）、`siteCustomizeSummary`（CSS/JS/阅读模式一行摘要） |
| `apps/web/src/site-customize.ts` | ① `fetchSiteCustomize` 命中后按停用清单过滤（**唯一过滤点**，返回 null 与「没配置」等价）；② `listSiteCustomize` 失败改为**抛错**（此前吞成 `[]`，空态/错误态无法区分）；③ 新增 `isSiteCustomizeEnabled` / `setSiteCustomizeEnabled` 包装（清缓存 + 广播）；④ 删除成功后 `forgetDisabledHost`，避免重新新增同名站点「默认是关的」 |
| `apps/web/src/views/SettingsView.vue` | 列表新增「源 / 启用 / 更新时间 / 内容」列；行内 `.switch` 启停；加载态 `data-site-loading`、错误态 + 重试 `data-site-retry`、空态保留；源归属列在进入分区时 `st.loadMeta()` 后计算；原有新增/刷新/编辑/删除入口与 `SiteCustomizeDialog` 复用保持不变 |
| `apps/web/tests/site-customize-manage-635.test.ts`（新增） | 9 条：归一化/去重/非法 JSON、启停落盘、隐私模式、源归属（子域/通配符）、更新时间/摘要、`listSiteCustomize` 抛错、`fetchSiteCustomize` 过滤、删除清痕迹、设置页结构锁 |

### 交互（文字版截图）

```
设置 → 站点定制
┌──────────────────────────────────────────────────────────────────────┐
│ [＋ 新增站点] [↻ 刷新]  共 3 条                 启用开关是本机偏好    │
│ 站点 / 域名        源                    启用     更新时间      内容… │
│ example.com       示例源（#s1）          [●] 启用  2026-11-02 14:20  CSS 120 字符 · 无 JS │ [编辑] [删除] │
│ *.news.site       未匹配到源             [ ] 停用  2026-11-01 09:05  无 CSS · JS 88 字符  │ [编辑] [删除] │
└──────────────────────────────────────────────────────────────────────┘
```
- 进入分区自动拉列表；没有数据时显示「正在读取站点定制…」（加载态）。
- 服务端不可达：红色错误条 + **[重试]** 按钮（不再和空态长得一样）。
- 空态：提示「点＋新增站点，或阅读器里点🎨定制」。
- 点开关立即生效：该行内容变淡，消息提示「已停用（本机偏好…）」；阅读器/内置浏览器按广播重建。
- [编辑] 打开现有 `SiteCustomizeDialog`；[删除] 保留 `window.confirm` 二次确认。

## 2. `#627` 无可用字体时应用本地字体（`#713`）

### 归因

爱丽丝相关源 `ruleContent` 用 `java.queryTTF("https://alanskycn.gitee.io/…/Source Han Sans CN Regular.ttf")`
生成 `@font-face`；该地址现在返回 **HTML**，浏览器解码失败 ⇒ family 不可用 ⇒ 正文落回默认衬线/方框。
源规则属 `data/**`，本轮禁改；不打包来源不明字体 ⇒ 做**显示层兜底**。

### 实际改动

| 文件 | 改动 |
|-|-|
| `apps/web/src/utils/font-fallback.ts`（新增） | `extractRemoteFontFamilies` 只认「`@font-face` + 远程 `src`」；`fontFallbackCss` 仅用 `local()` 生成同 family 别名（**绝不带 http 地址**）；`fontFallbackScript` 在 `document.fonts.ready` 后按 **`FontFace.status === "error"`** 判定，追加本地别名 + 把**用到该 family 的元素**内联改为系统栈（不写全局 `*`，图标字体不受影响）；`planFontFallback` 为纯函数入口。字体栈含 `Kaiti SC / STKaiti / KaiTi / 楷体 / SimSun / 宋体 / Microsoft YaHei / PingFang SC / Noto Sans CJK SC / Source Han Sans CN`，末尾 `serif` |
| `apps/web/src/utils/html-shell.ts` | `buildHtmlDoc` 在 `</head>` 前（页面自带样式之后）注入回落**脚本**；静态输出**不预置**本地别名（否则远端正常时也会覆盖页面字体），别名由脚本确认 `status=error` 后再动态追加；**页面没有远程 `@font-face` ⇒ 零注入**，其它页面视觉不变 |
| `apps/web/tests/font-fallback-627.test.ts`（新增） | 7 条：只认远程字体、栈含楷体/serif、别名 CSS 无 http、脚本用 `status==="error"` 且不出现反引号/`</script>`、普通正文 `null`、`buildHtmlDoc` 注入位置与普通文档零注入、接线锁 |

### 可验证判据（远端失败 → 本地回落）

1. 页面无远程字体 ⇒ `planFontFallback` 返回 `null`，`buildHtmlDoc` 输出里**没有** `yuedu-font-fallback`。
2. 页面有远程字体 ⇒ 注入壳内脚本；脚本确认 `status === "error"` 后才追加
   `@font-face{…src:local(…)}`（**无任何 URL**）并改写元素栈。
3. 成功加载的远端字体不会被本地字体替换（静态输出不预置别名）；`status` 未到 `error` 前也不动手。
4. 动作为「按 computed `font-family` 含该 family 的元素内联改栈」，并留下 `data-yuedu-font-fallback` 标记。

## 3. 测试 / 类型 / 构建

- `pnpm --filter web test`：**596 / 596 通过，0 失败**（本轮新增 `#627` 7 条 + `#635` 9 条）。
- `pnpm --filter web typecheck`：`vue-tsc --noEmit` 无报错。
- `pnpm --filter web build`：vite v5.4.21，**1968 modules transformed，✓ built in 42.09s**；
  `index-B5IhxHnY.js 3,247.70 kB (gzip 1,076.50 kB)`、`index-BAFvHu3k.css 608.05 kB (gzip 87.29 kB)`；
  仅有仓库既有的「动态/静态混合导入」「chunk > 500 kB」提示，无新增告警。

## 4. 重启 / 刷新注意

- 本轮**未改服务端**：只需重启前端 dev / 重新部署 `apps/web/dist`；服务端无需重启。
- 已打开的阅读器 iframe / 内置浏览器**需要刷新或重开**：字体回落注入在文档拼壳时生效；
  站点定制启停会通过广播触发重建，但已渲染页面的字体不会「热替换」。
- 启停是本机 localStorage（键 `yuedu.site-customize.disabled.v1`）：换浏览器/清缓存 → 全部回到启用。
- 字体能否好看取决于本机字体：Windows 有楷体/宋体/微软雅黑；Linux 无楷体时会落到 Noto/思源，最后 `serif`。

## 5. backlog 合并建议（本轮不直接编辑 `docs/live/backlog.md`）

```text
#627 → ✅ 已完成（#713）：网页壳检测远端 @font-face 加载失败（status=error）并回落本地系统字体栈；不引用失效外链。源侧那条 alanskycn ttf 仍未替换。
#635 → ✅ 已完成（#714）：设置页站点定制管理列表（源归属 / 启停开关 / 更新时间 / 内容摘要 + 加载·空·错误三态）；启停为本机偏好。
```
