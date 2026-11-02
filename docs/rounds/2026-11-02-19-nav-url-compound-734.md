# 2026-11-02-19 · `#734`（挂 `#731`）验证窗「无标题 / 不导航」根因：复合键被当 URL

> 写权限：`packages/facade/**`、`apps/server/**`、`docs/**`；未改 `apps/web/**`、`data/**`。
> 编号：`rounds-index --next` = `#734`；立项行仍是 backlog §5 的 `#731`（已就地更新为「四断点」）。
> 未动用户 `3000`、未改任何代理设置、未重打 `apps/desktop/server-bundle.mjs`。

## 结论（按用户给定顺序核过）

**不是代理，不是旧产物，是「复合键当导航 URL」。**

1. 代理：`ProxyEnable=0`、WinHTTP 直连、无 `HTTP(S)_PROXY/ALL_PROXY`；`curl --noproxy` 与直连都是
   **403**（Cloudflare 对 curl UA 的拦截，4.5s / 1.1s）⇒ 网络可达，无代理差异。
2. 产物：3000 进程 pid 28660 启动于 **23:05:13**，晚于 bundle 的 **22:33:44** ⇒ 已重启、非旧 bundle。
3. 真因（用户日志原文）：
   `Page.navigate 返回错误：Cannot navigate to invalid URL · https___www.asianfanfics.com|`https://www.asianfanfics.com/browse?page=1``
   —— `hub.renderChallenge` 把缓存键 `${sourceId}|${url}` 传给了 `antibotReplay`，
   服务端再拿去 `openVerification` / `render` ⇒ Chromium 拒导航 ⇒ 15s 后「导航未完成：url=(空)」
   ⇒ 用户看到的就是**空白、无标题**的窗口。

## 根因链（代码）

```
hub.renderChallenge  const key = `${sourceId}|${url}`   （缓存键，正确用途：antibotHtml/antibotTried）
        └── 曾误传：antibot(key, sourceId, …)          ⇒ 应为 antibot(url, sourceId, …)   ← 已修（hub.ts）
        └── index.antibotReplay(url) → antibotPassPage(url)
              ├── render(url)                           ⇒ 复合串渲染必然失败
              └── openVerification({ url })              ⇒ bootInto → Page.navigate(复合串)
                                                          ⇒ Cannot navigate to invalid URL
```

## 改动

| 位置 | 改法 |
|---|---|
| **新增** `apps/server/src/nav-url.ts` | `normalizeNavUrl()`：纯 URL 原样；否则按**第一个** `|` 切分、剥反引号/引号/尖括号/空白；非 http(s) 或 `new URL` 失败 ⇒ 抛 `导航 URL 非法：<原串>` |
| `packages/facade/src/hub.ts` | `antibot(key, …)` → **`antibot(url, …)`**；`key` 只留给缓存 |
| `apps/server/src/verification.ts` | `openVerification` / `navigateVerification` 入口统一 `normalizeNavUrl`（非法 URL 导航返回 false，不下发 CDP） |
| `apps/server/src/index.ts` | `antibotPassPage` 入口统一 `normalizeNavUrl`（渲染与验证窗两个去向一次洗净） |
| `verification.ts` `bootInto` | UA 注入**重试一次**，两次失败抛 `无法对齐验证会话 UA：…`（不再打「已对齐」却指纹不同源） |
| `verification.ts` `bootInto` | 复用实例 attach 实测 > `ATTACH_SLOW_MS`(8s) ⇒ `release` + 重新 `acquire` + 重新 attach（用户日志 `reused=true` attach 10.5s 后 UA 超时的半死实例） |

失败信息保持自解释：`导航未完成（15s）：最终 url=… · readyState=… · 标题=…`（`isDocReady` 要求 `http(s)` + `interactive/complete`）。

## 实测（用用户日志里的真实复合串，本机临时实例）

```
[probe] meta = {url:"https://www.asianfanfics.com/browse?page=1", phase:"starting"}
[verify] boot attach +6072ms · target=7D9C25E4 created=true
[verify] targets@attach: 7D9C25E4 about:blank "about:blank" | F6C7EF04 about:blank "about:blank"
[verify] boot navigate +7598ms · ok                       ← 不再有 Cannot navigate to invalid URL
[verify] 页面就绪：url=https://www.asianfanfics.com/browse?page=1 · readyState=interactive · 标题=Latest Stories - Asianfanfics
[verify] targets@ready: 7D9C25E4 https://www.asianfanfics.com/browse?page=1 "Latest Stories - Asianfanfics"
[probe] t=9s phase=cleared
```

## 回归锁

- `apps/server/src/__tests__/nav-url-731.test.ts`（5 条）：真实复合串 ⇒ 纯 URL；反引号/引号/空白；`|` 出现多次
  与「纯 URL 自带 `|` 不被切」；`about:blank` / 空串 / `ftp:` / 非 URL ⇒ 抛「导航 URL 非法」；
  并锁「hub 传 url 不传 key + 三处入口都过 `normalizeNavUrl`」。
- `verification-731.test.ts` ⑦：UA 注入 `for (… i < 2 …)` 重试 + `无法对齐验证会话 UA：`；
  `reused && attachMs > ATTACH_SLOW_MS` ⇒ 「重建会话」且 attach 至少两次。
- 结果：本次两文件 **12/12**；server 全量 **191/191**；facade **135/135**；
  `apps/server` + `packages/facade` typecheck 全绿（`pnpm -r typecheck` 被同日另一会话未完成的
  `core/src/__tests__/jslib-mirror-732.test.ts`（TS6133）挡住，与本轮无关）；
  `pnpm check:docs` 266 个 md 超标 0、`check:probes` 语法预检 162 个脚本通过。

## 遗留

1. Aff 有 Cloudflare `Just a moment`：导航修好后**仍需在浮层里人工过一次**（本次本机直连直接出正文，
   未触发挑战；用户环境触发时属正常流程）。
2. **用户 3000 跑的是 `apps\desktop\server-bundle.mjs`（bundle），不是源码**：现有 bundle 于
   **22:33:44** 重打（`#733`，含 `68e150e`），**早于本轮提交 106dc92（23:42）** ⇒ 不重打 bundle
   则本轮修复**不生效**。本轮不覆盖他人产物，需产物侧再重打一次后重启 `start-server.bat`；
   临时也可改跑源码 `npx tsx apps/server/src/index.ts` 验证。
3. 若仍出现 `[verify] boot acquire … reused=true` 且 attach 过慢：按新日志应能看到「重建会话」后成功；
   若重建也失败，把 `[verify]` 全段贴回。
