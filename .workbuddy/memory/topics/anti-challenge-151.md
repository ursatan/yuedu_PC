# `#151` 站点挑战形态与自动过障（2026-10-10 取证）

> 取证样本：`.tmp-228/gk-*.mjs`（解证器探针）、`.tmp-228/seqid-page.html`（得间挑战页）、
> `.tmp-228/dejian-category.txt`（WAF 硬拦截页）。全部真实站点实测，非猜测。

## 两类挑战，两种命运（同日实测）

| 站点 | 形态 | 能否引擎内自动解 |
|---|---|---|
| 包子漫画（`cn.baozimhcn.com` / `cn.bzmgcn.com`） | **gatekeeper**：403 + JSON 指引 + SHA-256 PoW | **✅ 已实现并实证**（core/net/gatekeeper.ts） |
| 得间小说（`wechat.idejian.com`） | **腾讯云 WAF**：有时 403 硬拦截页（无通路）、有时 200 + `var seqid=` + **TencentCaptcha 人机验证码** | ❌ 需真人滑一次（弹真窗口） |
| 得间（对照） | `qq.idejian.com` 仍 200（第二版 HTML 站，与第三版 wechat 的 API 结构不同，规则不通用） | — |

## gatekeeper 机制（六步，全部实测）

1. 业务请求 ⇒ **403 + JSON** `{"challenge_url":"/__gatekeeper_challenge/start?return=%2F","error":"challenge_required"}`（body 仅 ~90 字节，content-type JSON）
2. GET `challenge_url` ⇒ 验证页 + `Set-Cookie: __Host-gk_browser_<hash>`（初始绑定 cookie）
3. 页面内联 `gatekeeperChallenge.start({challengeId, ticket, verifyUrl, workerUrl, difficultyBits:16, lifeMs, computeMs, submitMs})`
4. **PoW**：`SHA-256("gatekeeper-pow-v1:" + challengeId + ":" + nonce)` 前导零 bit ≥ difficultyBits；nonce 十进制字符串从 "0" 递增
5. POST `verifyUrl` `{challenge_id, ticket, nonce}` —— ★ **必须带 same-origin `Origin` + `Referer`**（缺 ⇒ `403 {"error":"binding_mismatch"}`，页面提示「请允许 Cookie」是误导）
6. 通过 ⇒ `{"status":"passed","mode":"navigate"|"manual"}` + 放行 Set-Cookie ⇒ 重试原请求 200

实测解 PoW：16 bit 需 5.5 千~8.8 万次 SHA-256，Node 同步算 **<1s**。**纯算力挑战，无浏览器指纹检查。**

## 引擎实现（本轮交付）

- `packages/core/src/net/gatekeeper.ts`：纯函数三件 —— `parseGatekeeperGuide`（从严判据防误触发：必须 403 + content-type JSON + 小 body + 恰好该形态）/ `parseGatekeeperCfg`（bits 上限 24，>24 拒解）/ `solveGatekeeperPow`（上限 2^24 次）
- `packages/core/src/net/index.ts` `createHttpClient.request`：成功响应过 `maybeSolveGatekeeper` ⇒ 探测 → GET 挑战页 → PoW → POST verify → **重试原请求一次**；任何失败 ⇒ `warnOnce` 留痕 + **原 403 原样返回**（不吞、不伪装）
- **解证子请求走 `fetchOnce` 直连（绕闸门）**：解证发生在 request 的 lease 槽位内，再 acquire 会自己等自己
- **cookie 桥**：局部 jar = 调用方 Cookie 头起底 ⊕ 解证全程 Set-Cookie；通过后用合并 jar 重试，并把全部 Set-Cookie 合并进重试响应的 `set-cookie` ⇒ 上层 `harvestCookies`（engine）自然把放行 cookie 回收进源 jar

冒烟（接线后 createHttpClient 真打卡子站）：首次 403→PoW(1.6 万次)→200「🌈️包子漫画」986ms；再次 200。

## 得间那半：为什么必须弹真窗口

挑战页加载 `TCaptcha.js`（appid `2017163193`），用户完成滑块/点选 ⇒ `res={ret:0,ticket,randstr}` ⇒
`POST /WafCaptcha`，body 四行 `ret\nticket\nrandstr\nseqid` ⇒ 200 ⇒ reload 带放行 cookie。
`ticket/randstr` 由腾讯天御签发，**脚本无法伪造**（这就是验证码存在的意义）。
可行路径：桌面端（L2 渲染层是真 Chromium）在源请求被此形态拦截时**弹一个小窗口跑 TCaptcha**，
用户滑一次 ⇒ 抓 `/WafCaptcha` 成功后的 cookie 存源 jar ⇒ 之后静默。
另注意：同一站点会在「403 硬拦截页」与「200+验证码页」间漂移（疑与 IP 信誉/频率有关），
探测判据要同时认这两种（403+WAF页 / 200+`var seqid`）。
