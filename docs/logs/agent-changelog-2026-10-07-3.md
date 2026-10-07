# Agent 变更日志 — 2026-10-07（第 3 段：#328 / #322 / #323）

> 承接 `-2.md`（#317~#321 那轮）。本轮三个挂账编号收口 + 一条整类缺陷修复。**3000 需重启**（bundle 21:5x 版）。

## `#328` Lofter RSS 复测 → 揪出引擎缺陷整类修 ✅

- 复测通过：home 7 分类 → category 12 条 → 正文 1355 字 HTML（`tmp/probe-328-lofter.mjs`，5/5）。
- 复测中揪出**缺陷类别**：engine-rss 对 AnalyzeUrl `,{options}` 尾巴（`{"method":"POST","body":...}`）只「剥离+忽略」
  ⇒ POST 型 API 源按 GET 请求 ⇒ 站点回业务层 500（HTTP 200 但 body 是错误 JSON）⇒ 假 `SELECTOR_MISS`。
  取证：GET 直打 API 得 47 字节错误 JSON / POST `body=null` 得 23,612 字真数据（决定性 A/B）。
- **整类修**：core `url-prep.ts` 是唯一实现 ⇒ 新增具名出口 `optionToRequest()`（method/body/headers/charset），
  engine-rss `env.ts` 新增 `buildFeedRequest()`（原 `buildFeedUrl` 改为兼容包装），头合并序 =
  默认 UA < parseSourceHeaders < loginHeaders < **URL options 头**（对齐上游 urlOption 盖 getHeaderMap）。
- 回归锁 +3（POST 尾巴生效 / headers 透传 / 兼容包装）；能力清单补一行（legado ✅ / rss ✅ / maccms ✅，
  `@js:` 型 header 不解析已注记）。commit `1772d55`。

## `#322` 影视聚合(RSS壳) 正文 JSON 直出 39s → 引擎缺陷已修 ✅

- 判**引擎缺陷**（`#211` 遗留）：`articleToItem` 把 payload 裁剪到 `link/title/pubDate/image`，
  而 content() 第一通路要求 `payload.description` 非空（上游语义 = 「点文章传整篇文章对象」）。
  `#308` 改 description 语义后裁剪未跟上 ⇒ 第一通路**永远走不到** ⇒ 落 webRenderer 渲染 `ruleLink`（API 端点）
  ⇒ 原始 JSON 直出 + 39s。
- 修 = payload 全量带 `description/content`（`satisfies Pick<...>`）；detail ① 分支本就透传 ⇒ 链条闭合。
  实测：content **39,265ms/原始 JSON → 7ms/8,881 字播放器 HTML**（`tmp/probe-322-cms-rss.mjs`）。
  「>12s」另一半 = 资源站 API 自身慢（home 脚本探测 7~12s，站点侧）。24凹凸系无 `ruleDescription` 确认零误伤。
- 回归锁 +1（payload 全量 + 对偶：无 ruleDescription ⇒ null）。commit `11c5b3d`。

## `#323` 24凹凸系正文图片全失败 + style 未应用 → 判例：引擎/前端无罪，站点反爬 + 旧 bundle 缓存 ✅

取证链（全部真数据，判据含方向与对偶）：

1. **服务端 content 无罪**（`tmp/probe-323-aotu.mjs` + 桥级实验 `tmp/323-bridge-exp.mts`）：
   `{{@@#imgData@value}}` 求值 14,499 字 base64、整个 ruleContent 模板求值 15,811 字 —— 与探针 content html
   16,563 字**精确吻合**（+ style 737 + 标签开销）⇒ `{{}}` 模板求值 / `<script>` 保留 / style 注入 /
   `htmlBaseUrl` 下发全部生效。探针里 `img src=""` 是**探针自身正则采到 script 字面量**（假警报，已识别）。
2. **前端机制无罪**（`tmp/probe-323-iframe.mjs` 复刻 ReaderOverlay htmlDoc + `tmp/323-echo-exp.mjs` 假站回显）：
   sandbox="allow-scripts" + referrerpolicy=no-referrer + base 下 atob 脚本执行、100 张 img 全生成、
   src 相对路径正确、假站图 2/2 加载、`.gallery-section` computed 黑底 ✓（style 真应用）。
3. **站点侧反爬判据**（`tmp/323-img-exp*.mjs` / `323-judge-exp.mjs` / `323-secua-exp.mjs` 单变量二分）：
   - 判据头 = **Accept**：带 `image/*` 即 200（81796 字 image/jpeg）；Referer/Cookie/Sec-Fetch-* 全无关；
   - **UA 含 `HeadlessChrome` ⇒ 403**（Electron UA / curl / 真实 Chrome 全 200；sec-ch-ua 无关）；
   - headless 浏览器**即使启动级覆写真实 Chrome UA 仍 100% 403**（ORB 拦截，真实状态码 =
     `responseReceivedExtraInfo` 里的 `403 text/html` ×200）⇒ 站方还有 UA 之外的自动化指纹识别
     ⇒ **headless 环境无法复现「成功」路径**，真实浏览器不受影响；
   - 图片 URL **每次抓页都变**（会话绑定）但时效 ≥35s（15s/35s 后同 URL 仍 200）。
4. **singleUrl 源澄清**：「24凹凸」(24ao.cc, singleUrl 无规则) category 恒 1 条（`#317` 行为 ✓），
   content 走 renderArticle 42,489 字含 39 img + style ✓；「24凸凹吧」(24ao.cc**_**) 是同域**另一条**列表源
   （32 条正常）——按名字匹配取证会撞同名（`-2.md` 踩坑 #2 再次应验，这次是「凸凹」倒序名漏匹配）。

**判类与处置**：引擎/前端无罪；站点反爬（不做规避）；用户两症状最大嫌疑 = **浏览器缓存的旧 index.html
⇒ 旧 hash js ⇒ 前端整套停在 `#308` 之前**（无 iframe/script 执行、无 style 注入 ⇒ 两症状精确命中）。
⇒ **修整类缺陷**：静态服务此前**不发任何 Cache-Control** ⇒ 启发式缓存「更新不达」。

- `web-dist.ts` 新增 `staticCacheControl()`（判据唯一实现）：`index.html`/SPA fallback/无 hash 资源 ⇒
  `no-cache`（协商，更新立即生效）；`assets/<name>-<hash>.<ext>`（Vite 8 位内容 hash）⇒
  `public, max-age=31536000, immutable`。
- `index.ts` 静态路由三处挂 header；回归锁 +3（no-cache 三形态 / immutable 含反斜杠归一 / public 类不误判）。
- 冒烟 `tmp/smoke-323-cache.mjs` **6/6**（真实 dist 样本：`index-DoQucLUI.js` immutable ✓ /
  `default-cover.jpg` no-cache ✓ / SPA fallback 内容对 ✓）。

## 验证（全部真跑过）

- server 85/85（新增 3 锁）· `pnpm -r typecheck` 8 包全绿 · bundle 重打（含 #328/#322/#323 三修）。
- 探针：`probe-323-aotu`（全链路 7 源取证）· `probe-323-iframe`（端到端 10 断言，失败项均归因站方）·
  `smoke-323-cache` 6/6。**3000 需重启**。

## ★ 踩坑（本轮新增 3 条）

1. ★★★ **headless 里验「浏览器能不能加载某站资源」不可直接下结论**：站方常杀自动化指纹
   （HeadlessChrome UA 黑名单 + UA 之外的 TLS/H2 指纹）⇒ headless 全 403 是**环境假象**。
   正确顺序：先 node 单变量二分找判据头（Accept/UA/Referer…）→ 再判定「真实浏览器会不会中招」。
   CDP 的 `requestWillBeSent.headers` **不报真实头**（Accept 显示空）——真实头看假站回显；
   **ORB 拦截时真实状态码在 `Network.responseReceivedExtraInfo`**（`loadingFailed` 只有 `ERR_BLOCKED_BY_ORB`）。
2. ★★ **探针正则会采到自己注入的 script 字面量**：模板里 `'<img src="'+atob(...)'` 会被
   `/<img[^>]*?src=.../gi` 匹配成 `src=""` ⇒ 「1 张空图」假信号。数 DOM 要用 `document.images`
   （iframe 内 postMessage 回报）而不是数 HTML 源文本。
3. ★★ **root `test` 脚本 = `pnpm -r test` ⇒ `pnpm -r test` 嵌套双跑**：尾部出现两套结果，第二套在负载下
   时序 flake（server `not ok 81/1` 单包隔离复跑 82/82）⇒ 判失败以**单包隔离复跑**为准。

> 回到主线：`#324`（麻豆 ruleNextPage）· `#326`（饭团 CORS）· `#212`（本地书增强）。
