---

## 第十三批（`#377`，2026-10-09）：站点浮层视口定位 · 播放列表整表 · AIA 递归追链

### 缘起（用户报障三项，接 `#375`/`#376` 交付后）

1. 「源仓库成功弹出导入对话框，并唤起导入书源 → 位置比较靠下，需要滚动到页面中间才出现。能不能弹出滚动条不滚动时的视窗中间？」——**用户随后修正**：「不是固定到视口中间，是**弹出时在页面上方、滚动条还没有滚动时的视口内**，无需固定」⇒ `#377①`；
2. 「苹果MCS 嗅探目前可跟随，能不能**直接嗅探到播放列表所有集**？截图显示双线路、多集，能否进播放列表？”⇒ `#377②`；
3. 「书源：百草露：`NETWORK@request · UNABLE_TO_GET_ISSUER_CERT`（站点证书链不完整：浏览器会自动补全缺失的中间证书，引擎不做补全）。**没有自动补全**」⇒ `#377③`（`#372` 的 AIA 补全未生效）。

### `#377①` —— 浮层落到父页可见带内（两层）

- **根因（实测）**：`ReaderOverlay` 的 `iframe.rd-html-frame` 被 `htmlFrameH` 撑到**内容全高** ⇒ 子文档 `innerHeight` = 全高（实测 `docH=4875`）⇒ layui `layer.open` 用 `(docH - layerH)/2 = 2187.5px` 算「居中」⇒ 浮层落在**文档中段**，父页要滚到中间才看见。**不是 CSS bug，是几何 bug**。
- **修法**：子文档无法感知父页视口 ⇒ 拆两层。
  - **壳层 CSS**（`apps/web/src/utils/html-shell.ts` 新 `LAYER_FIX_CSS`，并入 `STYLE`）：`.layui-layer{top:0!important; transform:translateY(var(--yuedu-vp-top,0px)); margin-top:12px!important}` + 遮罩同类；`!important` 压掉站点内联 `top`。
  - **视口偏移桥** `buildLayerViewportBridge()`（headInject 顺序 `STORAGE + NAV + LAYERVP + LIVE + HLS + RES + NET`）：SEL = `.layui-layer,[class*="layer-mask"],[class*="layer-shade"]`；MutationObserver + `setInterval(scan,600)`（带 unref 守卫）检测**数量变化**⇒ 首帧 `setVp(0)` + `postMessage {yueduLayer:{count}}`；收父页 `{yueduVpTop:px}` ⇒ `document.documentElement.style.setProperty('--yuedu-vp-top', px)`。
  - **父页换算**（`ReaderOverlay.vue`）：`position:fixed` 浮层的 `top` 是相对 **iframe 自身盒子**（全高）的坐标 ⇒ `bandRelTop = frame.getBoundingClientRect().top - scroller.getBoundingClientRect().top`，`vpTop = max(0, round(28 - bandRelTop))`（`LAYER_MARGIN = 28`）。**全程不用 scrollTop** ⇒ 滚动中/后都正确。`onPageScroll()` 开头 `if (layerSeen.value) pushLayerViewportTop()`（`.se-body` 是唯一滚动容器）。
- **踩坑**：报文到达瞬间 iframe 仍在重排（浮层插入改变内容高）⇒ 一次推送不够，断言 `rel=151` 超带；修：`layerSeen` 报文后再 `setTimeout(push, 120/360/800)` 追平布局 ⇒ `rel=94 ∈ 带高 593` ✅。

### `#377②` —— 播放列表整表提取

- **形态**：MCS 源 `ruleContent`（26368 字符 `@js:`）**自产播放器 HTML** ⇒ 每集是一个 `<button data-url="完整直链">`（点击才 `vp.src = url`），线路名另占一排 tab。与 `#376` 的「媒体元素观察」是**两回事**——选集按钮不是 `video/audio/source`。
- **判据**：扩 `buildLiveMediaBridge` 的 `scan()` 分两段——① 媒体元素（原逻辑）；② `[data-url],[data-src],…,a[href],button` 扫 `grabEp(el)`：属性表 `["data-url","data-src","data-href","data-video","data-play","data-mp4","data-m3u8","href"]`，`abs(unproxy(...))` 后用 core `media-shape` 的 `like(url)` **复核**（不新增第二判据 ⇒ 噪声导航链接自然被挡）；`label(el)` 取 `data-title > data-name > title > textContent`（截 40 字）。去重表 `seen` 由 url 数组改 `{u,t}` 表 + `addSeen(u,t)`；报文 `{yueduLiveMedia:{items:[{u,t}],cur}}`；`attributeFilter` 补 `href/data-href/data-play/data-video/data-mp4/data-m3u8`。
- **交付**：E2E（真 Chromium + 真 `buildHtmlDoc` 产物 + 真 MCS 形态 HTML：2 线路 × 4 集）**单条报文给全 8 集含集名**、`about.html` 噪声未混入、点第 5 集 `cur` 跟随且累积不丢；`title` 透传到 `player.openDirect(items)`。
- **待验**：真源真站点复测（探针已用保真形态覆盖同构链路）。

### `#377③` —— AIA 递归追链 + `ca` 不覆盖系统信任库

- **复现**：`aiaAgentFor('https://m.baicaolu.com/')` 报 `UNABLE_TO_GET_ISSUER_CERT`。链路实测 = `leaf(baicaolu) → YE1 → Root YE → ISRG Root X2(根)`。
- **`#372` 两缺陷（缺一不可）**：
  - **① 只追一层**：旧循环只遍历 leaf 自己的 AIA URIs，Let's Encrypt 只给 1 条 `ye1.i.lencr.org` ⇒ 拿到 YE1 就停，链仍断。
  - **② `ca` 覆盖系统信任库**：`new Agent({connect:{ca:pems}})` 会**整体替换** `tls.rootCertificates` ⇒ 系统根没了 ⇒ 找不到顶端 ⇒ 报 `UNABLE_TO_GET_ISSUER_CERT`（正是用户看到的码；补全后从 `UNABLE_TO_VERIFY_LEAF_SIGNATURE` 变成它）。
- **修法**（`packages/core/src/net/tls-aia.ts`）：
  - `collectChain(leafDer, log)` **递归追链**（`AIA_MAX_DEPTH = 4`），用 `normDn(cert.issuer)` 比对 `tls.rootCertificates` 的 subject 集合判停；
  - `const ca = [...tls.rootCertificates, ...pems]`（**带回系统根**）；
  - 导出 `aiaIssuerUris(cert)` 与 `normDn(dn)`（逐行 trim 排序拼接）。
- **形态坑（关键）**：`X509Certificate.infoAccess` 是**字符串**（`"CA Issuers - URI:http://…"`，多条逗号分隔），与 `PeerCertificate.infoAccess`（对象 map）**不同** ⇒ 我最初按对象键取恒 `undefined`（误报「无 AIA URI」）；改字符串正则 `/CA Issuers\s*-\s*URI\s*:\s*([^,\s]+)/gi` 后追链成功。
- **端到端**：`aiaAgentFor` → 「已按 AIA 自动补全 **2 张**中间证书」→ `REQ OK 200`；`createHttpClient().request()` 完整引擎路径 → `status=200`、`aiaRetries=1`；临时实例 3499 日志出现 `[net-guard] [m.baicaolu.com] TLS 证书链不完整，已按 AIA 自动补全 2 张中间证书并重试`，`/api/run search` 百草露返回真实书目。

### 验证

- 单测：web **394**（新 `html-layer-bridge.test.ts` 4 + `html-live-bridge.test.ts` +3）= **0 fail**；core **579**（`tls-aia.test.ts` 触发集加 `UNABLE_TO_GET_ISSUER_CERT` + `aiaIssuerUris` 多条/空/对象键反例 + `normDn` 行序/空白等价 与 不同根不等价）= **0 fail**；typecheck core（tsc）/ web（vue-tsc）**0**。
- dist 重打（`index-BRod_bKB.js`，grep 本轮新符号命中）；server bundle 18.1MB（patch 3/3，`#377③` 走 core 必须重启才生效）。
- **离线对偶（`probe-377-cssvar.cjs`）**：`Page.setDocumentContent` 铺壳层 CSS + 一个站点内联 `top:2187.5px` 的 `.layui-layer`，三断言全过——A 内联被覆盖 → 12px｜B vp=300 → 312｜C vp=2188 → 2200（**复现旧位置带外**，证明断言有效）。
- 踩坑留档：yckceo 的 layui 复选框**可见代理**是 `.layui-form-checkbox`（点 `input` 无效）；「生成」弹层只在**全选**路径出现（勾 3 个走直接下载分支）；站点多次自动化后**限流**；`.mts` ESM 无 `require`；`undici` 在仓库根解析不到 ⇒ 探针移到 `packages/core/` 下跑。

### 待验 / 后续

- `#377②` 苹果MCS **真源真站点**复测（切集跟随 + 选集列表）。
- **`#377③` 改 core ⇒ 需重启 3000**；`#377①`/`②` 仅前端 ⇒ 新 dist 已在 3415 生效。
- **回主线：`#212`。**
