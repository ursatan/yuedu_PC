# 2026-10-22（P3 站点定制层开工：`#567`~`#570`）

> 用户口径：「准备好后，开始主线开发：C 丰富（P3）站点定制层 —— per-site CSS/JS 注入 · 阅读模式 ·
> 3 样板站判据未立项（现仅 `#465` 已交付）」。
> 三个产品决策（用户当场拍板）：① 配置**本地独立**（不进源定义）；② 阅读模式**先只覆盖「网页即正文」**，
> 书籍正文**预留接口 + 挂账**；③ 样板站用**公开常见站**。

## 立项与交付

| 编号 | 内容 |
|-|-|
| `#567` | **core 配置模型 / 域名匹配 / 注入（唯一实现）**：`SiteCustomize{host,css,js,readerMode}`；`normalizeSiteHost`（URL/裸域/`*.` 通配归一）· `matchSiteCustomize`（**最具体者胜**）· `injectSiteCustomize` / `siteCustomizeHeadHtml`（闭合标签转义）· `readerModeAppliesTo(kind)` 作用范围闸门 |
| `#568` | **本地存储 + API + 双通路注入**：`data/site-customize.json`（原子写）· `GET/PUT/DELETE /api/site-customize`（空内容=删除）· 渲染器**唯一注入点** `withCustomize`（只对 HTML）· 桌面 `webview-inject`（每次 `navigated` 按新地址重解析） |
| `#569` | **阅读模式**：`apps/web/src/utils/reader-mode.ts`（DOMParser，测试注入 jsdom）—— 噪声容器剔除 + 正文打分 + 外壳下钻 + `on*`/`javascript:`/`target` 清理；阅读器「网页即正文」会话按域名开关启用 |
| `#570` | **3 样板站验收**（实抓实测，见下） |

## 关键判断（写下来防复发）

- **注入点只留一处**：渲染器分层 4 层（远端/桌面桥/常驻会话/无头/静态），逐层注入必漏（`#341`/`#419` 同族）。
  故 `renderer.ts` 只包一层 `withCustomize`；Web 侧则复用壳层已有的 `extraHead` 槽（`buildHtmlDoc`），
  **不新增第二套拼装**。
- **配置不进源定义**：源要能干净导入导出、升级不覆盖定制；`kv.json` 是源变量，混进去会被脚本 key 撞。
- **真 view 必须独立 IPC**：页面内跳转走 Chromium 原生导航，前端只收 `navigated` ——
  地址变了就得按**新**地址重新解析定制；`insertCSS` 是追加语义，所以每次导航只注入一次。
- **阅读模式绝不给空白正文**：抽不出（字数 < 200 / 无候选）⇒ 返回 `null` ⇒ 调用方回落原文。
- **作用范围闸门在 core**：`readerModeAppliesTo('book') === false` —— 扩到书籍正文时只改这一处。

## 验证

- 新锁：core `site-customize-567.test.ts` **8/8** · server `site-customize-568.test.ts` **4/4** ·
  web `reader-mode-569.test.ts` **5/5**。
- 全仓 `pnpm -r typecheck` 干净（顺手修了上一账号留下的 **engine-legado 测试类型错**：
  `huangjinwu-explore-563.test.ts` 访问了 `UnifiedListResult.error`（不存在）⇒ 改 `hint`）。
- **3 样板站实抓**（`tmp/569-accept.mts`，jsdom + 线上同一份抽取器）：

| 样板 | URL | 原文 | 抽出 | 结构检查 |
|-|-|-|-|-|
| 去广告 | `https://www.163.com/` | 247KB | 67,896 字 / 171KB | nav/header/footer=false · script=false |
| 暗色 | `https://www.ruanyifeng.com/blog/` | 18.7KB | 726 字 / 3.1KB | 同上 |
| 正文抽取 | `https://sspai.com/post/74207` | 108KB | 4,402 字 / 15.5KB · 标题正确 | 同上 |

- API 冒烟：空表 → PUT（163.com）→ `?url=` 命中 → 空内容 PUT = 删除 → 空表；落盘 JSON 正确。
- 产物：bundle 重打（18.6MB，补丁 3/3）· `:3000` 已重启。

## 怎么用（给用户）

阅读器标题栏 / 内置浏览器工具条出现 **🎨 定制**（仅当当前页有真实来源域名）。
弹窗里填 CSS / JS、勾「阅读模式」；三个示例按钮（去广告 / 暗色 / 正文排版）只填 CSS，可再手改。
「恢复默认」= 删除该站配置。配置存 `data/site-customize.json`，不随源导入导出。

## 留账

- **书籍正文的阅读模式**：`readerModeAppliesTo('book')` 闸门已留，未启用（用户 10-22 拍板）。
- **设置页的定制管理列表**：当前只能逐站（在阅读器/内置浏览器里）编辑；批量管理未做。
- 桌面 `webviewInject` 需要**重打桌面端**才生效（Web 端已生效）；旧桌面端会静默跳过（iframe 通路仍注入）。
