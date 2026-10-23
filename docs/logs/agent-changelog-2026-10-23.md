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
| ① 内容 | `engine-legado` 的 `extractFromRaw` / `parseOptionImageSrc` | 先把选项图换成哨兵，再做文本清理：正文仍是 `paragraphs`（**不发 html**），选项图抽成 `uiMarks[{para,img,click,type,style,label}]`；普通插图照旧 `[图]`，普通文本源 `uiMarks` 为空 ⇒ 零回归面 |
| ② 正文渲染 | `ReaderOverlay` | 段评气泡（`style:'text'`）放进 `<p>` 末尾、神评/本章说/书评（`full`）放段后或章末；`<img>` **没有文本节点** ⇒ 划词/高亮的字符偏移与 `paragraphs` 一字不差。气泡 1.05em、整宽条 `max-height:36px`（用户 2026-10-23：太大太高 ⇒ 收一半） |
| ③ 点击回引擎 | `POST /api/source-ui/eval` → `hub.evalUiAction` → `LegadoEngine.evalUiAction` | 在**该源的真实环境**里求值（同一份 `makeEnv`：jsLib / 源桩 / 登录头 / 请求栈）；返回 `java.showBrowser` 记录的 `browserUrl`（data URL）+ 脚本返回值 + toasts |

前端：正文按钮点击 → 调端点 → **半宽** `InAppBrowser`（`compact`，920 → 460px）打开面板；
详情页按源的 `customButton` / `eventListener` 出「📌 源按钮 / 可点书名」（`event` 交服务端取
`ruleContent.callBackJs`，前端**不持有源 raw**）。面板里的 `qmRun`（加载更多 / 回复）由
`buildSourceRunBridge` 定义成 Promise，经 `InAppBrowser` 的 `yueduSourceRun` RPC 回引擎求值
（Legado `showBrowser` 第三参 `run` 的等价物）。

> ★ **第一版被否决后的返工**（用户 2026-10-23 复测）：
> 第一版让引擎在选项图出现时额外下发 `html`，前端走 `<iframe srcdoc>` ⇒ 书籍正文**丢了
> 阅读样式（间距/排版/字号/背景）、划词工具、高亮、分页**。用户只要「正文照旧 + 评论按钮」
> ⇒ 改为 `uiMarks` 文本模式（上面的 ①②）。`buildImageOptionBridge` 保留，只服务
> 「订阅源/组装型的真 HTML 正文」里的同类选项图（七猫书籍正文不经过它）。

## 关键判断（防复发）

- **不要为几个按钮把整章切 iframe**：书籍正文的阅读体验（样式/划词/高亮/分页）优先级更高；
  只有**源自己给的就是 HTML 文档**（订阅源/播放器）才走 `<iframe>`。
- **按钮必须是 `<img>`，不能是 `<span>`**：`<span>` 的 label 会成为文本节点 ⇒ 划词区间与
  `paragraphs` 偏移错位（高亮/搜索定位全歪）。
- **裸引号必须按字符串索引切**：`JSON.stringify` 的选项 JSON 里是裸 `"`，正则
  `"([\s\S]*?)"` 会在第一个内部引号收尾，贪婪版又会跨多个 `<img>` ⇒ 只能扫标签边界。
- **不绑 `java: env.javaExtra`**：`javaExtra` 只是几个 hook，覆盖求值器的完整 `java` 桩会让
  `java.showBrowser` / `java.ajax` 消失（七猫点击第一跳 `typeof java.showBrowser === 'function'` 直接 false）。
- **面板 RPC 只认 data URL 页面**：`InAppBrowser` 也会打开真实站点；对 http 源放行
  `yueduSourceRun` 等于给任意网站一个「在源引擎里执行 JS」的入口。

## 验证

- 新锁：engine-legado `ui-render-583.test.ts` **4/4**（含「不发 html / 段落干净 / uiMarks 归属」）·
  web `html-ui-bridge-583.test.ts` **3/3**。
- 回归：core **929/929** · engine-legado **251/251** · web **544/544** · facade **83/83** · server **160/160**；
  `pnpm -r typecheck` 干净。
- 真机（真实网络，七猫 `search→detail→content`）：
  - 正文 `paragraphs` **40 段、`html` 为空**（本章说不再变成 `[图]` 段落）；
  - `uiMarks` 1 条：`{para:-1, style:'full', type:'qmpl-chapter-preview', label:'本章说', img 810 字}`；
  - 点「本章说」 ⇒ `value=true`，面板 data URL **11,138** 字；书评面板 **11,102** 字。
- 临时端口（3199）+ 重打的 bundle 冒烟：`/api/sources` 带出 `customButton/eventListener=true`；
  `POST /api/source-ui/eval` 两条入参（`code` / `event`）均返回面板地址。
- 产物：web dist 重建并同步 `apps/desktop/web-dist`；`apps/desktop/server-bundle.mjs` 重打（18.6MB，补丁 3/3）。

## 留账

- 面板里的 `qmRun` 只能覆盖「七猫这套约定」（`window.qmRun`/`window.run`）；别的源若换名，需要再抽象。
- `qmpl-god` 的 `click` 会内嵌段落原文；若原文含 `>`，标签扫描会提前收尾（该按钮退化为 `[图]`）。
  中文正文极少命中，暂不为此加宽判据。

---

## 追加：评论按钮三问 + 详情页三区改版（`#584`，用户 2026-10-23 复测）

### 三问的结论（有真机取证）

| 现象 | 结论 | 证据 |
|-|-|-|
| 段评气泡未显示 | **源侧没数据**（不是没渲染） | 对《斗春归》与《离婚后，高冷女总裁跪求复婚》各查 4~6 章：`qmC_ParagraphBubbles` 返回 `{}`（`content_md5` 与 toc `cmd5` 相同，已交叉验证）；`md5` 桥正常（hutool/java/qmC 三路都得到同一 MD5） |
| 本章说只有第一章有，切章消失 | **缓存 bug**（已修） | 后台预缓存 `fetchAndCacheChapter` 落盘时漏写 `uiMarks` ⇒ 第 2 章起命中旧记录、字段缺失。修：① 两个写缓存入口都写 `uiMarks: r.uiMarks ?? []`；② 命中时**字段不存在即视为未命中**（旧缓存自愈），`[]` 表示「确实没有按钮」 |
| 书评 / 神评未见 | 书评：**源当前版本正文里没有该书评条**（只有详情页 `callBackJs` 入口）；神评：**依赖段评数据里的 `gid`**（同段评，当前为空） | `qmC_BookReviews` 本身有数据（total 2140 / items 18）；详情页「📌 书评」可打开 11,102 字面板。正文 `qmC_AppendComments` 末版只拼「段评 / 神评 / 本章说」，无书评条 |

### 详情页三区改版（`#584`）

- **标题栏**：固定文案「书籍详情」；只留 `刷新`（原「刷新详情」）/`🧹 清缓存`/`关闭`；
  `加入书架` 移入「分组」行、`来源名称`/`换源` 移入「来源」行、`最大化` 详情页移除（阅读页保留）。
- **上区**：左右 1:2；封面 **96×130 → 192×260**（×2）；右侧逐行：书名（21px）/ 作者 / 来源（点名字进规则工坊 + 换源 + 📌 书评）/ 最新 / 分组（分组名 + 设置分组）/ 分类。
- **中区**：简介默认 200 字（超出加 `…`）+ 右下角「展开 / 收起」；`<useweb>` 富文本按 168px 高度折叠（不切标签），展开恢复自适应高度。
- **下区**：目录结构不变。
- **遮罩**：详情态 `rgba(0,0,0,.5)` + `backdrop-filter: blur(10px)`（原为纯压暗、能看清下方页面）；面板本身不模糊。
- **分组**：复用 `AddToShelfDialog`，`设置分组` 未入架时确认即自动入架（`r.addToShelf(groupId)` 本身兼容「已在架只改分组」）。

### 验证

- web typecheck 干净；web 全量 **544/544**。
- 真机取证见上表（评论 API 响应、多章 `uiMarks` 计数）。

### 详情页二次微调（用户 2026-10-23 复看）

- **封面**：改用共用 `CoverImage`（与发现页/书架同一份「加载中占位 → 真图 → 失败默认封面」），不再只在有封面时才渲染。
- **按钮归位**：`开始阅读 / 继续阅读` + `加入书架 / 删除书籍` 一行放在上区「分类」行下方；
  「继续阅读」判据 = `lastReadIdx` 指向非卷章节，否则从 `firstReadableIndex()` 开始（与卡片「阅读」同一判据）。
  原「移出书架」文案改为「删除书籍」。书评按钮回到书名右侧。
- **上区对齐**：封面 192×260，右栏 `min-height:260px` + `space-between`，两栏等高、行距铺满。
- **字号 ×1.5**：信息区 13→19.5px、书名 21→31px（按钮 15px，避免撑破行）。
- **分类**：恢复胶囊 `tag` 样式（原来就是主题里的 `.tag`）。
- **留白**：三区加 `det-wrap`，左右各再收 10px。
- **简介**：中区宽 70% 居中；`RichIntro` 新增 `indent` 模式（按行成段 + 首行缩进 2em），不再丢分行/缩进观感；富文本仍按高度折叠。
- 验证：web typecheck 干净 · 544/544；web dist 已重建同步 `web-dist`。

---

## 9. `#525` + `#585`~`#590`（用户 10-23 晚间实测七项，当轮闭环）

### 9.1 #525：context 化改默认（观察期满）

10-21 起观察 2 天无异常 ⇒ 按挂账约定执行「无异常 ⇒ 默认改为开」：
`browserContextEnabled()` = `ctxModeOverride ?? env !== '0'`（缺省 **true**；
`YUEDU_BROWSER_CONTEXT=0` 钉死关，设置页 override 优先）。同步 4 处写着
「默认关」的过期注释。本机配置观察期已是 `context:true` ⇒ 无行为突变。
新锁「三途径优先级」防默认值被静默改回。browser-session 11/11。

### 9.2 #585~#590：六项实测反馈（两笔提交）

**详情页/web（`cf15142`）**：
- `#585` 书名可点开书评 —— `clickBookName` 事件服务端早支持、前端漏绑；
  同 gate 下补提示文案「💡 点击书名、定制按钮可查看书友评价」。
- `#586` 简介区宽 70% ⇒ **80%**。
- `#589` 从详情页开阅读界面时，界外遮罩保持 `.5` 黑 + 10px 高斯模糊
  （`readerFromDetail`：开章前一刻详情页在显示 ⇒ 不换 `rd-view` 基样式）。
- `#590` 外壳两 bug：最大化态不再传染回详情页（chapter 转空复位）；
  详情面板钉 92vh，不因目录少就缩高（窗口变小仍自适应）。

**引擎（`aac9a49`）**：
- `#587` `Packages.android.graphics.Rect` 垫片：宿主 `makeRectCtor()` +
  `drawBitmap` 六参重载（srcRect 区域按 Android 语义缩放进 dstRect）；
  worker 模板 Rect + `op:'drawRegion'` RPC 回宿主唯一实现。两层锁
  （脚本级保真 + 垫片级落点）。
- `#588` HentaiCosplay 目录 0 根治：`bookData.name` 回落 payload.name
  （前端从不传 `req.title`；Legado 的书名来自搜索结果、init 非空才覆盖）。

### 9.3 #588 取证路径（「目录 0 且无 tocError」的排查法，值得复用）

1. 探针链：L1 通 → 换真 worker 池通 → 换 **data URL bookUrl**（应用真实入参）
   ⇒ 复现（只发一个请求、chapters 空、无 tocError）；
2. 排除真实 client 嫌疑：Node fetch 原生支持 `data:` URL（hex/文本都对）；
3. `YUEDU_DEBUG_DETAIL=1` 一句话定位：`[toc] 元素 title 为空被滤掉 | ct=""`；
4. 对照上游 `BookInfo.kt:68-73` + 前端 `runAction` 不传 title ⇒ 根因是
   `book.name` 无来源。

★ 教训：「目录 0 且没有 tocError」**≠** 源没产出 —— 先查章名是否被
`if (!ct) continue` 静默滤掉（这条滤除路径以前没有留痕，本次一并补了
`[toc] 元素 title 为空被滤掉` 的 debug 输出）。

### 9.4 顺带修正

`#577` 的 worker 源码级锁钉死了 `android.graphics` 命名空间的 return 语句，
`#587` 加 `Rect` 后不再匹配 ⇒ 锁同步更新（源码锁随 feature 演进，不是回归）。
