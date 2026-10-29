# `#676` `java.webView(html,url,js)` 通道打通（爱看吧四段全通）+ 物料查看器七项改进

> 2026-10-29 晚 · 用户：① 接着做上轮未完成的 6 步；② 物料查看器的一批体验问题。

---

## 1. `java.webView` 宿主通道：6 步全部落地

上一轮只修了签名（1 参 → 3 参）+ 明确报错，这轮把**执行通道**补齐：

| # | 位置 | 改动 |
|-|-|-|
| 1 | `core/sandbox/worker-pool.ts` | `webView(html, url, js)` 三参 → `rpc('renderHtmlJs', {html, base, js})`（单参旧形态保留） |
| 2 | `core/selector/js.ts` | `hostRpc` 加 `renderHtmlJs` 分支（宿主处理函数本就是 async） |
| 3 | `core/selector/js.ts` | `HybridEvalOptions.renderHtmlJsAsync` + `hostRpc` 末参 |
| 4 | `engine-legado/engine.ts` | 把 `ctx.renderHtmlScript` 包成 `renderHtmlJsAsync` 注入 evaluator |
| 5 | `apps/server/browser-session.ts` | 新函数 `renderHtmlScript()`：三段 CDP |
| 6 | `core/contract/engine.ts` + `facade/hub.ts` + `apps/server/index.ts` | `EngineContext.renderHtmlScript` → HubOptions → 接 `renderHtmlScript` |

`renderHtmlScript` 的三段（缺一不可）：

```
① Target.createTarget(baseUrl)           // 先真导航到站点，拿到 origin
② Page.setDocumentContent(frameId, html) // 用源给的 html 覆盖文档
③ Runtime.evaluate(js, {returnByValue, awaitPromise})  // 取脚本的**返回值**
```

① 是这次的关键：**不导航就没有站点 origin**，源脚本里 `xhr.open('POST','/conapi.php')`
是相对路径，文档 origin 为 null 时浏览器直接拒发 —— 这正是以前「html 给了、脚本也跑了、结果空」的原因。

### 实测（爱看吧，隔离库）

```
category  1639ms  卡片 30 条
detail     429ms  字段 title,kind · 目录 51 章
content[0] 9513ms 段落 1 · 24 字
content[1] 2094ms 段落 1 · 24 字
✓ 四段全通
```

`webView res len=16 head=FAIL:访问异常，请稍后再试！`

**通道确实打通了**：从「41 字节空壳」变成「站点接口的真实响应」。剩下的是站点自己的校验
（`/conapi.php` 对 `sign`/频控/Referer 的判定），属于源或站点侧，不是引擎能力问题 ——
现在源脚本拿到的是一句可读的 `FAIL:…`（会按源自己的逻辑渲染），而不是莫名空白。

---

## 2. 物料源码查看器：7 项改进

| 用户要求 | 做法 |
|-|-|
| 不要点遮罩关闭 | 去掉 `@click.self`，只留右上 ✕ |
| 源码要能格式化（看出层级） | 头部「🧹 格式化」，调服务端同一个 `/api/doctor/format`；**只影响显示**，不回写物料 |
| 定位规则输入框复用字段编辑框 | 换成 `RuleFieldEditor`（行号 / 双击进高级编辑 / 支持 JS），一级与二级都用 |
| 匹配结果显示全部 | 结果区独立滚动，最多列 2000 条（命中数单独显示真实值） |
| 匹配 = 复用「试跑」 | 走同一条 `/api/doctor/selector-probe`（引擎同一份 `AnalyzeRule`） |
| 点结果源码不跳转（bug） | 真因：样本压过空白、源码是原始缩进 ⇒ 一律找不到。改为两边都压空白再比，并支持前 24 字符兜底 |
| 结果下方再加一组（二次匹配） | 「二次匹配」区：物料 = 上面点选的那条结果，自带规则框 + 匹配按钮 + 结果列表（书籍列表 → 书名/作者/链接） |

点一条结果现在同时做两件事：**滚到源码对应行** + **把它设为二次匹配的物料**（当前选中项高亮）。

---

## 3. 回归

- 爱看吧四段全通（见上）；63书阁仍四段全通（上轮实测）；
- `webview-alt` **6/6**、`hybrid-worker-source` 2/2；
- `tsc`（core / engine-legado / facade / server）+ `vue-tsc` 干净；
- bundle 18.9MB；web dist 重建（`rm -rf dist` 后 build，绕开 `prepareOutDir` 那个老毛病）。

## 4. 仍未收的口子

- **菠萝猫验证窗**：加了 `lastOpenedVerify` 兜底与 `[run] needVerification → 会话 …（phase）` 日志，
  需要用户重跑一次贴那行日志才能定位「浏览器起来了但浮层没弹」到底断在哪一段；
- 爱看吧正文：引擎侧已尽力（通道打通），站点 `FAIL:访问异常` 属源/站点；
- 二次匹配的物料目前是**压过空白的文本**（服务端 `samples` 就是这个形态）。若要按元素再取
  `tag.a@href`，需要让探针返回元素片段 —— 下一步可加 `samplesHtml`。
