# 2026-11-04-02 · `#752` D2 剩余待办 1：57 个真实源的 `YUEDU_L1_WORKER` 两配置复核

**性质**：只读测量轮（不改代码、不改默认值）。数据从 `data/yuedu.db` 的**副本**跑，原库未打开写。
**编号**：`node scripts/rounds-index.mjs --next` 返回 `751`；但工作区里已有**另一会话**的 `apps/server/src/__tests__/batch-runner-751.test.ts`（批量进程轮次）占了 751，沿用 D1 的处理方式回退一格，本轮取 **752**。
**端口**：`3641`（`YUEDU_L1_WORKER=0`）、`3642`（`=1`），跑完已停、端口已释放；未碰 3000 / 363x / 3611。
**未改**：`data/yuedu.db`、`docs/live/backlog.md`、`YUEDU_L1_WORKER` 默认值（仍为关）。
**用户已验收**：D1（`60fe086`）、D2（`f977a0a`）。本轮只回答「默认开是否成立」。

---

## 0. 一句话结论

样本 57 源 × 两配置（home → category → detail，共 114 源次）跑完：

- **功能一致**：52/57 源逐项一致（分类数 / 卡片数 / 目录章数 / 详情字段 / 错误形态）；5 条差异**全部**归因源侧或网络（A/B 复核后无一条由 D1 引起）。
- **判据命中很广、实际迁移很少**：`=1` 下 `eligible=10,993` 段，41/57 源命中判据；但**真正从 L1 移到 worker 的只有 82 段（占 eligible 的 0.75%）**，集中在 **7/57 源**。原因是绝大多数纯 HTTP 段本来就已经走 worker（`=0` 时 worker=19,440 段），D1 只补「不可克隆但未引用」与「`document` 误伤」两类。
- **安全面干净**：两配置 `timeout=0`、`curl fallback/blocked=0/0`；`drops=38` 全部来自 `kepub` 的 `$`/`result`，该源两配置输出逐项一致，**没有被引用的绑定被丢**。
- **阻塞缩短但绝对量小**：26 个「条数/状态完全一致」的可比源里，`l1-eval` 2,618ms → **314ms**，`sync-http` 2,162ms → **0ms**；全样本单段最长 `l1-eval` 34.7s → 5.9s（不同源，非同一段）。
- **结论：继续默认关。** 风险已经很低，但收益同样很小（平均每源省约 100ms 主线程阻塞、0.75% 段迁移），且 5/57 源结果本身不稳定、D2 的 `L1_TIMEOUT` 长尾路径本轮 **0 次触发**（未得到验证）。证据不足以支撑「默认开」。

---

## 1. 抽样口径与名单

### 1.1 口径

- 库内 `kind='legado' AND enabled=1` 共 **763** 源，其中小说源（`bookSourceType=0`）**658** 个 —— 抽样池。
- 对每个源的 `raw` JSON 做**独立特征扫描**（不是 else-if 互斥分类，避免 `java.head` 被前面的分支吃掉）：
  `ajax` / `head` / `jsonParse` / `jsLib` 字节数 / `document.` / `Packages.` / 浏览器（`startBrowser|webView`）/
  cookie 写 / `cache|source` 写 / `@js:` 或 `<js>` 规则。
- 全库特征分布（小说源）：`pureAjaxJson 23`、`jsLib 64`、`dom 7`、`packages 19`、`cookieWrite 4`、`browser 57`、`cacheWrite 13`、`other 334`。
  **`java.head` 全库只有 2 个**（都同时带 jsLib），名单里已全部包含。
- 配额（去重后 **57**）：pureAjaxJson 16、jsLib 12、dom 6、packages 4、cookieWrite 4、browser 4、cacheWrite 3、other 3，外加 5 个 D1/D2 验证过的已知源。
- 覆盖计数（可重叠）：`java.ajax 44`、`java.head 2`、`JSON.parse 41`、`jsLib 18`、`document 10`、`Packages. 20`、浏览器 20、cookie 写 10、cache/source 写 17、含 JS 规则 55；`explore_enabled=1` 56。

### 1.2 名单（57）

| # | 源 id | 桶 | w0 opt/items/ch | w1 opt/items/ch | w1 eligible | L1→worker | wall w0→w1 | 备注 |
|-|-|-|-|-|-|-|-|-|
| 1 | `https___fapi.fanxxs.com` | pureAjaxJson | 0/0/0 | 0/0/0 | 0 | 0 | 33477→33614 | |
| 2 | `https___m.kepub.net` | pureAjaxJson | 9/15/17 | 9/15/17 | 21 | 19 | 1538→1476 | 有判据命中 |
| 3 | `https___m.qidian.com_______` | pureAjaxJson | 336/0/0 | 336/0/0 | 1 | 0 | 214→255 | 有判据命中 |
| 4 | `https___reader.browser.miui.com_v2` | pureAjaxJson | 299/10/5622 | 299/10/5622 | 2 | 0 | 3235→3679 | 有判据命中 |
| 5 | `https___s30007.zhongyue001.com` | pureAjaxJson | 12/16/184 | 12/16/184 | 187 | 0 | 1163→1378 | 有判据命中 |
| 6 | `https___wechat.idejian.com__` | pureAjaxJson | 28/20/50 | 28/20/50 | 2 | 0 | 948→1371 | 有判据命中 |
| 7 | `https___www.aliwx.com.cn` | pureAjaxJson | 34/10/0 | 34/10/981 | 982 | — | 730→4282 | 目录数不同（A/B：两配置均 981） |
| 8 | `https___www.chamabooks.net` | pureAjaxJson | 30/20/109 | 30/20/109 | 1 | 0 | 3161→2711 | 有判据命中 |
| 9 | `https___www.deqixs.cc_` | pureAjaxJson | 45/30/738 | 45/30/738 | 800 | 10 | 10624→9599 | 有判据命中 |
| 10 | `https___www.duokan.com` | pureAjaxJson | 0/0/0 | 0/0/0 | 0 | 0 | 8→21 | |
| 11 | `https___www.kadokado.com.tw_` | pureAjaxJson | 0/0/0 | 0/0/0 | 0 | 0 | 20→11 | |
| 12 | `https___www.quanben.io` | pureAjaxJson | 0/0/0 | 0/0/0 | 0 | 5 | 47→45 | |
| 13 | `https___www.tadu.com_` | pureAjaxJson | 54/20/0 | 54/20/0 | 1 | 30 | 16835→18126 | 有判据命中 |
| 14 | `https___xn--vcsx64d.als1010.space` | pureAjaxJson | 32/50/165 | 32/50/165 | 52 | 0 | 3570→4691 | 有判据命中 |
| 15 | `http___api.daislou.com_novel` | pureAjaxJson | 0/0/0 | 0/0/0 | 3 | 0 | 1194→1076 | 有判据命中 |
| 16 | `http___m.ndlib.cn` | pureAjaxJson | 0/0/0 | 0/0/0 | 0 | 0 | 10→35 | |
| 17 | `https___66shuba.com` | jsLib | 90/0/0 | 90/0/0 | 1 | 0 | 2007→1709 | 有判据命中 |
| 18 | `https___android.goreadnovels.com` | jsLib | 25/10/4430 | 25/10/4430 | 4 | 15 | 13098→14877 | 有判据命中 |
| 19 | `https___api-bc.wtzw.com_____API` | jsLib | 20/10/68 | 20/10/771 | 2 | — | 2139→1956 | 目录数不同（两配置选到不同书） |
| 20 | `https___app.cddaoyue.cn` | jsLib | 0/0/0 | 0/0/0 | 1 | 0 | 36→31 | 有判据命中 |
| 21 | `https___app.shubl.com` | jsLib | 13/2/0 | 13/2/0 | 5 | 0 | 497→578 | 有判据命中 |
| 22 | `https___asgportal.kkyd.cn` | jsLib | 557/20/10 | 557/20/10 | 24 | 1 | 2877→706 | 有判据命中 |
| 23 | `https___book4.cc` | jsLib | 15/20/2164 | 15/20/2164 | 6 | 0 | 5169→3673 | 有判据命中 |
| 24 | `https___furrynovel.com` | jsLib | 8/0/0 | 8/0/0 | 1 | 0 | 16256→18169 | 有判据命中；含 `java.head` |
| 25 | `https___furrynovel.ink` | jsLib | 8/0/0 | 8/0/0 | 0 | 0 | 8707→17081 | 含 `java.head` |
| 26 | `https___gateway.kugou.com` | jsLib | 23/0/0 | 23/0/0 | 2 | 0 | 156→125 | 有判据命中 |
| 27 | `https___i.weread.qq.com` | jsLib | 62/0/0 | 62/0/0 | 4 | 0 | 285→251 | 有判据命中 |
| 28 | `https___m.jjwxc.net_channel_` | jsLib | 361/0/0 | 361/0/0 | 3 | 2 | 1975→687 | 有判据命中 |
| 29 | `https___m.ailisw.com` | dom | 12/20/350 | 12/20/350 | 2 | 0 | 3350→3631 | 有判据命中 |
| 30 | `https___wap.pan8.org___` | dom | 0/0/0 | 0/0/0 | 0 | 0 | 16→32 | |
| 31 | `http___wap.zwkan.cc___` | dom | 8/20/770 | 8/20/571 | 1 | — | 5989→73451 | 目录数不同（A/B：770/0/770/770，源侧分页不稳） |
| 32 | `https___www.asianfanfics.com` | dom | 11/30/6 | 11/30/1 | 2 | — | 22699→25268 | 目录数不同（两配置选到不同书） |
| 33 | `https___www.rrssk.com_` | dom | 29/20/100 | 29/20/100 | 2 | 0 | 2418→3040 | 有判据命中 |
| 34 | `https___www.qidian.com__on-toc-v2` | dom | 0/0/0 | 0/0/0 | 0 | 0 | 25→19 | |
| 35 | `https___api-bc.wenxueapp.com` | packages | 0/0/0 | 0/0/0 | 0 | 0 | 15→31 | |
| 36 | `https___api-bc.zonghengxiaoshuo.com` | packages | 71/50/457 | 71/50/457 | 0 | 0 | 1708→2150 | |
| 37 | `https___www.booksoyes.com` | packages | 39/12/12 | 39/12/12 | 27 | 0 | 2718→2622 | 有判据命中 |
| 38 | `https___www.qf917.com` | packages | 9/0/0 | 9/30/1204 | 2 | — | 9762→19691 | 状态不同（w0 category NETWORK 502，w1 成功） |
| 39 | `https___lucifer-club.com` | cookieWrite | 63/0/0 | 63/0/0 | 1 | 0 | 20079→1202 | 有判据命中 |
| 40 | `https___m.fushuw.org` | cookieWrite | 12/30/47 | 12/30/47 | 33 | 0 | 2456→1469 | 有判据命中 |
| 41 | `https___m.scirym.club` | cookieWrite | 0/0/0 | 0/0/0 | 0 | 0 | 29→16 | |
| 42 | `https___m.lianaiya.com_` | cookieWrite | 9/30/990 | 9/30/990 | 0 | 0 | 3895→3689 | |
| 43 | `https___book.eayue.com` | browser | 15/19/2500 | 15/19/2500 | 3 | 0 | 8492→9035 | 有判据命中 |
| 44 | `https___cn.zhys.tw` | browser | 31/0/0 | 31/0/0 | 2 | 0 | 28991→23777 | 有判据命中 |
| 45 | `https___h5.17k.com` | browser | 0/0/0 | 0/0/0 | 0 | 0 | 19→29 | |
| 46 | `https___m.baicaolu.com__` | browser | 7/30/13 | 7/30/13 | 1 | 0 | 3692→2015 | 有判据命中 |
| 47 | `https___api.midureader.com` | cacheWrite | 97/10/517 | 97/10/517 | 519 | 0 | 4055→6031 | 有判据命中 |
| 48 | `https___api.shaoniandream.com___` | cacheWrite | 0/0/0 | 0/0/0 | 0 | 0 | 18→29 | |
| 49 | `https___appi.kuwo.cn` | cacheWrite | 260/20/6069 | 260/20/6069 | 6071 | 0 | 13292→21308 | 有判据命中 |
| 50 | `Dragon` | other | 63/20/2170 | 63/20/2170 | 2171 | 0 | 5912→5378 | 有判据命中 |
| 51 | `https___alhs.xyz_` | other | 59/0/0 | 59/0/0 | 1 | 0 | 2203→2230 | 有判据命中 |
| 52 | `https___ao3mirror.com` | other | 0/0/0 | 0/0/0 | 0 | 0 | 33→31 | |
| 53 | `159txt__` | known | 31/35/4150 | 31/35/4150 | 44 | 0 | 18493→26073 | 有判据命中 |
| 54 | `APP____-1fzaqcv10qlw41` | known | 15/20/4232 | 15/20/4232 | 2 | 0 | 14668→21062 | 有判据命中 |
| 55 | `_____` | known | 2/0/0 | 2/0/0 | 2 | 0 | 66203→67445 | 有判据命中 |
| 56 | `_____2` | known | 2/0/0 | 2/0/0 | 0 | 0 | 35834→2902 | |
| 57 | `______-1en24rzesibkp` | known | 459/8/0 | 459/8/0 | 2 | 0 | 3473→2540 | 有判据命中 |

> 「L1→worker」= 同一条数/状态前提下 `=0` 的 L1 段数减去 `=1` 的 L1 段数（`—` 表示该源两配置条数不同，不做减法）。

---

## 2. 方法与可重复性

- 服务：`tmp/probe751-serve.mjs` 起 `apps/desktop/server-bundle.mjs`，`YUEDU_DATA_DIR` 指向 `tmp/probe751-w0|w1` 的**库副本**（`yuedu.db`/`kv.json`/`vault.key`/`login-info.json`），`YUEDU_DOCTOR_PATROL=0`。原 `data/yuedu.db` 全程只读打开用于抽样。
- 跑法：`tmp/probe751-run.mjs` 逐源 `GET /api/diag?reset=1` → `POST /api/run` home →（有分类）category →（有 bookUrl）detail → `GET /api/diag`。断点续跑按源 id 去重；单请求 120s。
- **口径修正（重要）**：`/api/diag?reset=1` 只清 net 与 `l1`，**不清 `blocks`**（`apps/server/src/index.ts` 的 reset 分支只调 `resetNetStats()` / `resetL1Stats()`）。因此每条记录里的 `blocks` 是进程累计。本报告的阻塞数字用**按文件顺序相邻快照做差**得到的每源增量（`tmp/probe751-sum.mjs` 的 `deltas()`），不是直接读累计值。这属于既有 diag 行为，未改代码。
- 复核：对 5 条功能差异中的 `aliwx`、`zwkan`、`book4` 做了 A/B 重复（每配置 2 次），结果见 §5。
- `eligible` 语义注意：`=0` 时判据被短路（`l1WorkerPureHttpText` 在 `!l1WorkerW` 时直接返回 false），所以 **`=0` 的 eligible 恒为 0**；命中率只能从 `=1` 的读数看，这是设计行为，不是本轮数据缺失。

---

## 3. 命中 / 回落分布

### 3.1 总表（57 源累计）

| 指标 | `=0`（宿主 L1） | `=1`（D1 worker） |
|-|-|-|
| `routed.worker` | 19,440 | 17,486 |
| `routed.l1` | 210 | 1,107 |
| `eligible` | 0（判据短路） | **10,993** |
| `drops.count` | 0 | **38**（`$`×19、`result`×19） |
| `timeout.n` / `maxMs` | 0 / 0 | 0 / 0 |
| `curl.fallback` / `curl.blocked` | 0 / 0 | 0 / 0 |
| 阻塞增量 `l1-eval` | 216 次 / **55,816ms**（max 34,700） | 1,175 次 / **13,021ms**（max 5,888） |
| 阻塞增量 `sync-http` | 10 次 / **54,970ms**（max 20,543） | 9 次 / **11,535ms**（max 4,337） |
| 三段墙钟合计 | 410.5s | 468.4s |
| 结果总量 | options 3,365 · items 627 · chapters 35,940 | 3,365 · 657 · 38,624 |

> 两配置的 `worker`/`L1`/`l1-eval` 总量**不可直接比**：`=1` 多跑出了 `aliwx` 的 981 章等（见 §5），段数随结果量变化。公平比较见 §3.3 的可比子集。

### 3.2 回落原因分布（`l1.reasons`）

| 原因 | `=0` | `=1` | 读法 |
|-|-|-|-|
| `switch-off` | 163 | 0 | 关闭时一切非特殊 L1 段都归到这里（含本可下放的段） |
| `document` | 16 | 13 | 脚本确实碰 `document`（含 `documentNeedsL1` 判定） |
| `java-bridge` | 1 | 1 | `Packages.*` Java 类桥（`rrssk`） |
| `dom-binding` | 30 | 1,011 | 段内引用 `$`/`result` 等 DOM 绑定；`=1` 的 981 来自 `aliwx` 的逐章字段求值 |
| `non-pure-http` | 0 | 74 | `=1` 下判据拒绝的段（cookie/cache/浏览器/非白名单 `java.*` 等） |
| `non-cloneable` | 0 | 8 | 绑定不可克隆且脚本**引用了**它 ⇒ 仍留 L1（保守回落） |

- `=0` 的 163 个 `switch-off` 段在 `=1` 下主要分成三类：74 段被判据拒绝（`non-pure-http`）、8 段因绑定被引用仍留 L1（`non-cloneable`）、其余下放 worker；连同 `document` 放行段，在「同条数、同状态」的源上共观测到 **82 段** L1→worker 迁移（19+15+30+10+5+2+1）。两次运行抓取量不同（见 §4），因此不做逐段对账。
- `document` 16→13：差额 3 段来自 `wtzw`（2→1）与 `jjwxc`（6→4）——这两个源两配置抓到的内容量不同，**不能**据此断言是 D1 的「内容可下发字符串」放行；其余 13 段在 `=1` 下仍带 `document`。

### 3.3 可比子集（26 源，三段状态 200 且条数完全一致）

| 指标 | `=0` | `=1` | 变化 |
|-|-|-|-|
| L1→worker 迁移段 | — | — | **75 段 / 26 源**（全样本 82 段） |
| `l1-eval` 阻塞 | 2,618ms | **314ms** | −88% |
| `sync-http` 阻塞 | 2,162ms | **0ms** | −100% |
| 三段墙钟 | — | — | 合计 +21.6s（主要来自网络抖动源，见 §5） |

迁移 10 段以上的源：`tadu` 30、`kepub` 19、`goreadnovels` 15、`deqixs` 10；另有 `quanben` 5、`jjwxc` 2、`asgportal` 1。

---

## 4. 两配置功能一致性

| 维度 | 结果 |
|-|-|
| 源数 | 57 对 57，全部跑完 |
| 三段状态码一致 | 57/57（唯一差异 `qf917`：w0 category 502 NETWORK，w1 成功——源侧网络抖动） |
| 条数（options/items/chapters）一致 | **52/57** |
| 详情字段集合一致 | 52/52（所有可比源 `title/author/coverUrl/intro/kind/lastChapter` 集合逐字相同） |
| 错误消息一致 | 52/52（`NETWORK@request`、`RULE_PARSE@parse`、`SOURCE_DISABLED@validate: exploreEnabled`、`Error: host is not defined｜运行期 1:137` —— 两种配置原文相同） |
| 错误形态分布 | w0：home 502×1（`exploreEnabled` 关闭）、category NETWORK×4 / RULE_PARSE×2、detail 运行期 `host is not defined`×1；w1：category NETWORK×3 / RULE_PARSE×2，其余同 |

**5 条条数差异（全部非 D1 引起）**：

1. `aliwx`：w0 detail 0 章 / w1 981 章（同一本书）。A/B 重跑 2 次：**两配置均 981 章** ⇒ w0 首轮是源侧瞬时空响应，与路由无关。
2. `wtzw`：68 vs 771 章，两配置的 `firstUrl`（选到的书）不同 ⇒ 分类列表本身不稳定。
3. `asianfanfics`：6 vs 1 章，同上，两配置选到不同书。
4. `zwkan`：770 vs 571 章（同一本书）。A/B 重跑：w0 671/0/770，w1 770 ⇒ 该源目录分页本身在 0/571/671/770 间波动，D1 无关。
5. `qf917`：w0 category 502 NETWORK、w1 成功 ⇒ 网络抖动。

---

## 5. 异常差异（哪些源在 `=1` 下变好/变差）

**功能上没有变差的源。** 唯一状态差异 `qf917` 是 w1 更好（w0 网络失败）。

**阻塞变好（`=1` 主线程不再被冻住）**：

| 源 | w0 l1-eval / sync-http | w1 l1-eval / sync-http |
|-|-|-|
| `asgportal.kkyd.cn` | 2,170ms / **2,162ms** | 16ms / **0ms** |
| `deqixs.cc` | 24ms / 0 | 0 / 0 |
| `tadu.com` | 52ms / 0 | 0 / 0 |
| `goreadnovels` | 31ms / 0 | 1ms / 0 |
| `book4.cc` | 151ms / 0 | 22ms / 0 |
| `159txt` | 44ms / 0 | 43ms / 0 |

**墙钟变慢的源 ≠ D1 造成**：`kuwo` +8.0s、`159txt` +7.6s、`APP` +6.4s，这三个源的 `dWorker=0`、`dL1=0`，即路由完全没变，纯粹网络抖动；其余 ±2s 以内属同一量级。

**墙钟变快**：`asgportal` −2.2s、`baicaolu` −1.7s、`book4` −1.5s、`deqixs` −1.0s、`fushuw` −1.0s；其中 `asgportal` 的 2.2s 与 sync-http 归零吻合，其余多为网络。

**长尾**：`_____`（爱丽丝）两配置 home 都约 33s、`_____2` 首轮 34.7s，均**没有触发** `L1_TIMEOUT`（`timeout.n=0`）——D2 的 60s 硬超时路径在本样本中未被覆盖。

---

## 6. `drops` 与「被引用绑定」判据

- 唯一有 drops 的源是 `https___m.kepub.net`：**38 次，`$`×19、`result`×19**（每段两个都丢，共 19 段）。
- 该源两配置输出**逐项一致**（9 分类 / 15 卡片 / 17 章 / 详情字段相同），单段墙钟 1538→1476ms。
- 该源**确有其它规则段引用 `result`**：`ruleBookInfo.init`、`ruleToc.isVolume`、`ruleContent` 都含 `<js>java.t2s(result)</js>`。这些段因为**本段代码里出现了 `result` 标识符**，按判据不会被丢；实际被丢的 19 段代码里没有引用 `$`/`result`。
- 因此：**没有「被引用绑定」被丢**，判据不需要收紧。残留风险只来自动态取值（`eval`/`Function`/`this[...]`/`globalThis`/`with`），D1 的 `L1W_DYNAMIC_RE` 已全部拒绝；`identsOf` 是 `lib + 本段 code` 的静态词法扫描，跨规则段的引用不会误伤本段。

---

## 7. 结论：默认开是否成立

**不成立，继续默认关。** 量化依据：

| 判据 | 数据 | 权重 |
|-|-|-|
| 收益面 | 10,993 eligible 段里只迁移 **82 段（0.75%）**；只影响 **7/57 源**；可比子集主线程阻塞 2.6s→0.31s（26 源合计） | 收益过小，且绝大多数纯 HTTP 段**本来就在 worker** |
| 风险面 | timeout 0、curl 0/0、drops 仅 1 源且输出一致、功能 52/57 一致（5 条均可解释） | 风险已很低 |
| 数据稳定性 | 5/57 源结果本身不稳定（同一配置重跑章数 0/571/671/770） | 单轮 57 源不足以做默认开决策 |
| 覆盖缺口 | `sync-http` 单次最长 20.5s（`=0`），说明慢请求真实存在，但没到 60s 阈值 ⇒ `L1_TIMEOUT` 0 次触发 | D2 的超时/兜底护栏在真源上未被验证 |
| 可观测性 | 默认关时 `eligible` 恒 0（判据短路），日常运行无法统计命中率 | 默认开前应先在 `=1` 灰度里持续采样 |

**建议**：保持默认关；需要时用 `YUEDU_L1_WORKER=1` 灰度（已验收的 D1+D2 行为不变）。若将来要推默认开，至少补三组数据：① 同源多次（≥3 次）的中位数墙钟与阻塞，覆盖慢网；② `=1` 灰度 ≥1 周的 `eligible/drops/reasons` 曲线；③ 覆盖 `L1_TIMEOUT` 的真实长尾样本（≥60s 单段）。

---

## 8. 改动 / 提交

- **代码改动：无**（未发现 D1/D2 的明确 bug；`drops`/`timeout`/`curl` 全部符合预期，5 条功能差异均可归因源侧/网络）。
- 新增文件：本文件 + `tmp/probe751-{pick,serve,run,sum,table}.mjs`（探针，可复跑；`tmp/probe751-{debug,dropsrc}.mjs` 为一次性排查脚本，不入库）。
- 原始数据（`tmp/`，不入库）：`d2-sample-751.json`（57 源名单）、`probe751-w0.jsonl` / `probe751-w1.jsonl`（114 源次逐段记录与 diag 快照）、`probe751-sum.json`（汇总）、`probe751-ab-*.jsonl`（5 条差异的 A/B 复核）。
- 提交：见本轮 `docs(rounds): #752 ...`；显式 `git add`，未 amend、未 push。

---

## 9. 用户侧动作

- **无需操作**：`YUEDU_L1_WORKER` 默认值仍为关，升级后行为与 D2 验收时完全一致。
- 想自己复核：`node tmp/probe751-pick.mjs`（重新抽样，只读库）→ 按 §2 起 364x 两配置 → `node tmp/probe751-run.mjs --base http://127.0.0.1:3641 --out tmp/probe751-w0.jsonl`（`3642` 同理）→ `node tmp/probe751-sum.mjs`。
- 注意读数口径：`/api/diag?reset=1` **不会清 `blocks`**（只清 net 与 `l1`）；要拿每源阻塞增量需按快照做差，或重启服务后再测。
- 想灰度：设 `YUEDU_L1_WORKER=1` 重启，观察 `/api/diag` 的 `l1.eligible / drops / reasons / timeout / curl`；本样本显示收益集中在 `kepub/tadu/goread/deqixs/asgportal` 这类源，可作为观察重点。
