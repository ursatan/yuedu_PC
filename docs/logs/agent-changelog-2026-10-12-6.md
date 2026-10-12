# 2026-10-12（第六批 / 第四十二批）`#426` 启动页 toggle · `#427` 同族复用 · `#428` AGE 证书 · `#429` 站点勘察沉淀

> 用户前置：LOFTER 启动页**已可用结案**；`#424`/`#417` 结案。本轮报 4 条 + 一个能力沉淀需求：
> AGE TLS 证书过期 / 18AV 启动页未加载 / 18AV-006 为何无嗅探按钮 / 另一 18AV（luoyacheng）正文未通；
> 并要求把今天这一整套「站点逆向」的方法沉淀成**技能 + 可视化自动化工具**（入口放规则工坊右侧调试区）。

## `#426` 18AV 启动页「勾了启动页还是落分类」 —— `loginUi` 的 `toggle` 语义错了

- **取证**（一次问出真因）：`GET /api/sources/https___mjv006.com/login-info` 回的是
  `{"启动页":"true", "继续播放":"false", ...}`；而源侧 `startHtml` 第一行就是
  ```js
  var info = source.getLoginInfoMap();
  if (info['启动页'] != '✅') return '';      // 返回空 ⇒ 前端回落常规分类列表
  ```
  ⇒ `'true' != '✅'` **恒真** ⇒ 启动页永远返回空。同族判据还有 `预览截图`/`自动播放`/`继续播放`/`随机主题`/`显示链接`。
- **真因**：Legado `RowUi.Toggle.chars` 是 `[关, 开]` **两个字**，存的/读的都是**那个字符**
  （18AV 的 `chars` = `["🔳","✅"]`、`default:"✅"`）；本仓把 toggle 一律折算成 `'true'/'false'`。
- **修**：新增 `apps/web/src/utils/login-toggle.ts`（**唯一实现**：`toggleOnValue/toggleOffValue/isToggleOn/toggleValueFor`），
  `SourceLoginDialog.vue` 三处接线（模板 `:checked`、`onToggleChange`、v1 `currentFormValues`）。
  **含迁移**：老数据 `'true'` 仍显示为「开」，用户再提交一次即被改写成 `chars[1]`（不用清登录信息）。
- **锁**：`apps/web/tests/login-toggle.test.ts` 5/5（chars 落字符 / `default` 初始态 / 老数据自愈 / 无 chars 回落 / v2 `value` 形态）。

## `#427` 18AV 同族源（luoyacheng）复用取 m3u8 补丁

- **同族判据**：两个源的 `ruleLink` **逐字相同**（都带 `{"type":"18av"}`），`ruleContent` 是同一套
  `posts`/`srcurl` 模板（luoyacheng 是较旧变体：`art.url = u` + `java.openVideoPlayer`），
  `surl()` 默认域**都指 `https://mjv006.com`** ⇒ 同一套站点软件。
- **做法**：`patch-sources-426.mjs`（幂等；已打过 `AV18_M3U8` 的跳过）复用 `mvdecode/mvplay` + `AV18_M3U8` 优先，备份 `.bak6`。
- ⚠️ **未真机复验**：`18av.luoyacheng.ip-ddns.com` 当前 **DNS 解析失败**（本机 `node fetch` ENOTFOUND；
  经服务端 `/api/proxy` 也报「DNS 解析失败」）⇒ 该域此刻不可达，属站点侧，不是回归。

## `#428` AGE 动漫「无卡片 + TLS 证书已过期」

- **证书事实**（`tls.connect` 直读）：叶子 `CN=www.agedm.io`，`validTo = Oct 12 10:03:49 2026 GMT`
  = **今天 18:03 (CST) 刚过期**；`api.agedm.io`（源真正请求的数据域）返回**同一张**证书。
- 已排除的替代路径：`http://m.agedm.io/`、`http://api.agedm.io/` **都超时**；`www.agedm.org` 200 但**没有 API**。
- ⇒ **纯站点侧**。唯一技术绕法是「忽略证书校验」，而本仓 `net/tls-aia.ts` 头注明写
  「`CERT_HAS_EXPIRED` 刻意不做 —— 过期证书没有『补』的意义；关掉校验是开中间人风险，不是补全」
  ⇒ 不擅自开这个口子，登记 **`D12`** 由用户拍板（A 加按源开关 / B 不做等续期 / C 用户换镜像域）。

## `#418` 复核：18AV-006「为什么未出现嗅探按钮」= **设计如此，非缺陷**

- `core/content/media-shape.ts`：`bodySelfPlaying(raw) = bodyUsesHls(raw) || /<iframe[\s>]/i.test(raw)`。
- `engine-rss` 的 `content`：`if (m && !bodySelfPlaying(src)) return { …, media: m }`
  —— **页面自带播放通路就不下发 `media`**（`#352` 用户拍板：不覆盖源规则的展示、把能自己播的页面交给它自己）。
- 实测一致：`content` 返回 `media = null`，生成页里 hls.js 通路在（18AV 页面自带播放器）。
- ⇒ 结论：**页面自己播**是预期；想要嗅探 dock 就等于放弃「源规则原样展示」。已写进技能「常见误判」表。

## `#429` 站点逆向勘察能力沉淀（技能 + 工具）

- **技能**：`.workbuddy/skills/site-recon/SKILL.md` —— 11 节固定流程：
  0 必须走 `/api/proxy` 带 `sid`（**本机 DNS/代理与引擎那条路常不同**，今天就被咬过）
  1 认 SPA/加密 API 形态 → 2 扫内联/外部脚本（**含 Dean Edwards packer 的「换 eval 为捕获器」解包法**）
  → 3 扫全局变量与**同形诱饵**（整名锚定判据；参数每响应随机不可硬编码）→ 4 锚点/选择器
  → 5 媒体与中间播放器页（blob≠直链；防盗链 Referer 判据）→ 6 逐层解码链（hex 通道 / data URI /
  自定义进制⊕异或 / AES / DES）→ 7 真浏览器取证（同义改写纪律）→ 8 落成源侧规则（含「为什么不在页面里解」）
  → 9 收尾校验 → 10 **常见误判表**（选择器/换算法/乱码/嗅探按钮/裸 fetch 六条）。
- **工具**：规则工坊右侧调试区新增「**站点探查**」面板（抓页/脚本/全局变量/锚点/媒体/隐藏通道/解码链/API 探测/结论块复制），
  纯分析逻辑下沉 `apps/web/src/utils/site-recon.ts` + 回归锁。