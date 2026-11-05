# `#789` `m.ailisw.com` 正文 61s 剖析：不是 `replaceFont`，是 `nextContentUrl` 串行追 30 页

> 2026-11-05 · 轮次 **791**（`node scripts/rounds-index.mjs --next` 返回 791；今日 `01`~`12` 已被其它会话占用，本文是当日第 13 篇）。
> **只测不改**：未改源规则、未改引擎、未改 `apps/web`；测量脚本都在 `tmp/`（不提交）。测量阶段不写文档，本文与 backlog 一次性落盘。
> 硬约束（用户原话）：字体还原结果必须逐字一致，不能因为加速换字/丢字。

## 1. 结论（先看这两句）

**第一句（61s 的占比，隔离服务单章 `content`＝60.48s）**：页面 HTML 抓取 **13.4s / 22%**（30 次）＋ `.dat` 正文抓取 **18.8s / 31%**（30 次，首次含冷 DNS 9.8s）＋ DNS 失败与 12s 超时重试的额外等待 **≈26.3s / 43%**＋引擎求值/段落化/序列化 ≈2s / 3%；**规则 JS CPU 合计只有 51ms（<0.1%），`java.replaceFont` 调用 0 次、0ms（0%）**。

**第二句（算法还是实现）**：两者都不是。瓶颈是**源规则把「下一页正文」写成了 `a.next@href`＝下一章**，引擎按 Legado `nextContentUrl` 语义忠实地串行追 **30 页**（`MAX_CONTENT_PAGES=30`），把一章正文变成 30 章的抓取；`replaceFont` 的算法已是 O(字数)、实现也全是 `Map.get`（逐字 ≈1µs，无全表扫描），而且**这条源现在根本没有走到字体分支**。

## 2. 现场与取数

### 2.1 真实章节

- 源：`https___m.ailisw.com`（`🔞爱丽丝书屋`），书 `https://m.ailisw.com/hyeE.html`（350 章）。
- 3000 现场（`above`、bundle 已生效）连跑 3 章：`60,594ms / 60,888ms / 61,599ms`，复现用户报的 61s。
- 章节 `2.html` 的物料：页面 HTML 14,138B；`initTxt` 指向 `//o.ailisw.com/data/chapter/…/2.dat`（4,926B）。

### 2.2 隔离测量（排除并发干扰）

3000 上有其它会话/UI 的并发请求（同一窗口 `net.requests=49` 中混着别人的 `.dat`），所以另起一份临时数据目录＋端口 3697（`YUEDU_FREEZE_PROBE=1`），**只发一个 content**：

```
content[2] total=60482ms status=200 paras=964 textLen=21561
delta net = {"requests":48,"bytes":566440,"errDns":2,"errTimeout":1}
blocks   = sandbox-host{n:23,totalMs:32873,maxMs:9246}
           sandbox-eval{n:1,totalMs:147} · l1-eval{n:23,totalMs:22}
[rpc-http] GET …/2.dat 失败：DNS 解析失败（域名可能已失效）
[rpc-http] GET …/3.dat 失败：DNS 解析失败（域名可能已失效）
```

**一章正文 → 48 个 HTTP 请求、566KB**；真正的「字体」请求是 0 个。

### 2.3 源规则回放（同一台机、同一物料、逐步计时）

按源 `<js>` 的每一步等价回放（页面抓取 → `initTxt` → `.dat` → 正则/反转义/映射对 → 实体 → 字体分支 → 收尾），并同样按 `a.next@href` 追页：

```
pages=30 total=32198ms pageFetch=13371ms datFetch=18767ms ruleCpu=51ms ttfHits=0/30
```

逐页读数（节选）：

| 页 | 页面 ms | `.dat` ms | 规则 CPU ms | 正文字数 | `ttf;base64` |
|-|-|-|-|-|-|
| 2（首帧） | 2085（冷） | 9804（冷 DNS） | 5 | 1089 | 无 |
| 3 | 1834 | 257 | 4 | 1149 | 无 |
| 4~20 | 330~348 | 251~277 | 1~3 | 982~1284 | 无 |
| 21~31 | 330~345 | 249~1568 | 1~2 | 941~1364 | 无 |

- `mapJoin`（映射对 `split/join`，整段跑 8 对）每页 **0.15~1.13ms**；`entity`（`&#x…;` 解码）每页 **0.34~2.9ms**；`fontMatch` 每页 **0.01~0.02ms**。
- **30 页全部没有 `ttf;base64`** ⇒ `java.replaceFont` 一次都没被调用（`ttfHits=0/30`）。另抽样 4 个不同书/章节页（`80RF/1`、`hyeJ/1`、`hyeE/5`、`hyeE/120`）也全是 `ttf=0`。

### 2.4 引擎 60.5s 与回放 32.2s 的差额

差额 28.3s ≈ `errDns 2` 的解析/重试等待＋`errTimeout 1` 的 12s 请求预算＋30 页求值调度；`sandbox-host` 累计 32.9s、`sandbox-eval` 仅 147ms ⇒ **等待在网络/DNS，不在 CPU**。

## 3. `replaceFont` 这一层：给它一个完整的口径（虽然本源没调用）

用源规则里的「正确字体」真身（`SourceHanSansCN-Regular.ttf`，10,269,024B，31,032 字形）做微基准；error/correct 用同一只字体（恒等映射，专门量「逐字匹配」本身）：

| 项目 | 读数 |
|-|-|
| `parseTtf` 单次（冷） | **592 / 656 / 716ms**（3 次），`numGlyphs=31032`、`mapped=30441` |
| `replaceFont` 1,089 字（一章一页） | **1.17ms ≈ 1.08µs/字** |
| `replaceFont` 10,000 字 | 10.44ms（1.04µs/字） |
| `replaceFont` 30,000 字 | **9.79ms**（0.33µs/字，JIT 热后） |
| `replaceFont` 60,000 字 | 11.37ms（0.19µs/字） |
| `replaceFont` ×30（同一句柄） | 7.3ms 合计 |

- 逐字路径：`isBlankUnicode`（`Set.has`）→ `glyfOf`（`Map.get`）→ `glyfIdOf`（`Map.get`）→ `unicodeOfGlyf`（`Map.get`）⇒ **每字 3 次 Map 查找，O(字数)**；**没有** `Array.find` 全表扫描、没有每字 `JSON.parse`、没有每字重建索引。
- 同一 TTF 的解析次数：`queryTtfOf` 以**入参字符串 sha256** 为键缓存（`TTF_CACHE_MAX=8`），`SourceHanSansCN` 走 URL ⇒ **每进程只解析 1 次**；站点下发的 `ttf;base64` 若**每章不同字节**，则每章 1 次 `parseTtf`（≈0.6s/章）。本源的页面没带 base64，所以当前是 **0 次/章**。
- 结论：即使站点恢复字体反爬，**最坏成本是 0.6s/章（解析）＋ ~1ms/页（逐字）**，量级与 61s 相差两个数量级；**61s 与 `replaceFont` 无关**。

## 4. 判读：这是源规则问题

源 `ruleContent` 里：

```
"nextContentUrl": "a.next@href"
```

而该站的 `a.next` 指向的是**下一章**（`/hyeE/3.html`），不是「本章下一页」。引擎 [engine.ts](file:///f:/yuedu_PC/packages/engine-legado/src/engine.ts#L5481-L5519) 按 Legado `BookContent` 语义循环追页、封顶 `MAX_CONTENT_PAGES=30` ⇒ 单章请求被放大成 **30 章 ×（页面＋`.dat`）**。这不是算法复杂度问题，也不是实现低效，而是**规则语义误配＋网络/DNS 放大**。

此外副作用是**正文语义已经不对**：用户拿到的「一章」实际拼进了 30 章（`textLen ≈ 30k`）；首帧 `.dat` 一旦 DNS 失败，拼进去的还是「解析失败」占位。

## 5. 修法方案（不改源，只给选项）

### 方案 1（推荐，源侧一行）：`nextContentUrl` 清空或指向真正的站内分页

- 收益：60.5s → **冷启动 ≈11.9s（首帧页面 2.1s＋首 `.dat` 9.8s 冷 DNS）**，DNS 热后 **≈0.6s**；请求数 48 → 2；正文回到单章。
- 语义风险：**低**。Legado 的 `nextContentUrl` 本义就是「同一章续页」；现在把 30 章拼进一章才是语义错误。唯一需要源作者确认的是「是否本来就想要一次多章」。
- 引擎不动：符合用户约束「引擎可给缓存/hook，但不替源改行为」。

### 方案 2（引擎侧护栏，可选、默认关）：追页数可观测量＋可配置上限

- 做法：给 `content` 的追页循环加一条 trace/日志（`[content] nextContentUrl pages=n urls=…`），并允许源级/全局 `contentNextPages` 覆盖（默认仍 30，保持现状）。
- 收益：**没有直接提速**，但下次同类误配一眼可见（当前 61s 里 48 个请求完全不可见）；把上限调到 1 时等于方案 1 的效果。
- 语义风险：**中**。若默认下调，会截断真正多页的源；按「URL 是否与章节列表连续」自动判定属于启发式，可能误杀 `1.html→2.html` 的真分页 ⇒ **只能默认关/仅观测**。

### 方案 3（字体层，仅当站点恢复 ttf 时）：惰性索引

- 做法：`parseTtf` 现在为**全部字形**预生成轮廓点串（31k 字形 ≈ 0.6s）。可改为「正查按需、反查按 key 惰性建」，或用「本章实际码位集合」限定建索引范围。
- 收益：每只字体 0.6s → 估 30~60ms；对本源当前 **0**（无字体分支）。对「每章换字体」的站点最多省 ~18s/30 页。
- 语义风险：**低**，但必须锁死「同一 `keyOfGlyph` 生成的字符串、同一 `glyphToUnicode` 首值语义」——输出必须逐字一致；需要新增单测对比优化前后整段输出字节相等。

## 6. 决定与 backlog

- **本轮不改引擎、不改源**：根因在源规则的 `nextContentUrl`；方案 1 需源作者决定（用户明确「别擅自改源」）。
- 建议先落**方案 2 的观测行**（只在日志里暴露追页数）作为下一轮的可选项；真正降 61s 依赖方案 1。
- `#789` 状态：**根因已定位，转源侧**；验收口径不变（单章 content 降到可接受区间且正文完整），但不在引擎侧关闭。

## 7. 复现脚本（`tmp/`，未提交）

- `tmp/probe789-run.mjs`：3000 现场三章计时（60.6/60.9/61.6s）。
- `tmp/probe789-seg.mjs`：单章前后 `/api/diag` 净计数（48 请求 / 566KB）。
- `tmp/probe789-iso.mjs`：临时数据目录＋端口 3697，单章 60.5s、`errDns=2`、`errTimeout=1`。
- `tmp/probe789-replay.mjs`：按源规则逐步回放，输出 `pages/pageFetch/datFetch/ruleCpu/ttfHits` 与逐页明细。
- `tmp/probe789-ttfsample.mjs`：抽样页面 `ttf;base64` 命中（0/4）。
- `tmp/probe789-font.mts`：`parseTtf` / `replaceFont` 微基准（真实 10.2MB 中文字体）。
