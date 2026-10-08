# 变更记录 · 2026-10-08（第 3 册 · 接手后第三批 `#349`~`#350`）

> 同日多批分册（纪律：单体超 8000 即新建 `-2`/`-3`）。第 1 册 = `agent-changelog-2026-10-08.md`；第 2 册 = `agent-changelog-2026-10-08-2.md`。

## 当日第五批（10-08 · 用户报障：24 凹凸正文更差 + 撤销 `#345`）

> 用户原话：「24凸凹系列都有完整的请求头规则（封面图片都能拿到，正文图片为什么拿不到？），
> **撤销因为24凹凸所做的更改**，现在正文结果更差了，**原本能匹配到的简介内容也没有了**。
> 阅读App端正常解析并正确显示正文图片」。

### `#349` 撤销 `#345` 的**装饰期**改写（`decorateRssHtml`）

- **归因（真浏览器 A/B，不猜）**：真实 `24ao.cc` 文章页（`200`/`31,691 B`）里图是
  `<img class="lazyimg" src="/grey.gif" data-original="/LoadImage.ashx/…">`，
  站点用 `jquery.lazyload` 按 **`src` 是否占位** 决定换不换真图。
  `decorateRssHtml` 对**每个** `img[src]` 无差别改写 ⇒ `src` 变成 `/api/proxy?u=…grey.gif`
  ⇒ lazyload 认不出占位 ⇒ **真图永不换上**（「正文更差」的直接机制）。
- **三条撤销理由**：① 装饰期破坏懒加载（上）；② 与壳里的 `buildResourceBridge` **判据重复**
  （`#247`/`#312` 铁律「同一判据写两处必然漂移」）；③ 装饰期是**静态猜测** —— `DOMParser`
  看不到运行期节点，而 24 系列的图**全部**由源脚本 `atob` 运行期生成。
- **改动**：`apps/web/src/utils/web-doc.ts`、`apps/web/src/components/ReaderOverlay.vue`
  **两处调用全部撤除**。资源改写**唯一归桥**。
- **`rss-html.ts` 转死代码**：生产构建 tree-shaking 已剔除
  （`grep -c decorateRssHtml apps/web/dist/assets/index-*.js` = **0**）。
  文件保留（归因记录 + `tests/rss-html.test.ts` 仍在跑），**头注已更正**为「无生产引用、不得再接回」。

### `#350` `buildResourceBridge` **无限回路**致页面卡死（撤销过程中新发现）

- **现象**：壳页加载后 CDP `Runtime.evaluate` **永不返回**（看门狗 40s 超时）；
  无桥的同壳文件 `readyState=complete` 正常 ⇒ 定位到桥。
- **归因**：`fixEl` 无条件 `setAttribute(a, prox(v))`；Chromium 对**同名同值**的 `setAttribute`
  **仍产生 attribute mutation record** ⇒ 再次触发 `fixEl` ⇒ **自激**。
- **修**：`if(p&&p!==v) el.setAttribute(a,p);`（值未变不写回）。
- **验证**：真跑源码（非复制实现）断言 **10 条 ALL PASS**，含「同值不写回（第一次写 1 次，第二次写 0 次）」。

### 桥能力增强（随 `#349` 一并，`buildResourceBridge(origin, sid, base)`）

- **相对地址解析**：新增 `abs()`，按 `document.baseURI`/`<base>` 解析；拒绝 `data:`/`blob:`/`javascript:`/`mailto:`/`tel:`/`#`/`about:`。
- **懒加载属性**：`img` 改 `src` + `data-original`/`data-src`/`data-lazy`/`data-echo`（**只改 `src` 会破坏 lazyload**）。
- **占位跳过**：`/grey.gif`、`about:blank` 不动。
- **兜底扫描**：`MutationObserver` + `setInterval(1200)` + `window.load` 各扫一轮。

### `#346` 顺带修：**单次抓取**

- 一次 `content` 调用原会 `fetchArticleContent` **两次**；`/api/diag` 的 `net.requests` 增量实测：
  修前 **2** → 修后 **1**。`engine.ts` 的 `content()` 改为复用唯一一次 `src`。

### 真数据验证（临时实例 3500，非 3000）

- **24 系列六源** `content`：`intro-section`（简介）**在** · `media=null` · 无错误。
  `htmlLen = 20991`（24凸凹吧/24凹凸/凹凸/AI24/myao，含 `#imgData` 126 段 base64）；
  `凹凸吧`(tuao.cc) = **2508**（其规则引用站点不存在的 `#rawContent`，**源自身规则错误**）；
  `24凹凸`(https://www.24ao.cc) = 41263（`singleUrl:true` 旧式单页源，非图集源）。
- **真页 126 图 A/B**（原生渲染引擎产出 html）：

  | 臂 | img | 已改写为代理 | 相对残留 | 页面 |
  |-|-|-|-|-|
  | `raw`（无壳无桥） | 126 | 0 | 126 | 正常 |
  | `nobridge`（壳、无 origin） | 126 | 0 | 126 | `complete` |
  | **`shell`（壳+桥，现行）** | **126** | **126** | **0** | `interactive` ✅ |
  | `old`（`decorate`+壳+桥） | 126 | 126 | 0 | 正常 |

- **测试/类型**：`engine-rss` **82/82 pass · 0 fail**；`engine-rss` `tsc --noEmit` **0 错**；`web` `vue-tsc --noEmit` **0 错**。

### 交付动作

- **服务端**：`sh apps/desktop/build-server.sh` → `server-bundle.mjs` 17.4MB（补丁 3/3）。
- **前端**：`pnpm --filter @yuedu/web build` → dist 重建（含 `p!==v` 守卫、`data-original`）。
- **需重启 `3000`**（服务端 + 前端均改）。

### 文档动作

- backlog：`#348` 改写为已归因；**新登记 `#349`/`#350`**；「下一可用号」→ **`#351`**；§0 顶部「需重启」行补 `#349`/`#350`。
- `notes-rss-content-images.md` **重写**：加 `#349`/`#350` 结论、真页 126 图 A/B 表、单次抓取数字、tuao 异类表。
- daily memory `2026-10-08.md` 追加本轮。
