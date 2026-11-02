# 2026-11-02-16 · `#730` 爱丽丝书屋按「域名失效」收口

> 本轮写权限：`data/**`、`docs/**`、`scripts/**`、`apps/desktop/**`；`apps/server/**` 只读排查。
> **未改** `packages/**`、`apps/server/**`、`apps/web/**`；未碰 `apps/server/src/verification-code.ts`。
> 编号：`rounds-index --next` = `#730`（`#727` 验证码窗口、`#729` bundle 重打已占）。
> ⚠️ 源改动无热更新，**需重启服务**后生效；本轮未动用户 3000 进程。

## 一句话结论

**`m.ailisw.com` 已域名停靠 / 域名失效（用户实机确认）⇒ 本轮按「不可达」收口。**
「验证窗 → 收割 → 重放」链路**无法用该域验收**，修复项保留为能力储备，**不结案为“已验证”**；
源记录不删，等新域；`#716` 的 TTF 替换保留（有效链接已核实 200）。

---

## 1. 收口证据

| 观测 | 结果 |
|---|---|
| 用户实机 | 页面为**域名停靠页**（用户确认域名失效/停靠） |
| 本轮早前验证窗（桌面 Chrome 导航首页） | `title=域名停靠` · **1318 B**，不是正常首页 |
| 本轮 `curl` 首页（桌面 UA） | **401** · 响应体 **959 B** · WAF 页（非正文） |
| 本轮 `curl` 首页（移动 UA） | **401** · 响应体 **959 B** · WAF 页（非正文） |
| `/api/run` category（临时实例 3581） | **200** · 190 B · **17.8s** · `items=0` |
| `/api/proxy` 分类第 1 页 | **401** · **1055 B** · `li.list-item` 命中 **0** |

WAF 原文（同一 IP，页面无 `<title>`）：

```html
IP(219.156.235.172)访问频率太高<BR>请输入验证码继续访问<BR/>
<form method=POST action=/shuku/0_0_0_1_0_0_0.html?_waform>
<img src='/__wafcaptcha?1793623726' ...>
<input type='text' name='__input' maxlength=6 ...>
```

> 结论口径：**停靠页（用户实机 / 浏览器）与 401 WAF 页（curl/引擎）都拿不到正文**；
> 不再花时间区分「WAF 频控」还是「停靠」，统一按**域名不可达**收口。

---

## 2. 本轮已查明的链路断点（能力储备，不代表已修）

| 断点 | 判据 | 证据 |
|---|---|---|
| **① 引擎不认「401 + 阿里云 WAF」** | `hub.wafHit=false` ⇒ 不走 `antibotReplay` ⇒ 不开验证窗、不收割 | 日志 `[antibot-check] 401 bodyLen=1055 …` 之后**无** `[hub] antibot-replay` / `[hub] 验证窗` / `[verify]` 行 |
| **② 验证会话与引擎 UA 不同源** | 浏览器 = 桌面 Chrome 151；引擎 = 源 header 移动 UA ⇒ 验证窗看到的页面形态与引擎请求不一致 | CDP `navigator.userAgent`：`Mozilla/5.0 (Windows NT 10.0; Win64; x64) … Chrome/151.0.0.0`；源 header：`Mozilla/5.0 (Linux; Android 12) … Mobile Safari/537.36` |
| **③ 源侧 `startBrowserAwait` 不建会话** | 无活会话时 `render()` 直接返回 `''`（不拉起浏览器），且只取一次 DOM，不等待人工 | `apps/server/src/browser-session.ts:2118` `if (!s) return '';`；临时实例跑分类后无 `e2e-728` Chrome 进程 |
| **④ 收割落点本身可用** | 人工制造 `len>2000` 触发清关，UA + 4 个 Cookie 确实回灌到引擎并落盘 | `[verify] 清关 ⇒ 已收割会话 UA 回引擎（…Chrome/151…）`；`[verify] 清关 ⇒ 已收割 4 个 Cookie 回引擎（m.ailisw.com,ailisw.com）` |
| **⑤ 回灌后重放仍失败** | 同指纹（桌面 UA + 4 cookie）请求分类页仍 401，且没有 clearance 键 | 临时 `cookies.json`：`https___m.ailisw.com => "c21=…; pf8=…; 5yhwu_t=4; 5yhwu_cdn=…"`；无 `__wafcaptcha`/`acw_sc__v2`/`aliyungf_tc` |
| **⑥ 源规则会自删 Cookie** | `ruleExplore.bookList` 命中 WAF 时先 `cookie.removeCookie(...)` 再 `startBrowserAwait` ⇒ 真拿到 clearance 也会被下一次 WAF 响应清掉（内存态） | `data/yuedu.db` 源 `https___m.ailisw.com` 规则原文 |

代码位置（只读排查）：

- `packages/facade/src/hub.ts:327` `CHALLENGE_STATUS` **不含 401**；
- `packages/facade/src/hub.ts:1066-1103` `weak` 只在 **403/503** 生效，`isChallengePage` 无阿里云特征 ⇒ `wafHit=false`；
- `packages/core/src/diag/self-fetch.ts:40-100` `CHALLENGE_SIGNATURES` 无 `__wafcaptcha`/`访问频率太高`；
- `apps/server/src/verification.ts` `CHALLENGE_RE` 同样无阿里云短语；`startProbe` 清关判据为 `len>2000`（1055 B 永不判清关）。

### 2.1 镜像实测（可作为「等新域」期间的替代）

| 调用 | 结果 |
|---|---|
| `https://www.alicesw.tw/`（HTTP） | **200** · 43091 B · 1.4s · 无 WAF，标题「愛麗絲書屋 (ALICESW.COM)」 |
| 库内镜像源 `https___www.alicesw.com`（`bookSourceUrl=https://www.alicesw.tw`，名「🐣爱丽丝书屋(极速版）」） | `home` 200/160ms；`category` **200** · **50 条** · 1.67s |

---

## 3. 改法

### 3.1 源侧（本轮不改，只给结论/可选改法）

- **保留上一轮已落库的 `baseUrl`**（回读确认仍是 `var x = baseUrl;`），**不要再因为域名停靠改第二次**。
- 域名失效期间：**改用库内镜像源** `https___www.alicesw.com`（`https://www.alicesw.tw`，实测 50 条）；
  或等源方新域后只替换 `bookSourceUrl`，规则其余不动。
- 若未来恢复 `m.ailisw.com` 且仍走 WAF：建议去掉无条件的 `cookie.removeCookie(...)`
  （它会把刚收割的 clearance 在内存里清掉，且对过验证没有任何帮助）：

```diff
 <js>
 var h = String(result);
 if (/wafcaptcha|访问频率太高|请输入验证码/.test(h)) {
-    cookie.removeCookie(source.getKey());
     var x = baseUrl;
     b = java.startBrowserAwait(x, '站点要求验证：加载完成后点返回');
     result = b;
 }
 result;
 </js>
 li.list-item
```

### 3.2 内核侧（本轮无写权限，仅报告，未落地）

1. `packages/core/src/diag/self-fetch.ts` 增加阿里云 WAF 特征（体积门保留）：

```ts
{ via: '阿里云 WAF 验证页（__wafcaptcha）', re: /__wafcaptcha|wafcaptcha|_waform|访问频率太高|请输入验证码继续访问/i, maxLen: 20000 },
```

2. `packages/facade/src/hub.ts` 的 `wafHit` 不依赖状态码（避免把普通 401 登录页误判）：

```ts
const ALIYUN_WAF = /__wafcaptcha|wafcaptcha|_waform|访问频率太高|请输入验证码继续访问/i;
const wafHit =
  wafRedirect ||
  ALIYUN_WAF.test(headText) ||
  (headText.length > 0 && (((resp.status === 403 || resp.status === 503) && weak) || strong || byStatus));
```

3. `apps/server/src/verification.ts`：`CHALLENGE_RE` 同步加上面的短语；验证会话启动/导航时把
   **源 header 的 UA + `Accept-Language` + 移动 viewport** 通过
   `Network.setUserAgentOverride` / `Emulation.setDeviceMetricsOverride` 注入，
   使验证窗与引擎请求同指纹（本轮实测差异见 §2 断点②）。

4. `apps/server/src/browser-session.ts`：`render()` 在无会话时返回 `''` 是既定语义；
   若要让源侧 `startBrowserAwait` 真正拉起浏览器，需显式区分「渲染请求」与「等人请求」，
   否则只能由 `antibotPassPage` 的验证窗路径承担。

---

## 4. backlog / 源 / 临时进程

- `docs/live/backlog.md:86`（`#639`）追加：`#8 爱丽丝登录（#716 落库；**11-02 m.ailisw.com 已域名停靠/失效 ⇒ 按不可达收口，源记录保留，等新域，不按 WAF 故障再修**）`；
  状态列补「爱丽丝子项挂起（镜像 `www.alicesw.tw` 实测可用）」。
- `#537`：backlog 第 88 行是 **bitmap 桥优化**，不是爱丽丝；爱丽丝「发现页」在
  `rounds/2026-11-02-09` 里沿用了同一个 `#537`（历史编号冲突已存在）。
  本轮**不改第 88 行**，爱丽丝子项统一记在 `#639` 的「等新域」口径里。
- `#716` TTF：保留，不回滚（有效链接已核实 200）。
- 源记录：`data/yuedu.db` 中 `https___m.ailisw.com` **不删**；`ruleExplore.bookList` 保持 `var x = baseUrl;` 不变。
- 临时进程：
  - `3581` **已停**（StopCommand 后 `3581 已释放`）；
  - 用户 `3000` 未动（监听 PID `8888`）；
  - 无残留 `chrome.exe`（`commandLine *e2e-728*` 0 条）。

临时文件（均在 `tmp/`，**不提交**）：

```
tmp/e2e-728/                  # 数据副本 + profile + cookies.json + vault.key
tmp/728-server.log            # 临时服务日志（含 verify 收割与 401 行）
tmp/728-home-desktop.html     # curl 桌面 UA 响应
tmp/728-home-mobile.html      # curl 移动 UA 响应
tmp/721-engine-proxy.html     # 回灌后重放的 401 WAF 原文
tmp/probe728-*.mjs            # 本轮探针（cookies/state/fingerprint/mirror/alt/…）
```

---

## 5. 变更与验证

- 文档：本文件 + `docs/live/backlog.md`（`#639` 一行）。
- 数据：无新改动（`baseUrl` 沿用上一轮，已在库；备份 `data/yuedu.db.bak721-20261102121237`）。
- 代码：无（`packages/**`、`apps/server/**` 未改）。
- 复核：`pnpm check:docs` 0 超标；只显式提交上述 docs 路径。
