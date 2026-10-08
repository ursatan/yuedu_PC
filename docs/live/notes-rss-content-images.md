# 笔记 · RSS 正文图片通路（`#345` / `#348` / `#349` / `#350`）

> 症状族：**订阅源正文里图片全部失败 / 竖排 `undefined` 破图**（24 凹凸系列为主）。
> 结论一句话：**「图不在抽取到的 HTML 里」和「图在但被防盗链」是两类完全不同的问题**，修法也不同。
>
> ★ **`#349` 结论（2026-10-08，推翻 `#345` 的修法位置）**：装饰期改写（`decorateRssHtml`）
> **已从两条渲染通路撤除**；资源改写**唯一归壳里的 `buildResourceBridge`**。理由见第五节。

## 一、两类根因（必须先分清）

| 类 | 现象 | 真因 | 修法 |
|-|-|-|-|
| **A. 防盗链** | HTML 里有 `<img src="…/LoadImage.ashx/…">`，能选中，但浏览器 `403` | 站点按 `Referer`/跨域拒直连（`LoadImage.ashx` 裸取 403、经 `/api/proxy` 200） | 把资源地址改写成 `/api/proxy?...`（**运行期**，壳里的桥） |
| **B. 图不在 HTML 里** | 抽取出的 HTML **一个 `<img>` 都没有** | 图由**源规则的内联脚本**运行期生成 | 代理改写**无从下手**（静态层面）；需 `@all` 保留脚本，让壳里跑 |

`#345` 的交付覆盖了 A，但**位置错了**；`#349` 纠正位置。
`#348` 是 B：图**连 DOM 都没有**，只在数据里 —— 但**数据可以由源脚本自己解开**（见第三节）。

## 二、A 类：唯一实现（`#349` 起）

**只有一处**：`apps/web/src/utils/html-shell.ts` 的 `buildResourceBridge(origin, sid, base)`。

- 用 `MutationObserver`（`childList` + `attributes`）+ `setInterval(1200)` + `load` 兜底，
  把 `img` 的 `src`/`data-original`/`data-src`/`data-lazy`/`data-echo` 与 `video|audio|source|iframe|embed` 的 `src`/`poster` 改写到代理。
- **相对地址**（`/LoadImage.ashx/…`）按 `document.baseURI`（`<base href>`）解析为绝对后改写。
- **占位图跳过**（`/grey.gif`、`about:blank`）：站点用 `src` 作「是否已加载」判据的 `jquery.lazyload` **不能被破坏**。
- **同值不写回**（`#350`）：`setAttribute` 即使写同值也产生 attribute mutation ⇒ 自激死循环。**这是必修项。**

## 三、B 类：真数据取证（`#348`，已归因）

真页面实测（`https://www.24ao.cc/Articles/Content/3536.html`，`200` / `31,691 B`）：

- **`rawContent` 出现 0 次**；`gallery-section` 0 次；`.content-container` **在**。
- 图集**不在 DOM 的 `<input>` 里**，而是**在源规则自己的脚本字符串里**：

```html
<!-- 源 ruleContent 原样（5 个源一致：24凸凹吧 / 24凹凸 / 凹凸 / AI24 / myao） -->
<div id="box" class="gallery-section">
<script>
  box=document.getElementById("box");
  var html;
  data="{{@@#imgData@value}}";              <!-- ← 引擎在此处填入 <base64 竖线分隔 126 段> -->
  imgs = data.split("|");
  for (let i = 0; i < imgs.length; i ++){ html += '<img src="'+atob(imgs[i])+'" />'; }
  box.innerHTML+=html;
</script>
</div>
```

- 每段 base64 解出来是 **相对路径** `/LoadImage.ashx/<加密名>.jpg`。

### 3.1 引擎侧已正确（实测）

`/api/run` 对 `https___www.24ao.cc_` 调 `content`：

```
htmlLen = 20991
含 intro-section(简介) = true          ← 用户报「简介没了」= 装饰期改写造成的假象，撤销后回归
含 imgData             = true（脚本内 data="L0xvYWRJbWFnZS5hc2h4…"，126 段）
media                  = null          ← 未被误判为媒体
htmlBaseUrl            = https://www.24ao.cc/Articles/Content/3536.html
```

### 3.2 「凹凸吧」(tuao.cc) 是**唯一异类** —— **源自身规则错误**

| 源 | ruleContent 图集部分 | 引擎表现 |
|---|---|---|
| 24凸凹吧 / 24凹凸 / 凹凸 / AI24 / myao | `{{@@#imgData@value}}` + `atob` 脚本 | ✅ 正确（`htmlLen=20991`） |
| **凹凸吧 (tuao.cc)** | `{{@@#rawContent p img@html}}` | ❌ **该容器在站点不存在 ⇒ 恒空** |

⇒ **不是引擎缺陷，也不该改引擎**（改 = 给单个站点写特例）。tuao 的正文只剩 `intro-section`（`htmlLen=2508`）。
※ `24凹凸 (https://www.24ao.cc)` 是 `singleUrl:true` 的旧式单页源，与「24凸凹吧」重复，非图集源。

## 四、决定性 A/B（2026-10-08，真浏览器 Edge headless + CDP）

### 4.1 lazyload 破坏（`#349` 的撤销依据）

用**真实站点页**的 6 个 `class="lazyimg"`（`src="/grey.gif"` + `data-original="…"`）：

- `decorateRssHtml` 对**每个** `img[src]` 无差别改写 ⇒ `src` 变成 `/api/proxy?u=…grey.gif`。
- 站点 `jquery.lazyload` 按 **`src` 是否占位** 判「要不要换真图」⇒ 占位被换掉 ⇒ **真图永不换上**。

### 4.2 壳 + 桥（现在的实现）—— 真页 126 图

把**引擎产出的 20991 字节 html**（含 `#imgData` 脚本 + 126 段 base64）原生渲染：

| 臂 | `img` 数 | 已改写为代理 | 相对残留 | 页面 |
|---|---|---|---|---|
| `raw`（无壳无桥） | 126 | 0 | 126 | 正常 |
| `nobridge`（壳、`origin=''`） | 126 | 0 | 126 | `readyState=complete` |
| **`shell`（壳 + 桥，现行）** | **126** | **126** | **0** | `readyState=interactive` ✅ |
| `old`（`decorate` + 壳 + 桥） | 126 | 126 | 0 | 正常 |

★ 关键：**源脚本成功注入了 126 张图**（`boxImgs=126`）—— 说明「简介 + 完整套图」通路是通的；
桥把 **126/126** 全部改写为 `/api/proxy?u=https://www.24ao.cc/LoadImage.ashx/…`。

### 4.3 单次抓取（`#346` 顺带修）

`/api/diag` 的 `net.requests` 增量：一次 `content` 调用 =

| 版本 | delta |
|---|---|
| 修前 | **2**（`fetchArticleContent` 被调两次） |
| 修后（`#349` 一并） | **1** |

## 五、为什么资源改写必须在**运行期**（`#349` 的三条理由）

1. **装饰期会破坏懒加载**：无差别改写 `src` ⇒ 站点占位判定失效（4.1 实测）。
2. **同一判据写两处必然漂移**（`#247`/`#312` 铁律）：桥已能覆盖静态 + 动态，装饰期是重复实现。
3. **装饰期只能做静态猜测**：`DOMParser` 看不到运行期节点 —— 而 24 系列的图**全部**是运行期生成的。

⇒ 桥成为**唯一实现**；`rss-html.ts` 转**死代码**（生产构建 tree-shaking 已剔除，
`grep -c decorateRssHtml dist/assets/index-*.js` = **0**），文件保留 + 头注更正，**不得再接回渲染通路**。

## 六、`#350`：无限回路（必修）

`fixEl` 原实现无条件 `el.setAttribute(a, prox(v))`。Chromium 对**同名同值**的 `setAttribute`
**仍会**产生 `attribute` mutation record ⇒ 再次触发 `fixEl` ⇒ **自激**。

症状（实测）：壳页加载后 `Runtime.evaluate` **永不返回**，CDP 看门狗 40s 超时；`Page.navigate` 后页面不可脚本化。
修：**只在值真变了才写回** — `if(p&&p!==v) el.setAttribute(a,p);`

断言（真跑源码，非复制实现）：10 条 **ALL PASS**，含「同值不写回（第一次写 1 次，第二次写 0 次）」。

## 七、复现命令（临时实例，勿碰 3000）

```bash
# 起临时实例（3500 + 数据目录副本 + 全 BOOK_DIR/CMS_DIR/KV 变量）
PORT=3500 YUEDU_DATA_DIR=F:/yuedu_PC/.tmp-r2/data \
  YUEDU_BOOK_DIR=... YUEDU_CMS_DIR=... YUEDU_KV_FILE=... \
  NODE_OPTIONS=--no-network-family-autoselection \
  node --experimental-strip-types apps/desktop/server-bundle.mjs

# 走 /api/run（body 用 sourceId 不是 sourceUrl；content 的 id = 列表项的 payload JSON 串）
curl -s --noproxy '*' -X POST http://127.0.0.1:3500/api/run \
  -H 'Content-Type: application/json' \
  -d '{"sourceId":"https___www.24ao.cc_","action":"content","id":"<payload JSON>"}'

# 单次抓取判据：一次 content 前后 /api/diag 的 net.requests 增量应为 1
```

