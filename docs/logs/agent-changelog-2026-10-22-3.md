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

---

# 2026-10-23 续（`#571`~`#573`：白屏 · RSS 路由统一 · Ctrl+F）

> 用户 10-23 真机报障：① 阅读界面加载 `https://www.163.com` 「闪一下全白」；② 同一个 RSS 单网址源
> 有的卡片直达阅读、有的先出详情→目录选中态→阅读；③ 站点定制弹窗只到 CSS/JS 两列，要求加只读 HTML 列、
> 加宽、双击增强编辑，并修正 Ctrl+F 抢焦点。

| 编号 | 内容 |
|-|-|
| `#571` | **文档写保护（白屏）**：`buildHtmlDoc` 壳层最前垫 `buildWriteGuard()` —— 解析结束后 `document.write/writeln` 静默丢弃、`document.open` 返回 `this` |
| `#572` | **RSS 文章「直达阅读」路由统一**：`SearchView` / `SourceSearchDialog` 的 `kind === 'article'` 一律 `readFirstDirect`（原只有发现页修过 `#356`） |
| `#573` | **Ctrl+F 只属于增强编辑器**：`CodeField` 紧凑态不挂 `searchKeymap`；放大态挂 `search({top:true})` 并在打开时聚焦 |

## 白屏真因（CDP 运行时取证，非猜测）

- 时间线：0.8s 正文 2071 字、`documentElement` 正常；3.3s `document.childNodes=0` / `documentElement=null`。
- 用 `Page.addScriptToEvaluateOnNewDocument` 挂钩 `Document.prototype.write/open` 抓到调用栈：
  `HOOK document.write ← eval at ./src/js/utils/redirect.js (…/main.<hash>.js)`。
- 机理：`document.write()` 在**解析结束后**调用会隐式 `document.open()` 清空文档（HTML 规范行为）。
  真站点上它跑在解析期（追加，无害）；进我们壳后（`<base>` + 资源桥 + 脚本时序）落到解析后 ⇒ 白屏。
  判据用 `readyState !== 'loading' || body.childElementCount > 0`：实测 163 被外部脚本拖住，6.8s 仍是
  `loading` 但 body 已有 2000+ 字，光看 readyState 会漏。
- 验证：同一页面 6.8s 仍有 7226 字 / 29 个 body 子节点 / 标题「网易」。锁 `html-shell-write-guard-571.test.ts` **4/4**。

## ★ 踩坑：临时探针服务器占住了用户的前端端口

- 白屏复现用的 `tmp/569-serve.mjs` 默认监听 **5178**，恰好是用户此前 dev 会话的地址 ⇒ 用户打开
  `http://127.0.0.1:5178/` 看到的其实是**复现页（163 外壳）**，不是应用；再点页面上的入口自然白屏。
- 处置：停止该 node 进程（PID 25916）并删除 `tmp/569-*`。**教训：临时静态服务器一律用高位随机端口，
  起完立刻 `Stop-Process`；发现端口被占先查 `Get-CimInstance Win32_Process` 的命令行。**

## 验证

- web typecheck 干净；`#571` 锁 4/4。
- RSS 路由：发现页（`#356`）、搜索页（`#572`）、源内搜索浮层（`#572`）三处同一判据 `kind === 'article'`。

---

# 2026-10-23 续 2（`#574`/`#575`：站点定制三栏 · 设置页批量列表 · 链接页内跳转）

| 编号 | 内容 |
|-|-|
| `#574` | **站点定制弹窗三栏**：左「HTML 源码」只读 + 中 CSS + 右 JS（CodeField 双击增强）；宽度 `min(1500px, 97vw)`；**设置页新增「站点定制」批量列表**（新增/编辑/删除，编辑复用同一弹窗） |
| `#575` | **网页即正文会话的同站链接 ⇒ 页内跳转**：不再 `readFirstDirect` 重开会话（那会 reset 整个阅读会话，观感 = 重新加载阅读页） |

## 关键判断

- **HTML 栏要「原始 HTML」，不是补壳后的文档**：`frameDoc` 里有我们注入的桥/样式，用户按它写选择器会被误导。
  阅读器直接传 `r.chapter.html` / 导航栈的 `raw`；内置浏览器跨域页读不到 DOM ⇒ 弹窗自己用
  `fetchWebSource` 走 `/api/proxy`（带 sid）取一份。
- **取页只取一次**：`fetchWebPage` 一次返回 `{raw, doc}`，`fetchWebDoc` / `fetchWebSource` 是它的两个出口
  （分开实现必然取两遍，且可能取到不同版本）。
- **CodeField 多实例串台**：旧实现 `id="cf-zoom-host"` + `getElementById` ⇒ 一屏两个实例永远抢第一个宿主，
  第二个实例的放大编辑器会画进第一个的浮层。改为组件内 `ref="zoomHost"`。
- **`#448` 的同站重渲染只适用于 RSS 文章会话**：`r.webDoc`（网页型订阅源/极简浏览器）正文就是网页本身，
  同站链接应是浏览器式前进（`navGo`），否则每点一次都重建阅读会话。

## 验证

- 新锁 `site-customize-dialog-574.test.ts` **5/5**（三栏顺序、只读 `<pre>`、两处 CodeField、zoomHost ref、
  阅读器传 raw、设置页列表/编辑/删除接线）。
- 真浏览器探针（临时，已删）：设置页出现「站点定制」分区 → 列表 1 行 → 编辑打开弹窗
  **3 栏 / 2 个 CodeMirror / HTML 源码 243,628 字符** → 双击 JS 栏放大 → 放大浮层挂在**第二个** wrap 里
  → Ctrl+F 只在放大态弹出搜索（紧凑态 0）→ console 0 错误。
- web typecheck 干净 · 相关测试 27/27 · dist 重建成功。



---

# 2026-10-23 续 3（`#576`/`#577`：站点定制动态取页 · java/android 垫片补齐）

| 编号 | 内容 |
|-|-|
| `#576` | 站点定制「HTML 源码」栏在「↻ 重新取页」右边新增 **🖥 动态取页**，复用规则工坊同一个端点 `POST /api/doctor/fetch-page`（懒加载 / `document.write` / SPA 空壳只有它能看到真实 DOM） |
| `#577` | **`android.graphics.Paint`**（只做状态容器）与 **`java.security.SecureRandom`**（`nextInt/nextBytes/nextLong/nextDouble`）补齐；worker 侧同名实现同步（`nextBytes` 改为 Java 语义的就地填充） |

## 真因（用户报障原文）

- 🔞禁漫天堂API：`🖼 图解码失败: TypeError: Packages.android.graphics.Paint is not a constructor` ⇒ 新版 imageDecode 写 `new Paint(); canvas.drawBitmap(..., paint)`，我们 `android.graphics` 只有 BitmapFactory/Bitmap/Canvas ⇒ 整段解密抛错被兜底回原图 ⇒ 图片保持横向条。
- 🏷微信读书二合一：`游客登录失败 / 微信扫码登录失败：Packages.java.security.SecureRandom is not a constructor` ⇒ 登录脚本 `wrDeviceState` 用 `new Packages.java.security.SecureRandom().nextInt(10)` 生成 28~38 位设备号；宿主 `security` 命名空间此前只有 MessageDigest ⇒ 属性落 `nest()` 兜底（不是构造函数）⇒ 两个登录按钮全废。

## 验证

- `java-shims-577.test.ts` 3/3；最小探针实测 `new Paint()` 可用、`SecureRandom.nextInt(10)` 正常。
- core typecheck 干净（★ 踩坑：`sandbox/worker-pool.ts` 是模板串，注释里写反引号会把字符串提前截断）。
---

# 2026-10-23 续 4（`#578`~`#582`：书院发现页/正文的五个引擎缺口）

> 用户口径：「接下来重点放在引擎能力的优化，补全上来，以下均为书院→发现页-书源实际使用情况」。
> 每条都先复现、再定位到我们自己的判据（不是「站点改版」），并补回归锁。

| 编号 | 源 / 症状 | 真因 | 修法 |
|-|-|-|-|
| `#578` | 📷🔞HentaiCosplay：目录 `Illegal hexadecimal character "/" at index 0` | 源把 tocUrl 写成 `data:;base64,<url>,{"type":""}`；上游判据是 `type != null`（空串也算），我们写成 `trim() !== ''` ⇒ 按文本返回 URL，`hexDecodeToString` 必炸 | `engine.ts` 改 `bodyAsHex = typeOptRaw != null`（url-type-hex 锁 4/4） |
| `#579` | 📚聚合书库：分类 `ERROR：Malformed URL` | `parseExploreKinds` 的 JS bindings 缺 Legado 必带的 `baseUrl` ⇒ `java.connect(baseUrl,…)` 拿到 undefined | 补 `baseUrl: env.baseUrl`（工坊探针同步） |
| `#579` | 📥苦瓜书盘：分类「没有内容」，工坊试跑全通 | 真跑 `fetchRuleUrl` 没实现 `<1,2,3>` 页码模式 ⇒ `<,index_1.html>` 被 `new URL()` 编码成 `%3C,…%3E` ⇒ 404 | 把 `pickPagePattern` 提为 core 叶子（唯一实现），引擎在绝对化前替换 |
| `#580` | 🔞Linpx：发现页无卡片 `Cannot read properties of null (reading '0')` | `java.webView` 静态兜底返回**裸 JSON**，源 jsLib 期望浏览器 JSON viewer 的 `<pre>[{…}]</pre>` | `asWebViewDocument()`：裸 JSON 包 `<pre>`；渲染失败回落静态抓取（js.ts 两处） |
| `#581` | 🎨笔趣漫画：正文「本话图片加载为空」 | `asString` 对元素取 `textContent`，`<img>` 的 textContent 为空（worker 侧还是 `[object Object]`）⇒ raw 没有被抽的 `<img>` | 元素 / 元素描述符按 Legado `result.toString()` 取 `outerHTML` |
| `#582` | ⭐七猫[官方]：段评/本章说/神评/书评不显示 | 源无 `ruleReview`，评论面板由 jsLib 自绘，点击调 `java.showBrowser(url, html)`；该 API 缺失（Proxy 空函数） | L1 / worker / 页面内 java 垫片三处补 `showBrowser`（html→data URL，http base 补 `<base href>`，走 `browser` 通道） |

## 验证

- core **926/926** · engine-legado **247/247**（含新增 `explore-url-579` 2 条）· web 541/541 · 三包 typecheck 干净。
- 新增锁：`page-pattern-webview-579` 2/2 · `java-showbrowser-582` 3/3 · `url-type-hex` 4/4。
- ★ 模板串纪律：`sandbox/worker-pool.ts` 注释里写反引号会把模板串提前截断（本轮踩过，已记入）。

## 留账

- 七猫评论面板的**气泡图渲染与 `callBackJs`**：`showBrowser` 已就位，但正文文本抽取仍把 `<img>` 归一为 `[图]`，
  且 `ruleContent.callBackJs` 尚未接成用户动作 ⇒ 段评气泡不可见、书评入口点不到。属**源自绘 UI 渲染通道**，
  需单独立项（沙箱渲染 + 点击回调），不在本轮范围。