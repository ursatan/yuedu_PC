# 2026-10-19（`#519` 有头 Chromium 标签页越积越多 + 已清关 host 直接渲染）

## 一、标签页泄漏（用户实测：「拉起时就有多个，阅读过程中越来越多」）

### 实测复现（本地页面，排除站点因素）

`.tmp-519/probe-tabs.mts`：`acquire` 一次 + 每轮「acquire + render」5 轮，统计 `Target.getTargets`：

```
修复前：pages 2 → 4 → 5 → 6 → 7 → 8        （每轮 +1，blank 每轮也 +1）
修复后：pages 1 → 1 → 1 → 1 → 1 → 1        （稳定 1 个，blank 0）
```

### 根因：三处 `context` 过滤判据写错（`#514` 引入）

```ts
// 旧（三处一致）
(t) => t.type === 'page' && (s.browserContextId ? t.browserContextId === s.browserContextId : !t.browserContextId)
```

`!t.browserContextId` 的假设是「默认 context 的 target 不带该字段」——**实测是错的**：
Chromium 的 `Target.getTargets` 对默认 context 的 target **也带** `browserContextId`
⇒ 过滤后恒为空集。三个后果一一对应三种现象：

| 位置 | 错误后果 |
|---|---|
| `pickPageTarget` | 认领不到已有标签 ⇒ **重启后（`pageTargetId` 在内存里，已丢）每操作一次就新建一个** = 「拉起时就有多个」 |
| `closeBlankTabs` | 认为没有页面 ⇒ **空白页永远收不掉** |
| `closeRenderTarget` | 认为「只剩渲染 tab」⇒ 每次收尾**先补一个 `about:blank`**；`closeTarget` 的判定也随之失真 |

诊断日志（`YUEDU_TABS_DEBUG=1`）实证：`scoped=0 all=3` —— 明明 3 个 page，过滤后 0 个。

### 修法

默认模式**不过滤**（一只浏览器只服务本会话，全部 page 都归自己）；context 模式仍按 contextId 过滤：

```ts
(t) => t.type === 'page' && (s.browserContextId ? t.browserContextId === s.browserContextId : true)
```

另加 `YUEDU_TABS_DEBUG` 诊断（打印 `scoped/all/ctx` 与 `closeTarget` 的 `success`），默认关闭。

> 为什么「多个标题一模一样的标签」：acquire 的 tab 被复用导航到 `?i=N`，渲染 tab 也是同一个 URL
> ⇒ 两个同名页。用户看到的就是这个。

## 二、`#519` 已清关 host 直接渲染（跳过必然 403 的往返）

`#518` 已证明：同 URL/UA/Cookie 下 `curl` 200、Node `fetch` 恒 403（TLS 指纹）。
⇒ 对「已经确认需要渲染」的 host，再先发一次 HTTP 只是白付 ~200ms。

- `HubOptions.antibotPreflight?(url, sourceId): boolean`（新）；
- 命中 ⇒ 不调 `http0.request`，直接进重放（合成的 403 占位作为 fallback）；
- server 侧判据 = `clearedHosts`（该 host 30 分钟内渲染成功过）；
- 重放逻辑抽成 `tryReplay(fallback)`（成功缓存 `#518` / 失败冷却 / 留痕，唯一实现）。

## 验证

- `hub.test.ts` 新增：`antibotPreflight: () => true` ⇒ **`httpCalls=0`**、`replayCalls=1`、返回渲染结果；
- 标签页实测：5 轮后稳定 **1 个**（修复前 13 个）；`tsc` 通过；bundle 已重打；
- facade 全量 **83/83**。
