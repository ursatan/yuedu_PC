---

## 第十二批（`#375`~`#376`，2026-10-09 深夜）：源仓库「生成」弹层 · LIVE 媒体观察桥（切集跟随）

### 缘起（用户报障两项）

1. 「RSS:源仓库(官方纯净)：进入 https://www.yckceo.com/yuedu/shuyuan/index.html，点击生成 无效，未正确执行；网站浏览可正确弹出对话框」⇒ `#375`；
2. 「苹果MCS 嗅探只嗅到一集、页内切集不跟随」⇒ `#376`（#374③ 用户复测反馈）。

### `#375` —— 双缺陷叠加，缺一不可

- **① NET 桥相对 URL**（`apps/web/src/utils/html-shell.ts` `prox()`）：旧版只重写绝对 http(s) URL；yckceo 站点脚本 `$.get('/index/durl/add.html?data=…')` 相对 XHR 放行 ⇒ 按 `<base href>` 解析到远端直连 ⇒ opaque origin CORS 拦响应（网络 200 / JS ERR_FAILED / 回调静默不执行）。修：相对 URL 先按 `document.baseURI` 解析成绝对再代理；`data:`/`blob:`/`javascript:`/`mailto:`/`tel:`/`#`/`about:` 与已代理地址不动。测试 `html-net-bridge.test.ts`（新，7 锁）。
- **② CORS 预检死区**（`apps/server/src/cors.ts` 新 `corsPreflightFor` + `index.ts` hook 接线）：改写后 `X-Requested-With` 非简单头 ⇒ OPTIONS 预检 ⇒ Fastify CORS hook 白名单外 **204 短路零 CORS 头** ⇒ 预检失败 ⇒ 真 GET 被拦 ⇒ 无弹层。修：范围钉死特例 = 仅 `OPTIONS × Origin:'null' × /api/proxy`；`ACAM: GET,OPTIONS` + `ACAH` 回显（≤256 字符，超限回落 content-type）；#154/#155 白名单与 `'null'` 通用放行红线不碰。测试 `cors.test.ts` ⑧⑨⑩（放行/范围钉死/ACAH 有界）。
- **取证**：沙箱 srcdoc iframe = **OOPIF 独立 target**（`/json/list` `type:'iframe',url:'about:srcdoc'`，直连其 ws ⇒ iframe 内全量 JS/DOM/Network）——取代 #336 setDocumentContent 技法（该技法需 frameId 且只适合铺顶层）；`ret != 0` 空串 false ⇒ 204 空体也不弹层；上游幂等临时链接 `yckceo.com/d/<hash>`（57B，无需登录）。
- **端到端**：3415 重启（新 bundle）⇒ curl 预检三态 ✅ ⇒ probe-375-v7 复跑：`204(带CORS头) → GET 200 → [7] 弹层 dlg:true` ✅。

### `#376` —— LIVE 媒体观察桥（三层）

- **① 桥**（`html-shell.ts` 新 `buildLiveMediaBridge(extSrc,hintSrc)`，无条件注入）：iframe 内 MutationObserver（300ms 节流）+ load/DOMContentLoaded + 1200ms 轮询兜底；收集 video/audio/source/embed/iframe 挂载地址（currentSrc 优先）；**unproxy**（RES 桥写回绝对 `/api/proxy?u=` ⇒ 正则前缀可选匹配；首扫由 RES 改写 mutation 驱动，相对形态正则 items 恒空——探针实证）；去重累积（≤60）+ cur；变化才 `postMessage {yueduLiveMedia:{items:[{u}],cur}}`。**判据**：`MEDIA_EXT_RE`/`MEDIA_HINT_RE` 下沉 `media-shape.ts`（`likeMediaUrl` 两半导出，media-extract 门槛改引用），桥以**正则 source 值**注入——`fn.toString()` 不可行（压缩器重命名模块级标识符 ⇒ iframe 内 ReferenceError）。
- **② store**（`stores/player.ts`）：`openDirect` 带 `items`+`index`（direct 有选集，PlayerOverlay 按 `items.length` 渲染零改动）；`resolve` direct 分支 `payload.url` 直取零网络；新 `followDirect(url,fmt)`。测试 `player-direct.test.ts`（新，5 锁）。
- **③ ReaderOverlay**：`yueduLiveMedia` 分支 → `liveSniff` ref（format 由父页 `inferPlayFormat` 补）；`watch(frameDoc)` 清空（**TDZ：watch getter 建立即求值 ⇒ 必须在 NAV 区之后**，#374 附带 2 同型再验）；`sniffUrl` 三级优先 `liveSniff.cur > navSniffMedia.url > chapter.media.url`；`openSniffPlayer` LIVE 优先；direct 开着时 watch cur ⇒ followDirect。

### 验证

- 单测：web **387**（live-bridge 8 + player-direct 5 + 旧套 374，res-bridge 1 断言收窄——`doesNotMatch(/MutationObserver/)` 与 LIVE 桥撞车 ⇒ 换资源桥独有 `data-echo`）—— **0 fail**；core media-extract **13**（判据下沉零语义变化）；typecheck core（tsc）/ web（vue-tsc）**0**。
- dist 重打 ×2（修复 unproxy 转义后 `index-DveFB7Mh.js`；grep `yueduLiveMedia` 命中 2；旧 dist 移 `/f/.tmp-dist-old-375`、`/f/.tmp-dist-old-376`、`/f/.tmp-dist-old-376b`）；server bundle 18.1MB（#375）。
- **UI 探针 probe-376.mts**（真 Chromium + 真 buildHtmlDoc 产物 + `iframe.srcdoc` 保真形态）：首扫 items/cur=原始直链 → RES 改写实证 → 切集×2 cur 跟随 + items 累积 3 条 **✅**。
- 踩坑留档：桥字符串 `\/\/` 在 TS 串里变裸 `//` 提前终止正则（要写 `\\/\\/`）；`.mts` ESM 无 `require`；setDocumentContent 重置文档（hook 随顶层 HTML 铺、产物进 srcdoc）；`A || B && C; D` 短路假告警。

### 待验（不阻塞交付）

- `#376` 苹果MCS 真源真站点复测（页内切集 → 播放器跟随 + 选集列表）——探针已用保真形态覆盖同构链路。
- **`#375` 服务端 + 前端都改 ⇒ 需重启 3000**。**回主线：`#212`。**
