# 笔记 · RSS 正文图片通路（`#345` / `#348`）

> 症状族：**订阅源正文里图片全部失败 / 竖排 `undefined` 破图**（24 凹凸系列为主）。
> 结论一句话：**「图不在抽取到的 HTML 里」和「图在但被防盗链」是两类完全不同的问题**，修法也不同。

## 一、两类根因（必须先分清）

| 类 | 现象 | 真因 | 修法 |
|-|-|-|-|
| **A. 防盗链** | HTML 里有 `<img src="…/LoadImage.ashx/…">`，能选中，但浏览器 `403` | 站点按 `Referer`/跨域拒直连（`LoadImage.ashx` 裸取 403、经 `/api/proxy` 200） | 把 `<img>` 的 src 改写成 `/api/proxy?...` |
| **B. 图不在 HTML 里** | 抽取出的 HTML **一个 `<img>` 都没有** | 图由页面 **JS 运行期生成**（或规则选中的容器根本不存在） | 代理改写**无从下手**；见第三节 |

`#345` 的交付覆盖了 A（装饰期改写静态 img）+ 半覆盖 B 的一种子形态（脚本**运行时插入 DOM** 的 img，用 MutationObserver 兜）；
`#348` 是 B 的**另一种**子形态：图**连 DOM 都没有**，只在数据里。

## 二、A 类：两层修（已交付 `#345`）

1. **装饰期** —— `apps/web/src/utils/rss-html.ts` 的 `decorateRssHtml`：
   把静态 `<img src>` / `<source src>` / `<video poster>` 改写成 `/api/proxy`，并**删掉 `srcset`**（否则浏览器可能仍走原址）。
2. **运行期** —— `apps/web/src/utils/html-shell.ts` 的 `buildResourceBridge(origin, sid)`：
   用 `MutationObserver` 监听 `childList` + `attributes`（`src`/`data-src`/`data-original`/`poster`/`srcset`），
   把**脚本动态插入**的图片也改写到代理。★ 与 NET 桥**分开注入** —— 「要不要改写图片」和「页面有没有脚本」是两件事，
   绑在一起会让无脚本页面漏掉静态图。

## 三、B 类：真数据取证（`#348`，tuao.cc 凹凸吧）

真页面（`https://www.tuao.cc/Articles/Content/3536.html`）实测：

- `200` / `31,685 B` / `<img>` **9 个** / **`rawContent` 出现 0 次** / `gallery-section` **0 次**。
- 源规则写的是 `{{@@#rawContent p img@html}}` ⇒ 选择的 `#rawContent` **在页面里不存在**（正文容器实际是 `.content-container`）。
- 真正的图集在页面里长这样：

```html
<input type="hidden" id="imgData"
       value="L0xvYWRJbWFnZS5hc2h4L1Fm...|L0xvYWR...|...（竖线分隔的 base64 段）">
```

- 每段 base64 解出来是 `/LoadImage.ashx/<加密名>.jpg`；`<img>` 元数据里 `src` 是占位 `/grey.gif`，
  真值在 `data-original`（`class="lazyimg"`）。
- 也就是说：**图由页面 JS 读 `#imgData` → base64 解码 → 建 `<img>`**，服务端静态抽取**一个都拿不到**。

**为什么代理层修不了**：`decorateRssHtml` 面对的 HTML 里没有 img 可改；iframe 里也没有 `#imgData`
（服务端只回规则抽取结果，不回整页），所以 `buildResourceBridge` 也观察不到任何东西。

### 待定（尚未归因完）
1. **源规则写错站点**：`#rawContent` 与当前站点 DOM 不符 ⇒ 属源侧，不该改引擎。
2. **需渲染层解码**：走 WebView/渲染层拿整页，让页面 JS 自己把图画出来（再靠 A 类代理改写）。
3. **引擎缺 `imgData` 通路**：把「隐藏 input 里的 base64 图集」当成一种已知形态支持（**风险：等于给单个站点写特例，需先扫语料看有多少源这样**）。

> ★ 归因纪律：判「源侧」必须先在引擎内复现；判「引擎缺通路」必须先 `pnpm check:caps` / 扫语料**数一遍有多少源**，
> 不能凭一个站点就加特例。

## 四、复现命令（临时实例，勿碰 3000）

```bash
# 起临时实例（3400 + 数据目录副本 + 全 BOOK_DIR/CMS_DIR/KV 变量）
PORT=3400 YUEDU_DATA_DIR=... node --experimental-strip-types apps/desktop/server-bundle.mjs
# 走 /api/run（注意 body 用 sourceId 不是 sourceUrl；content 的 id = 列表项的 payload JSON 串）
curl -s --noproxy '*' -X POST http://127.0.0.1:3400/api/run \
  -H 'Content-Type: application/json' \
  -d '{"sourceId":"https___www.tuao.cc","action":"content","id":"<payload JSON>"}'
```
