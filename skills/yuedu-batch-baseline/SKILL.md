---
name: yuedu-batch-baseline
description: 跑「yuedu_PC」全量书源基线的固定套路与纪律。当需要「跑基线」「实测一批源」「回归护栏」「统计故障源」「重跑故障清单」「源可用性巡检」时使用。核心：分段跑（每段全新实例 + 就绪门）· 心跳 30s · 停滞看门狗 300s · 双链（搜索链 + 发现链两步 home→category）· 关键词只用「我的」· 网络护栏 · **绝不用用户的 3000** · 独立复核（可删类 curl 复核 / 无结果类存活复核）。关键词：基线、baseline、批量实测、故障源、faulty-sources、回归护栏、--diff、源巡检、双链、发现链、停滞、超时、服务假死、CLOSE_WAIT、就绪竞态。
agent_created: true
---

# 全量源基线运行套路（`F:\yuedu_PC`）

**目标**：用一个可复核的数字回答「现在有多少源能用、哪些源坏了」，并保证**清单可信到能拿去做删除决策**。

## 0. 三条铁律

1. **绝不把批量打在用户的 `3000` 上**。用户自己的实例（`start-server.bat`，PID 在 3000 监听）是他正在用的；
   批量跑会把服务端打成事件循环长阻塞（见 §4）⇒ 他那边直接不可用。
   ⇒ 一律**换端口 + 独立 `YUEDU_DATA_DIR`** 起临时实例；关实例只关**自己记下 PID** 的那个，
   **禁 `taskkill /F /IM node.exe`**（会连用户的服务一起带走）。
2. **跑批量期间不并发干重活**（全仓测试 / 构建 / 另一个基线）。CPU 抢占会制造成簇假 TIMEOUT ⇒ 整轮样本作废。
   只能做纯文档/读代码。
3. **结论必须能被独立复核**。清单里每一条「可删」都要能用一条与引擎无关的命令复现（§6）。

## 1. 一条命令跑全量（推荐）

```bash
bash scripts/baseline-segmented.sh                     # 日常档（默认）：全量、auto 链、每段 100 源
PROFILE=night bash scripts/baseline-segmented.sh        # 闲时档：带宽 60% · 并发更高 · 更快
SEG_START=3 MAX_SEG=1 bash scripts/baseline-segmented.sh  # **只跑第 3 段**（跨调用续跑）
ONLY_FILE=tmp/ids.txt bash scripts/baseline-segmented.sh   # 只复跑清单里的源
```

★ **两档护栏**（2026-10-24 用户定，脚本里 `PROFILE`）：

| 档位 | 带宽占比 | 客户端并发 | 服务端并发上限 | 单主机 | 目标耗时 |
|---|---|---|---|---|---|
| `day` 日常档 | 40%（100Mbps ≈ 5.0MB/s） | 4（可调 4~8） | 8 | 2 | ~45 分钟 |
| `night` 闲时档 | 60%（≈ 7.5MB/s） | 12（可调 8~16） | 16 | 3 | ~30 分钟 |

★ **跨调用续跑**：本机后台进程会随工具调用结束被回收，一次 Bash 调用最长 10 分钟 ⇒
45 分钟的全量跑不完。用 `SEG_START=n MAX_SEG=1` 一段一段接着跑（offset 由段号算出、
端口由段号决定 ⇒ 可复现、不串台）。

脚本已内置本文件所有纪律（分段 / 就绪门 / 心跳 / 停滞续跑 / 护栏 env / 副本种数据）。
产物：`data/baseline/<前缀>N.json`（每段一份）+ `tmp/baseline-<tag>.log` + `tmp/srv-<tag>.log`。

**前置检查**：`apps/desktop/server-bundle.mjs` 必须是最新的（改过 core/engine/server ⇒
先 `sh apps/desktop/build-server.sh`）；`data/kv.json`（源变量）与 `data/imported-sources.json`
（导入源覆盖层）存在 —— 脚本会把它们**复制**进临时目录。

## 2. 两个链，都要跑（`--chain auto`）

★ **2026-10-24 起默认 `auto` —— 按源自身的入口能力选链**（用户拍板），不再「不管有没有入口都打一遍」：

| 源有 searchUrl | 源有 exploreUrl | 实际跑 |
|---|---|---|
| ✅ | ✅ | **双链** |
| ✅ | ❌ | 只搜索链 |
| ❌ | ✅ | 只发现链 |
| ❌ | ❌ | 不跑，记 `chain:'-'`（**非故障**，汇总单列） |

能力判据**直接用 `/api/sources` 下发的 `hasSearch` / `hasExplore`**（服务端 `source-caps.ts`
的唯一实现，已覆盖 legado 的 `ruleSearch.searchUrl` 嵌套写法与 rss 订阅源）——
基线里**不要**自己再读一遍源文件判（同一判据写两处必然漂移）。

| 链 | 步骤 | 何时用 |
|---|---|---|
| **搜索链** | `search → detail → toc → content` | 有 `searchUrl` 的源 |
| **发现链** | `发现 → detail → toc → content` | 有 `exploreUrl` 的源（`searchUrl` 为空的源**只能**这么测） |

> ⚠️ **影视/CMS 源（`kind=maccms`）没有 `content`，只有 `play`**（前端 `stores/player.ts`
> 同样走 `play`）。基线按 kind 走 `play` 并带 `extra.playRaw`；一刀切发 `content` 会把
> 能正常播放的源判成 `UNSUPPORTED_ACTION`（2026-10-24：33 个源就这么被误判的）。

**★ 发现链必须两步**（2026-10-02 实测，只做一步会把好源判死）：
1. `action: 'home'` —— 多数源返回的是**分类清单**（`filters[].options[]`），**`items` 是空的**；
2. `action: 'category'`，`filters: { explore: <选中分类的 value> }` —— 这才是真正的第一页列表。

   ★★ **首分类下可能没有内容卡片**（2026-10-24 用户实测点名）⇒ 不要「只取第一个分类就下结论」：
   依次尝试**最多 `--max-cats` 个（默认 6）**，直到拿到**有效内容卡片**（`items>0 且至少一张带 payload`，
   没 payload 的卡片进不了 detail）；出现**真错误**就停止换分类（换也救不回来）。

判据：只打 `home` 就断言 `items>0` ⇒ 观察到的发现链通过率是 **0/2**；补上 `category` 后 **4/4**。
（前端 `apps/web/src/stores/discover.ts` 就是这么做的，别自己发明。）

## 3. 关键词：**只用「我的」**

- 回退顺序：**源自带的 `checkKeyWord`（须按上游语义过滤）→ `我的`**。
- **上游过滤规则**（`BookSource.getCheckKeyword`，`BookSource.kt:216-224`）：含
  `http` / `::` / `++` / `--` 的值**不是搜索词**（是源作者给「校验」用的写法，如
  `++https://51acgs.com/comic/11778`），必须丢弃后回退默认词 `我的`（`CheckSource.kt:17`）。
  **原样拿去搜 ⇒ 必然 0 条 ⇒ 把好源判成故障**。
- **不要额外加 `剑`/`剑来` 之类** —— 关键词不统一就无法横向比较（用户 2026-10-02 明确要求）。
- 但要**逐个回退**（`我的` 0 条 ≠ 源坏了：很可能该站确实没这本书）；遇到**真错误**（网络/规则类）就不再换词。

## 4. 停滞：看门狗 + 真因判读（`#194`）

**服务端「假死 / 拒绝新连接」的真因 = 事件循环被同步长阻塞**，不是连接耗尽、不是内存泄漏：

| 现象 | 判据 |
|---|---|
| `curl /api/engines` 恒 `HTTP 000`，但基线自身请求仍在推进 | 阻塞窗口内**连探活都进不来**；阻塞一结束就恢复（**不是永久挂**） |
| 排除连接/端口耗尽 | `netstat \| grep -c CLOSE_WAIT` 稳定（如 21~25，不涨） |
| 排除内存泄漏 | `/api/diag` 的 `mem.heapUsedMB` 呈**锯齿**（如 96↔587MB，上限 ~2096MB） |
| **定位到具体阻塞** | `/api/diag` 的 `blocks` / `blocksText`（**进程内计数器**，就是为躲开「stdout 重定向+grep」的坑而设计的） |
| 排除本机网络/用户环境 | 本机 `curl` 直连外网 200；**用户未跑批量的实例同时 200** |

实测两块（2026-10-02）：`render-spawnSync` **max 25.1s**（`syncRenderHtml` 用 `spawnSync` 起 Chromium，
`packages/core/src/net/render.ts:157`）；`l1-eval` **max 27.1s**（L1 同步 JS，含同步 HTTP 的 `Atomics.wait`）。

**看门狗（`scripts/baseline.mjs` 内置）**：
- `--heartbeat-sec 30`：**无条件**每隔 30s 打一行 `[hb] done/total · 空闲 Ns · 已用 Ns · 队列剩 N`
  ⇒ 日志永不静默，随时能看出「还活着 / 卡了多久 / 卡在谁身上」。
- `--stall-abort-sec 300`：空闲超阈值 ⇒ **先抓 `/api/diag` 现场**（blocks/net/mem）、
  已完成结果落盘 `data/baseline/<tag>.partial.json`、打印 `PARTIAL_DONE=n`、**退出码 3**；
  外层分段脚本据此**换新实例从 n 续跑**。⇒ 永远不出现「长时间无进展、无变化、无处理」。

## 5. 结果分析

```bash
FB=$(for f in data/baseline/fb*.json; do echo -n " --file $f"; done)
node scripts/faulty-sources.mjs $FB --out tmp/faulty-sources-2         # 全部
node scripts/faulty-sources.mjs $FB --only-net --out tmp/faulty-sources-2   # 只可删类
```

口径（都在脚本注释里，改之前先读）：
- **只取最早失败段**（后面段是 `null`；按「任意段失败」会把一次 DNS 失败记成 4 段 ⇒ 虚高）。
- **「搜索 0 条」≠「站点失效」**。必须分成「无结果（需人工确认）」这类 ⚠️，不能写成「可删」。
- **⛔ 非故障**要单列：`UNSUPPORTED_ACTION`（影视源不吃 `content` 动作，是引擎能力边界）、
  `SOURCE_DISABLED`（用户自己关的）、无 `searchUrl`/`exploreUrl` 的源。
  实测：57 条「其它」里 37+7 条属这类，照删就是删好源。
- **只有 DNS 失效 / 连接被拒 / 连接被重置 / 证书失败 / HTTP 404·410** 才是「✅ 可删」的硬证据。

## 6. 独立复核（**这一步不能省**）

| 类别 | 复核方法 | 2026-10-02 实测 |
|---|---|---|
| 「✅ 可删」 | 抽域名用 **curl 直连**（`--noproxy '*'`），绕过引擎 | 12/12 DNS 失效域名 curl 同样失败（`time_namelookup=0`）⇒ 真死 |
| 「⚠️ 无结果」 | 抽站点 curl **首页**，看站点是否还活着 | 10/10 存活（200/301/403）⇒ 是规则/关键词/反爬问题，**不能删** |

> 这条是「清单可不可信」的分水岭：第 2 行正是上一版清单被判错的地方。

## 7. 常见坑（都踩过）

1. **就绪竞态**：日志出现 `server listening` **不等于** `/api/sources` 已可服务。
   固定 `sleep 6` 会让基线拿到 **0 个源**并秒写空结果（看着像跑完了）。
   ⇒ 必须**轮询 `/api/sources` 直到 >0** 再开跑。
2. **`--offset/--limit` 切片依赖 `/api/sources` 的顺序**；实例加载的源集合不同（`YUEDU_DATA_DIR`、
   `YUEDU_SOURCE_DB`、overlay）⇒ 同一 `--offset` 在不同实例上是**不同的源**。分段必须用**同一套实例配置**。
3. **源的 id 会变**：`data/imported-sources.json` 被替换后，旧清单里的 id 会成**孤儿**
   （实测旧 overlay id 是数字 `1751`，新的是 url 规范化形态，名字交集仅 13/148）。
   ⇒ 复跑旧清单前先核对 id 还在不在；差距大就直接跑全量。
4. **`data/*.json` 不在 `.gitignore` 里匹配子目录** ⇒ `data/baseline/*.json` 是**要入库**的；
   跑完把有意义的段文件 `git add`（垃圾段如 smoke/abort 的别提交）。
5. **本机 Node 起不了子进程** ⇒ L1 的 `java.ajax` 恒空（判据 `[ajax:L1] ← 0 len=0`）。
   凡 L1 层异常，先证「本机能否 spawn 子进程」再谈归因。
6. **bash 里 curl 本机端口必须 `--noproxy '*'`**，否则被本机代理拦成 502。
7. **临时实例探活打的是本段端口**；段结束后实例已换端口，别对着旧端口判「服务死了」。

## 8. 验收清单（跑完照着念一遍）

- [ ] 每段 `exit=0`，且 `实跑源数` = 该段应跑数（不是 0 / 不满）
- [ ] `grep -c STALL` 有记录的要**逐条解释**（是自恢复还是 STALL-ABORT）
- [ ] 合并后源数 = 期望总数（627 = 479 语料 + 148 导入）
- [ ] 两条链的通过率都算出来（别只报搜索链）
- [ ] 清单里「✅ 可删」数量 + 独立复核抽样结果
- [ ] 用户 3000 全程未受影响（`netstat | grep :3000` 仍在）
- [ ] **收尾已清**：`pnpm clean:probes` 预览 → 确认后 `--force`（见 §9）

## 9. 收尾清理（跑完必做，别省）

每轮批量实测都会在 `tmp/` 留下 `probe-<编号>-<随机>/`，**每个约 16 MB / 560 文件**。
2026-10-21 实测：三周没人清 ⇒ `tmp/` 攒到 **3.48 GB / 97,911 文件**，占全项目体积 **54%**。

```bash
pnpm clean:probes                       # 默认 dry-run：只列「要删什么/多大」，不删
pnpm clean:probes --force               # 真删当轮全部 probe 目录 + probe-*.log
pnpm clean:probes --days 3 --force      # 只清 3 天前（多轮并行时用；参数能直接透传，不必写 `--`）
```

- 只删 **目录**（名匹配 `^probe-?\d+`，如 `probe352`/`probe-451-xxxx`）与 `probe-*.log`；
  `tmp/probe-chain.mts`、`tmp/probe-header.mts` 这类**脚本文件永不删** —— 它们名字也以 `probe-` 开头，
  靠「只处理目录」区分，所以别把这套判断改成「按前缀删文件」。
- `tmp/*` 在 `.gitignore` 里 ⇒ 这些产物**从不入库**，清了不减任何提交内容。
- **别手工 `rm -rf tmp/*`**：239 个入库脚本就躺在同一层（10-21 已因此误删一次，靠 `git restore -- tmp/` 救回）。
