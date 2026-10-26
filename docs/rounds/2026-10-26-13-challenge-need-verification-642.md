# 第 13 轮 · `#642`（`#11`）挑战页升级 needVerification

> 用户第 4 条给的下一个动作：`#11 挑战页升级 needVerification`。
> 同轮附带：`#1`/`#15` 需用户重启后实机复核（我做不了），故先并进 `#11`。

## 1. `#11` 的真因（与立案时的猜测不完全一致）

立案写法是「探索遇 CF 挑战页要升级 needVerification（现静默 0 条）」。查完链路后精确到三条：

| 层 | 现状 | 缺口 |
|---|---|---|
| `verification.ts` | 完整验证流（开窗/轮询/清关/收割 cookie） | **无** —— 能力早就齐了 |
| `index.ts` `/api/run` | `needVerification()` 只 `verificationForSource` 转发**已存在**的会话 | 引擎没开窗 ⇒ 前端什么也收不到 |
| `facade` `ctx.http` | 撞盾 ⇒ `antibotReplay`；失败 ⇒ **静默 return fallback**（只 warn 一行） | ① 判据缺口 ② 失败不记账 |
| `web` `api.ts` | 有 `pickNeedVerification` + 过完自动重跑 | **无** —— 只等一个永远不会来的字段 |

★ 所以「服务端验证流 + 前端验证门」都是现成的，缺的是**中间那一跳**：
「引擎知道撞了盾」这件事从来没离开过 `hub.ts` 的一个 `console.warn`。

## 2. 判据缺口：CF「硬拦截页」根本没有 `Just a moment`

旧代码两条分支：
```
(403|503) + 弱特征（含 cloudflare/安全验证/captcha…）
任意状态  + 强特征（just a moment|cf_chl|challenge-platform|cf-browser-verification）
```
CF 的 **Access Denied 页**（`Error 1020` / `1015`）是**硬拦截**：不是 JS 挑战，正文只有
`Attention Required!` + `cf-error-details` + `Ray ID`，**状态码常回 404**。
⇒ 两条分支**一条都不进** ⇒ 不重放、不记账 ⇒ 引擎拿拦截页当正文解析 ⇒ 0 条。
与「顶点小说（`m.terry-haass.com`）静默 0 条」的现象完全对得上。

**改法**：`core/diag/self-fetch.ts` 的 `CHALLENGE_SIGNATURES` 追加两条**高特异**特征
（`attention required|cf-error-details|error 10(15|20)` 与 `enable javascript and cookies to continue`），
`facade` 侧再加一条判据 `CHALLENGE_STATUS(403/404/429/503/1020) + isChallengePage 命中`。

★ **不用泛化的 `cloudflare` 字样做这一条**：CF 前置站点的**正常正文**里到处是它
（`cdn.cloudflare.com`、`cdn-cgi`），认它等于把每个成功页都判成挑战页（`#564` 同类教训）。
反向锁见 `self-fetch-561.test.ts` 的 S-③c。

## 3. 记账缺口：失败必须留下「哪个 URL 没过去」

`hub.makeContext` 新增第 5 个参数 `challenges?: ChallengeHit[]`（只有 `run()` 传，
其余通路传 undefined ⇒ 零开销、零行为变化）。`ctx.http` 的 `giveUp()` 在**三种失败**
（渲染返回空 / 重放抛错 / 10 分钟冷却中）都记一条，成功后还会用
`isChallengePage(hit.html, chalVia)` **收窄复查**一次（这是 `#564` 的教训：过盾后的正文常残留
`challenge-platform` 脚本，全量复查会把成功判成失败 —— 所以只复查当初命中的那条特征）。

`run()` 末尾：**有记账 ⇒ 附 `netChallenge` 到响应 + 跳过浏览缓存**。
跳过缓存是必须的：这份结果不是真内容，缓存它会让用户过完验证回来还命中旧的空结果。

## 4. 服务端那一跳

```ts
const needVerification = async (res?: unknown) => {
  const exist = verificationForSource(sid);   // ① 已有会话（antibotPassPage 开的）
  if (exist) return {...};
  const hit = pickChallengeHit(res);           // ② 引擎记的 netChallenge
  if (!hit) return undefined;
  try { return await openVerification({sourceId: sid, url: hit.url}); }  // 主动开窗
  catch (e) { console.warn('撞挑战页但开验证窗失败…'); return undefined; }  // 不静默
};
```
前端在有 `needVerification` 时行为不变（弹浮层 → 过完重跑一次）；
**没有** `needVerification` 时新增 `showNetChallengeNotice`：Toast 说清
「站点要求过验证（via · host）—— 本次没拿到正文，所以列表是空的」。旧行为是一个字都没有。

## 5. 取证（本机能拿到的证据，按可信度排）

**① 端到端探针**（真 `LegadoEngine` + 真 `EngineHub` + 真判据，本地 mock 当站点）
`tmp/probe-challenge-642.mts`，源用磁盘上真实的 `⚡📂顶点小说`（只把 `bookSourceUrl` 换成 mock）：

| 档 | mock 响应 | 结果 |
|---|---|---|
| `--status=404`（默认） | CF Access Denied 页 | 列表 **0 条** + `netChallenge{via: Cloudflare 拦截页(Attention Required/1020), urls:[分类页]}` ⇒ PASS |
| `--status=403` | 同上 | 同上 ⇒ PASS（旧代码也走这条，确认没回归） |
| `--body=normal` | 正常分类页 | **4 条** + `netChallenge=undefined` + **重放 0 次** ⇒ PASS（不误伤） |

★ 为什么不打真站：`m.terry-haass.com` 本机**连不上**（`curl` status=000，直连与代理都 20s 超时；
DNS 正常解析到 CF 的 104.21.53.77 / 172.67.210.100）。拿真站做对照只能得到「网络不通」，
说不出任何关于判据的话 ⇒ 把「站点回什么」做成自变量。

**② 回归锁**（`+5`，全绿）
- `packages/facade/src/__tests__/challenge-642.test.ts`（4 条）：404 硬拦截页**必须进重放** ·
  重放失败必带 `netChallenge`（url/via/count）· 抛错与冷却中同样记账 · 正常页不进重放也不带 marker。
- `packages/core/.../self-fetch-561.test.ts` 追加 S-③c（1 条）：新特征命中 + `cloudflare` 域名反向锁。

**③ 全量测试**：core **1095/1095**（+1）· facade **102/102**（+4）· engine-legado **283/283**；
`tsc --noEmit`（core/facade/server）与 `vue-tsc`（web）全干净。

## 6. 教训

1. **「能力已经有了」不等于「链路通了」**：`#11` 立案时以为要大改服务端验证流，实际那半边一行没动。
   先画一遍「谁知道什么、经过谁传出去」比先写代码省一轮。
2. **判据的「状态码 × 特征」是二维的**：`(403|503)+弱` 与 `任意+强` 这个二维表漏掉整整一格
   （`404 + 硬拦截`）—— 漏的那格恰好是用户遇到的。
3. **失败路径的 `return fallback` 是静默的重灾区**：重放失败 → 回退 → 引擎照常解析 → 0 条。
   凡是「回退到一个已知不可用的东西」，都要顺手把「为什么回退」传给上游。
