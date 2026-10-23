# 2026-10-23（源自绘 UI 渲染通道：`#583`）

> 用户口径：「补全『七猫』相关『渲染通道』问题，立项；可以先查看上游 legado 作为参考；其余项我先自行复测。」
> 参考源：`data/sources/book-482/https___api-bc.wtzw.com_____API.json`（书源 `⭐七猫[官方]v3.9.61✨`）。

## 缺陷形态（从源规则本身取证）

七猫的段评 / 本章说 / 神评 / 书评**不是普通规则字段**，而是 jsLib 自绘：

| 入口 | 源侧实现 | 表现 |
|-|-|-|
| 段评气泡 | `qmC_AppendComments()` 在每段末尾追加 `<img src="data:image/svg+xml;base64,<svg>,{"style":"text","type":"qmpl","click":"qmC_OpenComment(…)"}">` | 旧路径把 `<img>` 换成 `[图]` ⇒ 评论「一个都看不到」 |
| 本章说 / 神评 | `qmC_ChapterPreviewImage` / `qmC_GodImage`（`style:"FULL"` 整宽条） | 同上 |
| 书评 / 定制按钮 | 详情页 `customButton` + `eventListener` ⇒ `ruleContent.callBackJs` 的 `clickBookName` / `clickCustomButton` → `qmOpenBookReview` | 本仓没有「源按钮」入口 ⇒ 永远不会触发 |
| 点击之后 | `java.showBrowser('https://api-cmnt.wtzw.com/', html, '<js>', '<options>')` | `#582` 已补 API，但缺「谁去执行 click」与「面板谁来开」 |

关键取证：`click` 片段调的是**源 jsLib 的函数**，函数里还有签名请求（`qmC_Headers` / `qmC_UrlSign`）与
`source.get/put`（设备指纹、token 缓存）⇒ **浏览器侧不可能执行**，必须在引擎里跑。

## 三段式实现（缺一不可）

| 段 | 落点 | 内容 |
|-|-|-|
| ① 内容渲染 | `engine-legado` 的 `optionImagesHtml` / `parseOptionImageSrc` | 文本正文命中「选项图片」时**额外**下发 `UnifiedContent.html`（`paragraphs` 照旧 ⇒ TTS / 缓存 / 字数都不受影响）；把源给的**裸引号**标签重写成合法标签：`src`（纯 data URL）+ `data-yuedu-ui`（HTML 转义后的选项 JSON）。不命中 ⇒ 返回空串，普通文本源零回归面 |
| ② 壳层桥 | `apps/web/src/utils/html-shell.buildImageOptionBridge` | 读 `data-yuedu-ui`，按 `style` 加 `yuedu-opt-text`（行内 1.25em）/ `yuedu-opt-full`（整宽条）；打 `data-yuedu-optimg` 标记；点击 `postMessage {yueduSourceUi:{click,type}}`。**必须注入在资源改写桥之前**（否则 data URL 会被送去做「图片解密」= 裂图） |
| ③ 点击回引擎 | `POST /api/source-ui/eval` → `hub.evalUiAction` → `LegadoEngine.evalUiAction` | 在**该源的真实环境**里求值（同一份 `makeEnv`：jsLib / 源桩 / 登录头 / 请求栈）；返回 `java.showBrowser` 记录的 `browserUrl`（data URL）+ 脚本返回值 + toasts |

前端：`ReaderOverlay` 收 `yueduSourceUi` → 调端点 → `InAppBrowser` 打开面板；详情页按源的
`customButton` / `eventListener` 出「📌 源按钮 / 可点书名」（`event` 交服务端取 `ruleContent.callBackJs`，
前端**不持有源 raw**）。面板里的 `qmRun`（加载更多 / 回复）由 `buildSourceRunBridge` 定义成 Promise，
经 `InAppBrowser` 的 `yueduSourceRun` RPC 回引擎求值（Legado `showBrowser` 第三参 `run` 的等价物）。

## 关键判断（防复发）

- **裸引号必须重写**：`JSON.stringify` 的选项 JSON 里是全角引号 `"`，浏览器 HTML 解析会在 `{` 后第一个引号处
  把 `src` 截断 ⇒ 选项全丢。引擎侧按字符串索引切（正则 `"([\s\S]*?)"` 会在第一个内部引号收尾，贪婪版又跨标签）。
- **不绑 `java: env.javaExtra`**：`javaExtra` 只是几个 hook，覆盖求值器的完整 `java` 桩会让
  `java.showBrowser` / `java.ajax` 消失（七猫点击第一跳 `typeof java.showBrowser === 'function'` 直接 false）。
- **`htmlBaseUrl` 只给 http(s)**：七猫章节 URL 是 `data:;base64,<cid/cmd5>,{"type":"qm"}`，当 `<base href>`
  毫无意义，还会把站点定制的「当前页地址」变成 data URL。
- **面板 RPC 不能塞进正文宿主**：面板由 `InAppBrowser` 承载（认识 data URL），它的 `onMessage` 已按
  `webFrame` 过滤来源 ⇒ RPC 回填不会串到其它 iframe。

## 验证

- 新锁：engine-legado `ui-render-583.test.ts` **4/4** · web `html-ui-bridge-583.test.ts` **3/3**。
- 回归：core **929/929** · engine-legado **251/251** · web **544/544** · facade **83/83** · server **160/160**；
  `pnpm -r typecheck` 干净。
- 真机（真实网络，七猫 `search→detail→content`）：
  - 正文 `paragraphs` 41 段、`html` 4,335 字（含 `data-yuedu-ui` 按钮）；
  - 点「本章说」 ⇒ `value=true`，面板 data URL **11,138** 字（`api-cmnt.wtzw.com` 真实评论已进 HTML）；
  - 详情页「源按钮」（`clickCustomButton`） ⇒ 书评面板 **11,102** 字。
- jsdom 真跑壳层桥：`data-yuedu-optimg=1`、`class=yuedu-opt-text`、`src` 已剥离选项、点击上报
  `{"yueduSourceUi":{"click":"qmC_OpenComment(\"chapter\",\"1\")","type":"qmpl"}}`。
- 临时端口（3199）+ 重打的 bundle 冒烟：`/api/sources` 带出 `customButton/eventListener=true`；
  `POST /api/source-ui/eval` 两条入参（`code` / `event`）均返回面板地址。
- 产物：web dist 重建并同步 `apps/desktop/web-dist`；`apps/desktop/server-bundle.mjs` 重打（18.6MB，补丁 3/3）。

## 留账

- 带选项图的章节走 `html`（`<iframe srcdoc>`）⇒ 该章**不支持划线高亮 / 分页模式**；
  TTS 用 `paragraphs`，仍可用。若要两者兼得，需要把「标记」机制下沉到纯文本渲染器（另立项）。
- 面板里的 `qmRun` 只能覆盖「七猫这套约定」（`window.qmRun`/`window.run`）；别的源若换名，需要再抽象。
