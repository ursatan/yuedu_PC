# Agent 变更日志 · 2026-10-15（卷 5）

> 卷 1~4 已封存（单卷 ≤8000 非空白字符即开新卷）。本卷从「第七十三批」开始。

## 第七十三批（在办）：用户 5 组复测

用户 2026-10-15 一次回报 5 组（PC/Web 阅读层布局 · 四季书屋登录页 · 枫叶音乐盒 · 听友M · 全量基线），
登记 `#468`~`#472`。**先交付 `#471`**（自包含、可端到端验证）：

### `#471`：`ChaCha20-Poly1305` 支持（听友M 发现页分类条 0 卡片）
· 真因：源脚本 `Cipher.getInstance("ChaCha20-Poly1305")` —— 该变换串**只有算法名、没有 `/mode/padding` 段**，
  而 `java-bridge` 的 `parseTransformation` 正则只认 `AES|DES|DESede|RSA / CBC|ECB|GCM|CTR / padding`
  ⇒ 直接抛「不支持的变换」⇒ 整条解密链断 ⇒ 列表恒空。
· 修（`packages/core/src/selector/java-bridge.ts`）：`parseTransformation` 增认 `ChaCha20-Poly1305`（AEAD，tag 16B，
  密文形同 GCM = `ct || tag`）与 `ChaCha20`（无认证流密码；JDK 12B nonce → Node 需 16B IV，前补 4B 计数器）；
  `doFinal` 新增 `chacha20Final` 分支，且 **ChaCha20 不走 AES 密钥长度判据**。
· 回归锁：`java-bridge-2026-09-18.test.ts` 追加 1 条（node crypto 同参数加密 → 桥解密还原原文），**8/8 通过**。
· **端到端实测**：`POST /api/run {sourceId:'https___www.tingyou.fm_', action:'category'}` ⇒ **HTTP 200 / items=20**
  （剑来、大奉打更人、十日终焉…）—— 修前是 `RULE_PARSE@parse · Cipher.getInstance: 不支持的变换`。

**本批其它项（`#468`/`#469`/`#470`/`#472`）与 `#473` 待续**：① 阅读层最大化限宽口径（用户已拍板**方案2**：正文维持 918px，
只修「底部条带铺满 + AGE动漫播放器不撑开」）；② 登录页 `login not implements` 语义（对齐上游「无 `login()`
则存变量/Cookie 后关闭」）+ 按钮关窗重开；③ `/api/proxy` 音频**流式透传**（消 8MB 截断与 5.2s stall）+
播放列表点歌不切换；⑤ 全量基线分段落跑。

### `#474`：`Packages.org.jsoup.Jsoup.parse` 落空桩（爱丽丝书屋目录 0 章）

· 真因：源脚本写 `Packages.org.jsoup.Jsoup.parse(html)`，而**两处** `Packages` 命名空间都只挂了
  `java`/`android`（L1 是 `makeJavaPackages()`，worker 是那段 proxy）—— `org.jsoup` **只挂在裸全局 `org` 上**
  ⇒ `Packages.org` 落 `nest()` 空桩（留痕「未实现的 Java 类/成员：Packages.org」）⇒ `doc.selectFirst` 随即
  `is not a function` ⇒ 目录恒空（详情字段仍在，因为 BookInfo 与目录是两次调用）。
· 修（各一行装配 + 一处 helper）：L1 `selector/js.ts` 加 `withOrgPackage(pkgs, orgNs)`（本次求值的 `orgNs`
  **与裸全局 `org` 共用同一实例**，不写第二份实现）；worker `sandbox/worker-pool.ts` 把 `org` 桥提为
  `const orgNs` 并挂进 `Packages` proxy。
· 顺带确认的路由事实：含 `Packages.` 的脚本被 `needsJavaBridgeL1` **强制留 L1** ⇒ 该源的**真实路径就是 L1**
  （worker 侧只是对偶补齐）。这也解释了 `#473` 的主线程阻塞来源。
· 回归锁：`jsoup-worker-bridge.test.ts` 追加 1 条（`Packages.org.jsoup` 解析 + `Packages.org === org`），**8/8 通过**。
· **端到端实测**：`search(爱丽丝) → detail` ⇒ **200 / chapters=476**（修前 `doc.selectFirst is not a function` / 0 章）。
· 踩坑留痕：`WORKER_SRC` 是 `String.raw` 模板（39~1153 行），注释里**禁反引号** —— 本轮插注释时踩中一次（模板被截断），
  已去掉；该纪律在文件里已重复 5 次，属高危区。

### `#468`（方案2，用户拍板）：阅读层最大化 —— ② 播放器 iframe 高度；① 底部条带待确认

**② 已修**：`apps/web/src/utils/html-shell.ts` 的 `buildStyle` 此前只注入 `video{max-width:100%;height:auto}`、
**没有 `iframe` 规则**。而 RSS 源的 `ruleContent` 常产出 `<iframe src="…/m3u8/?url=…">` 且**只给 width 不给 height**
（AGE动漫 实测注释里就写着这一形态）⇒ 浏览器对 replaced element 的缺省高 **150px** 生效 ⇒
「视频区域高度低、画面小、带黑边」（用户截图图1 正是「容器满宽 + 里面画面又小又黑边」）。
修：新增 `IFRAME_CSS`（`width/max-width:100% !important` + `height:auto !important` + `aspect-ratio:16/9` + `min-height:200px`）
+ `embed,object{max-width:100% !important}`。web `vue-tsc` 零错误。

**① 待用户确认（不敢猜着改）**：用户要「把底部条带铺满」。我把阅读浮层的**全部**底部元素排查了一遍：
· 页脚 = `ReaderTipBar`（**文字条**，非缩略图带）；
· 底部右下 = `ReadAloudBar`（朗读 FAB）；
· `#355` 嗅探条 = `.rd-sniff-dock`（文字+按钮，折叠成「嗅」）；
· 正文 iframe（`.rd-html-frame`）在 `.se-body.se-html` 内 ⇒ 受 `.se-panel.maxed .se-body > * { max-width:918px }` 限宽
  ⇒ **不可能**是那条满宽的缩略图带。
⇒ 结论：**那条缩略图带不属于阅读浮层**，只能是从「浮层底部未铺满」处**透出的下层页面**（RSS 订阅发现列表）。
但 CSS 里 `.se-mask.maxed{padding:0}` + `.se-panel.maxed{height:100%}` 理应铺满，与截图矛盾
（截图里标题栏按钮已顶到窗口右缘 ⇒ 面板确实满宽）。⇒ 需要用户回答一句才能定位：
**那条缩略图带，是「浮层自己的东西」还是「底下『RSS 订阅发现』的卡片列表透出来」？**
（另：web 端已尝试用浏览器代理复现，两次都未能打开订阅源文章的阅读浮层 —— 其正文走 RSS 的
`section payload` 通路，不是普通 URL，代理点卡片未触发；故改由用户确认元素。）

**① 用户已确认＝下层列表透出** ⇒ 已做保守加固：`.se-mask.maxed{padding:0 !important;height:100vh !important}`
+ `.se-panel.maxed{width/max-width:100% !important;height/max-height:100% !important}`
（`.se-mask` 静态只有 `padding:4vh 16px` 与 `.se-mask.maxed{padding:0}` 两条，后者特指度更高；
`Transition`/`will-change`/`filter` 祖先与 `--bg-1` 半透明均已排除）。需用户打包后复测；若仍复现，下一步改 `Teleport to="body"`。

### `#469`：四季书屋登录页（① 保存并登录语义 ✅ · ② 关一下又开一下 ✅ · ③ 切接口后 0 卡片＝**站点侧**）

**① 语义（已修 + 端到端实测）**：前端 `SourceLoginDialog.post` 本来就是**「无 action 的成功」即关窗**
（对齐上游 `dismiss()`）。真因是 core `buildLoginScript` 在源**没有 `login()` 函数**时按上游抛
`Function login not implements!!!` ⇒ 引擎返回错误态、对话框卡住并显示那条报错。
修：**两引擎的 catch 里把这条特定错误改判为「已保存并关闭」**（`ok:true` + 友好文案；仅在无 `action` 时）。
前端配合一处：无 action 成功且 `wroteLoginState=false` 时**优先显示引擎文案**（不再一律「✅ 登录成功」）。
实测：`plan.kind=ui / hasLoginScript=true / 6 行按钮`；点「接口1：春雨书屋」⇒ `ok=true` + toast
「设置成功！当前接口：接口1：春雨书屋 https://www.chunyushuwu.com」；再点「保存并登录」⇒
**`ok=true` + 「该源没有 login() 登录脚本：已保存现有登录信息（如有）并关闭」**（修前是那条报错）。

**② 「点按钮，登录界面关闭一下又打开」（已修）**：`loadPlan()` 每次都置 `loading=true`，而模板里
`v-if="loading"` 的「读取登录方案…」与 `v-else` 的**整个登录体**（状态标签 + 全部 `loginUi` 行）互斥
⇒ 每次重载整块换成一行提示再换回来 ＝「关一下又开一下」。
修：`loadPlan({silent:true})` —— 动作完成后的重载不切 loading，**原地贴新 plan/新行**（同时把模板里
`@click="loadPlan"` 改成 `@click="loadPlan()"`，否则事件对象会被当成 opts）。

**③ 切接口1 后各分类 0 卡片 ＝ 站点侧**（不是引擎缺陷）：切接口**本身是好的** —— 源变量已持久化
（`/variable` ⇒ `"1"`），分类已指向新站（男频 → `https://www.chunyushuwu.com/sort/1_{{page}}/`）。
但直连该站 `sort/1_1/` 拿到的是一张 **1.5KB 的 JS 跳转门页**（无任何书籍链接；内嵌脚本把浏览器
跳去 `qyvir.com/go/<id>` 广告位，还带 `outerWidth-innerWidth>0xa0` 的**反无头检测**）。
App 端 WebView 执行了那段 JS 才看得到卡片 ⇒ 我们是按原样取到门页，0 卡片属预期。
⇒ 归站点侧（域名已被接管/挂跳转），与用户「单独整理网站侧源并实测清理」的流程合并。

**验证**：engine-legado `login.test.ts` **18/18**（⑥ 用例按新语义改写）· 两引擎 `tsc` 零错误 ·
web `vue-tsc` 零错误 · bundle 已重打 + :3000 已重启。

### ★ 重要自查：**前端产物（web dist）此前从未重建**（用户「两个都没解决」的直接原因）

用户 2026-10-15 复测报「① 两个子问题都没解决」——真因不是 CSS：本批对 web **只跑了 `vue-tsc`，
没跑 `vite build`**，而服务端 `resolveWebDist()` 取的是 `apps/web/dist`（cwd 布局，**每次请求重新探测**）
⇒ 用户「重启 server + 刷新浏览器」拿到的仍是**旧前端**，我改的 `IFRAME_CSS` 与 `.maxed` 加固**根本没上线**。
证据：重建前 `apps/web/dist/assets/*.js` 与 `apps/desktop/web-dist/assets/*.js` **都搜不到**
`aspect-ratio:16/9`；跑 `npm run build`（apps/web）后已搜到 ✓。
⇒ 纪律补记：**改 web 源后必须 `vite build`**（`vue-tsc` 只做类型检查，不产出 dist）；已写入本轮教训。

### `#475`：爱看小说网 目录规则「不支持」——**规则语法我们支持**，需用户给确切信息

用户报「爱奇小说网 `-class.chapter@li` 不支持」。核查结果：
· 全量扫（磁盘源 + 用户覆盖层）**没有**名为「爱奇小说网」的源；形态最接近的是
  **`📂爱看小说网`（https://m.aikanxs.cc/）**：`ruleToc.chapterList=".chapter@li"`、`tocUrl="text.查看目录@href"`。
· 用探针直接量本仓 `AnalyzeRule`：`-class.chapter@li` ⇒ **count=2**（前导 `-` 倒序生效）；
  `.chapter@li` ⇒ count=2；`text.查看目录@href` ⇒ `/toc/1.html` —— **三种形态全部支持**。
⇒ 规则**不是**「不支持」；该源当前 `action:'category'` 也返回 0 卡片（取不到 bookUrl，无法继续跑详情/目录）。
⇒ 需用户提供：**该源的确切 id/URL + 界面上那句原文（或截图）**，才能定性是站点侧还是某一处静默失败。

### `#470`：枫叶音乐盒 —— ① 代理媒体流式透传 · ② 播放列表点歌不切换（均已修）

**① 8MB 截断 / 5.2s stall ＝ 代理「整包缓冲」**。`#424` 的流式分支判据是 **URL 扩展名**，而
netease 音频直链形如 `m801.music.126.net/…/c077/4c933979b7d7aa`（**无扩展名**）⇒ 猜不中 ⇒ 落回
arraybuffer 整包：拉完才开始播（用户看到的 stall），超护栏还截断。
修（`apps/server/src/index.ts` GET 半边）：**一律 `responseType:'stream'` 拿响应头**，收到头后按
**上游 `Content-Type` 分岔**（`audio/*|video/*` 或扩展名兜底）——媒体 `Readable.fromWeb` 管道直通
（透传 `content-length`/`content-range`/`accept-ranges`）；非媒体在服务端把流转回缓冲，走
core 新导出的 **`readStreamLimited`**（令牌桶限速 + 32MB 护栏 + netStats 计数，与引擎同一份）。
配套三处：UA 补发/502/4xx 透传分支都要先 `stream.cancel()` 丢旧流；206 截断改写（`#420`）的
`truncated` 改从读取结果拿（流式响应的 `res.truncated` 恒 undefined）；`#424` 扩展名判据降级为兜底。
验证（临时 3210 端口源码起服务，实测枫叶）：第二首 **13,013,203 字节**（旧护栏 8MB 必截断）
`TTFB(headers)=47~48ms · firstChunk=+48~49ms · total=1.6~2.5s` ⇒ **STREAMING ✓**；字节完整无截断。

**② 点歌不切换 ＝ AudioPlayer 拖拽吞点击**。`dragStart` 绑在整个浮窗 pointerdown 上，排除表只有
`button/input/select/a`——歌曲行是 `div.ap-li` ⇒ pointerdown 即被 `setPointerCapture` 抢走，
后续 click 落在浮窗根元素 ⇒ 行上的 `@click` 永不触发。修：排除表补 **`.ap-list`**（列表容器整体排除，
行内未来加控件也不怕）。引擎链路实测无罪：两首 `content` 的 `media.url` 各不相同。

**改动面**：core `net/index.ts`（`readBodyLimited` 抽出可导出 `readStreamLimited`，行为不变）·
server `/api/proxy` GET 半边 · web `AudioPlayer.vue` 一行。`tsc`（core/server）零错误；全量测试见下批记录。

### ★ `#474b`：`#196` 回归锁当场抓获 —— `Packages.org` 未知子命名空间 TypeError

#474 把 `org` 补进 `Packages` 时，L1 侧 `makeOrgStub` 是**裸对象**（只有 `jsoup` 真键）⇒
`Packages.org.test196.p1` 这类**未知子命名空间**取到 `undefined` 再往下点就 TypeError。
#196 回归锁（`java-bridge-source-label.test.ts` 3 条）全量跑时当场爆红——回归锁的价值实证。
修：core `java-bridge.ts` 导出 **`nsProxy`**（「真键可枚举 + 未知子路径留痕兜底」，cn.hutool 同款），
js.ts 的 `orgNs` 经 `nsProxy(makeOrgStub(...), 'org')` 包装（worker 模板里的 nestOrg 本就自带同语义，无需改）。
**验证**：core 全量 **735/735**。教训重申：动 `Packages`/java 桥这类全局面，必须全量跑（单文件跑不出来）。

### `#472`：全量基线基建（在办）

· **facade** `verifySource` 新增 `checkDiscoveryDeep`：发现链路深校验（发现卡片 → 详情 → 目录 → 正文，
与搜索链路对偶；`VerifyOutcome.stages` 增 `exploreInfo/exploreToc/exploreContent`）——
应用内批量校验从此也能验全发现链路（旧实现发现只到「分类有卡片」）。server 两条路由透传。
· **runner** `.tmp-472/run-baseline.mjs`：对 3210 临时源码服务端的 **722 个启用源**（642 legado + 47 rss +
52 maccms，demo 排除）跑两条链路（`/api/run` 直驱，不走 /verify——其门控是 legado 形状会误判 RSS/CMS）。
护栏：并发 4（×两链=8 在飞）、单段 60s、单源 240s 看门狗；**增量落盘** `results.jsonl`（每源一行，重启续跑）。
runner 自身三处修正：RSS 无 search 的 `UNSUPPORTED_ACTION` 记 **n/a** 非故障；非 RSS 源 detail 0 章
记「目录 0 章」（不误走 rssDirect）；错误带 **cause 真码**（否则 `NETWORK@request` 无法归 DNS/超时）。
· **聚合** `.tmp-472/aggregate.mjs`：错误类聚合 → `summary.md`（站点侧 + 规则侧两组）+
`site-side.csv`（**UTF-8 带 BOM**，列：源名称/sourceUrl/故障类别/链路/失败段/建议；站点侧判据 =
DNS/拒绝/TLS/5xx/403/404/超时/429——引擎改规则救不了的才交用户）。
· 打包收尾：web dist 已重建（含 AudioPlayer 拖拽修复）· bundle 已重打（18.3MB，补丁 3/3）·
facade **78/78** · server 135/136（`login-window` 真 Chromium 例高负载抖动，单跑 1/1 通过＝既知）。
