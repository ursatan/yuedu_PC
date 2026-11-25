# 2026-10-19（`#518` 回看已读章节必 403：不是源站，是我们自己的闸门）

## 用户质疑（完全正确）

> 「chromium 窗口还在，往后读也正常，也能一直缓存，为什么往回读的时候会因为源站反爬失败，
>  刷新也不行？刷新不是重新对章节链接发起请求么？」

上一轮我把原因归给「源站反爬」，那是结论不是证据。这轮按证据链查到底，结论是**我们的三层缺陷叠加**。

## 证据链（每步都有对照数据）

### ① 同一 URL、同一 UA、同一 Cookie：`curl` 200 / Node `fetch` 403

```
curl  -A "<源里的 Android UA>"                                       → 200 / 19990 字节（真页面）
curl  同 UA + 源 cookie jar（含 cf_clearance）                        → 200
curl  换 PC UA / 不带 cookie                                          → 全部 200
Node fetch（undici）默认 UA                                           → 403 / 5510 字节（Just a moment...）
Node fetch + Android UA                                               → 403
Node fetch + Android UA + 完整 cookie                                 → 403
```

⇒ **差异不在请求头，在 TLS 指纹**。CF 对 undici（Node 内置）的 ClientHello 判 bot，对 curl 放行。
⇒ **13txt 的所有 HTTP 直连在引擎里必然 403**，能读到正文全靠 `antibotReplay`（常驻有头 Chrome 渲染）。

### ② 为什么「往后读正常、往回读必 403」

`packages/facade/src/hub.ts` 的重放护栏（旧）：

```ts
const key = `${sourceId}|${url}`;
const last = this.antibotTried.get(key);
if (last && Date.now() - last < 600_000) return resp;   // 同 URL 10 分钟只重放一次
this.antibotTried.set(key, Date.now());                 // ← 成功也记！
```

时序：

| 时刻 | 动作 | 结果 |
|---|---|---|
| T0 | 第一次读第 8 章 | HTTP 403 → 重放（渲染 6.5s）→ 成功 → **记 `antibotTried[url]=T0`** |
| T1 | 回看第 8 章（本地缓存已被 `#516` 前的 bug 删掉） | HTTP 403 → **10 分钟内已记过 ⇒ 直接返回 403** |
| T1 | 点「刷新正文」 | 同上 ⇒ 403（刷新确实重新发请求，但被闸门短路） |
| T2 | 往后读第 9 章（新 URL） | 从未重放过 ⇒ 正常重放 → 成功 |

⇒ **不是「旧章节被源站拒绝」，是我们在「重放成功」之后把该 URL 关进了 10 分钟小黑屋。**

★ 更糟的是：`hub.test.ts` 当年把这个 bug 写成了**预期行为**：
`assert.equal(title, 'b1=18 b2=66', '第二次同 URL 命中 10 分钟去重拿原 403')`
—— `b2=66` 就是挑战页长度。测试把缺陷固化了，所以一直没被发现。

## 修法

`hub.ts` 区分「成功」与「失败」：

| 情形 | 旧 | 新 |
|---|---|---|
| 重放成功 | 记 10 分钟冷却（⇒ 下次返回 403） | **写成功 HTML 缓存 + 解除冷却** |
| 重放失败 | 记 10 分钟冷却 | 不变（防打爆渲染额度） |
| 同 URL 再次请求 | 直接返回 403 | **命中成功缓存 ⇒ 200**（且不再等 6.5s 挑战） |

- `antibotHtml`：`Map<sourceId|url, {html, at}>`，TTL 10 分钟、上限 200 条（≈4MB），LRU 淘汰；
- 占位写入 `antibotTried` 仍保留（防同一 URL 并发各起一次渲染），**成功后立刻 delete**；
- server 侧的 `!html || isChallengePage(html) → null` 保证挑战页不会进缓存（复核过）。

## 验证

- `hub.test.ts` 更新：`b1=18 b2=18`（两次都是真页面），`calls=1`（只渲染一次）；
- 新增反向用例：重放失败 ⇒ 两次都是原 403，`calls=1`（冷却语义没丢）；
- facade 全量 **82/82**；`tsc` 通过；bundle 已重打。

## 顺带说明（用户可能关心的两点）

1. **为什么 13txt 每一步都慢**：新 URL 必然先吃一次 HTTP 403（TLS 指纹），再走渲染（冷 6.5s / 热 1.2s）
   ⇒ 「目录加载慢」里有相当一部分是这条链路。后续可做「已清关 host 直接渲染」快路径（挂 `#519`）。
2. **`cf_clearance` 救不了 HTTP 直连**：server 注释里早就写过「cookie 确实回收了，但 http 直连
   因 UA/TLS 指纹绑定不可用」——本轮实测再次确认，且与 UA 无关（换 UA 仍 403）。
