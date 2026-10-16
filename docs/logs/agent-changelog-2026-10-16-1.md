# Agent 变更日志 · 2026-10-16（卷 1）

> 卷 5（10-15）已达 8136 > 8000 非空白字符 ⇒ 开本卷。承接第七十三批的复测回执：
> 「RSS 阅读最大化正文窄」+「听歌/影院/发现页叠加时服务卡 5s 甚至几十秒」+「枫叶音乐 8MB 截断反复复现」。

## 第七十四批：三项复测回执

### `#476`：服务「真卡死 5s~71s」真因 = **Windows 控制台 TTY 同步写阻塞主线程**

· **现象**（用户 10-15 回执）：边听枫叶音乐 + 影院发现页切分类 + 多源并发 home/category 时，
  `[stall] stall ms=5053~5213`、`recover` 出现 **26s / 35s / 71s**；`slow（循环仍活）` 满屏噪音。
· **取证**（`data/stall-report.log` + `/api/diag`）：
  ① stall 发生时 **inflight 常为空**（不在任何已登记动作内）；
  ② 四类埋点（`l1-eval`/`worker-spawn`/`gk-pow`/`data-persist`）**全对不上 5s**（max 仅 89~121ms）；
  ③ 冻结成片出现，且日志越密越严重（基线高负载时放大到分钟级）。
  ⇒ 唯一解释：**事件循环外的同步写**。服务经 `start-server.bat` 跑在**可见 cmd 窗口**，
  stdout/stderr 是 TTY；Node 往 Windows conhost 写字符是**同步系统调用**——日志刷屏逐行渲染即占住主线程，
  而用户在窗口里**点一下 / 拖选文字（QuickEdit 标记模式）会直接暂停输出方**（write 卡到按 ESC/回车）⇒ 71s recover。
· **修**（新增 `apps/server/src/log-sink.ts`，server 入口在看门狗前安装）：
  **把控制台写整个挪到专用 worker 线程**——主线程只 `postMessage`（异步拷贝），worker 卡住只冻它自己。
  同时**全量日志异步落 `data/server.log`**（QuickEdit 暂停期间也不丢、可事后取证）；背压 2MB ⇒ 只丢屏幕、保文件。
  边界：**非 TTY（electron/管道/重定向）自动 no-op**（libuv 对管道写本就异步，零行为变化）；`YUEDU_LOG_SINK=0` 关闭。
· **★ 事故与教训（必须留档，否则下次必踩）**：首版 worker 里用 `process.stdout.write` ⇒
  **worker_threads 的 `process.stdout` 会折返父线程**，最终又调父进程被 shim 过的 `write`
  ⇒ `postMessage → worker 写 → 父 shim → postMessage …` **异步无限回环**：一行日志 4 秒自我复制成 172KB，
  服务启动块 90s 灌爆磁盘 **853MB**（`server-1.log`，已删）。隔离判据脚本 `.tmp-472/sink-repro/sink-repro2.mjs`：
  worker 改**裸 `fs.writeSync(fd)`** = 28 字节恰好一行、回环消失（worker 继承真实控制台 fd，不经任何 Node 流包装）。
  另修轮转：单次 `switched` 布尔 ⇒ 改**递增序号**（server.log → server-1 → server-2…），否则 server-1 无限长。
· **验证**：`tsc` 零错误；新回归锁 `log-sink.test.ts`（闸门判据 + 内容落文件 + 回调异步 + 幂等 + `dispose()` 关流防测试挂起）
  1/1；`stall-watch.test.ts` 2/2；重启后 **45s 日志 0 增长**、`diag.truncated=0`、无新 `[stall]`。
· **★ 残留（独立问题，勿与本修复混判）**：**服务启动瞬间**仍有 1 次 `stall ms=5217 / recover ms=17367`
  （`diag.blocks` 只对上 `data-persist` 912ms，其余埋点对不上）——发生在**源加载期**（479 源 + 243 覆盖层恢复），
  且 `installOffloadedLogSink` 已在 `index.ts:212`、**早于**加载期（216+ / 342+）⇒ 与 TTY 无关，
  是**加载期同步 CPU 工作**的独立残留（`data-persist` 同步 stringify+写 6.8MB 是其中一段）。留账：后续按需埋点。

### `#470c`：枫叶音乐 8MB 截断**真根因**（`#470①` 只治了代理那条通道）

· 生产日志（00:12~01:03）仍见 `[net-guard] 响应体超过上限 8MB，已截断 @ m701/m8/m801.music.126.net/…`。
· **真通道**：章节地址本身是 `fy-musicbox-api.mu-jie.cc/meting/?server=netease&type=url&id=…`
  ⇒ 回 **302/268B** 跳 CDN mp3；而 **content 阶段主抓取 `fetchRuleUrl` 默认跟随重定向** ⇒
  **整首 10.85MB 音频当文本拉** ⇒ 撞**文本通道 8MB 护栏**（不是代理、不是 followPlayPage，二者此前都绕开了）。
· **修**（core `net/index.ts` `fetchOnce`）：拿到响应头后若**最终 `content-type` 为 `audio/*|video/*` 且非 mpegurl**
  ⇒ `res.body.cancel()` 返回 `{body:'', status, headers, url}`（不再读包）；新增 `warnMediaBodySkip()` 按 host 去重提示
  （**刻意不用 `new URL`**——L1 Rhode shim 自递归，改字符串切 host）。回归锁 `net-guard.test.ts` 加 1 条：
  30MB `audio/mpeg` ⇒ body 空、不 truncated；`vnd.apple.mpegurl` ⇒ 照常读文本。
· **生效确认**：新进程（pid 1804，加载 00:02 重打的 bundle）00:43~01:03 连续 5 条
  `[net-guard] 媒体响应体不按文本读取（已主动丢弃…）：audio/mpeg @ m801/m701/m702/m802/m7.music.126.net` ⇒ **已生效**。
  （用户贴的截断 URL 里的 `20261016001259` 是**网易 CDN 签名过期时间**，不是请求时刻 ⇒ 那批截断来自旧进程。）

### `#468①`：RSS 阅读最大化正文窄 —— 按用户 F12 实测定案

· 用户 F12 定位：① 非 `maxed` 时匹配 `.se-panel.maxed … max-width:918px`，正文最多 918px；
  ② 最大化后 **`.maxed` 类在该场景丢失** ⇒ 限宽规则整条失效；同时嵌套 flex 链
  `.se-html(flex) → .rd-html(flex:1) → .rd-html-frame → iframe` 的 flex 子项默认 `min-width:auto`
  （**最小内容宽度保护 ≈300px**，无 `min-width:0` 兜底）⇒ 盒子被反向压窄。
· **修**（用户拍板**方案 A**，`ReaderOverlay.vue`）：
  ① 文字正文 `.rd-content:not(.rd-html):not(.rd-comic):not(.rd-pdf)` **无条件** `max-width:918px` 居中
  （与 maximized 解耦；非最大化时内容格本就 ~870px < 918，视觉零变化）；HTML/图集/PDF 仍铺满；
  ② flex 链 `.rd-html` / `.rd-html-frame` / `.rd-html-frame` 全补 `min-width:0`；
  ③ 分页模式 `.maxed .se-paged` 窄格居中**保持不动**（列宽几何不能动）。
· **产物**：`npm run build` 重建 web dist（`index-hYNR2J_W.css`），已校验含新选择器、旧 `>*`/`.maxed` 哈希规则消失；
  :3000 已发新产物。**Web 端需 Ctrl+F5 强刷**取新 CSS；**PC 桌面端 `apps/desktop/web-dist` 仍 14:07 旧产物**（勿据此下结论）。

### 打包与运行状态

· `server-bundle.mjs` 重打 **00:02**（含 ChaCha20/org.jsoup/#470①②③/#476 前置的 PoW 让出/埋点），
  **01:37 再打**（含 log-sink writeSync 修复）；esbuild + `patch-bundle.mjs` 3/3、`node --check` 通过。
· :3000 已重启（cmd 窗口，pid 1804 → 因回环事故 kill → 01:37 新进程）；健康采样正常。
· **文档口径不变**：单卷 ≤8000（本卷即为承接）· backlog ≤5000（本轮折叠旧 ✅ 行）。

## 第七十四批补：用户复测回执的二修（同日）

### `#476` 副作用修正：控制台**中文乱码** + `#468①` 二次修正

· **乱码（我方引入的回归）**：`log-sink` 的 worker 用**裸 `fs.writeSync(fd, string)`** 写控制台，
  **绕过了 libuv 的 `WriteConsoleW`（UTF-16）通路** ⇒ 原始 UTF-8 字节被 cp936 控制台按 **GBK** 解码
  ⇒ `[yuedu] 娓叉煋灞傦細…` 全乱。**修**：`start-server.bat` 在 `@echo off` 后加 **`chcp 65001 >nul`**
  （纯 ASCII、不改 Node 的 WriteConsoleW 行为；electron/管道非 TTY 路径本就 no-op）。重启即生效。
  教训：**「不阻塞」与「编码正确」在 Windows 控制台上是一对**——卸到 worker 只能裸 fd 写，而裸 fd 写 = 码页解码。
· **`#468①` 二次修正**：上一版按「`.rd-html`（HTML/iframe）/`.rd-comic`/`.rd-pdf` 不限宽、只限文字」实现，
  但 **`.rd-content` 是所有正文分支的公共类**，`.rd-html` 等是**同元素附加类** ⇒ `:not(.rd-html)`
  恰好把「装 iframe 的容器」排除 ⇒ 用户报「最大化后 iframe 的父容器 `.rd-content` 也跟随最大化、未限 918px」。
  **修**：按用户**字面方案 A** —— `.se-body:not(.se-paged) > .rd-content` **无条件** `max-width:918px` 居中
  （去掉三个 `:not(...)` 与旧的只限文字口径；`:not(.se-paged)` 保留以维持分页列宽几何）。web dist 已重建
  （`index-SItLmt8u.css`，已校验无 `:not(.rd-html)`），:3000 已发新产物。

### `#477`（新登记）：**TTY 之外**仍存在的 5~70s 同步阻塞

· **判据**：用户 5:31 重启后（bundle **已含** `log-sink` writeSync 修复）仍见
  `stall ms=5217 / recover ms=17367 / ms=62313`；6:00 重启见 `recover ms=70562` ⇒ **TTY 不是唯一成因**。
· `stall-report.log` 该窗口 `inflight` 常为空；`diag.blocks` 只对上 `data-persist`(912ms)、
  **无** `sync-http`/`curl`/`render-spawnSync` ⇒ **又一处未埋点同步路径**（发生在 `server listening` 之后 /
  首次请求时）。下一步：给 listen 后启动段与首次请求路径补 `recordBlock` 再定位（**勿并入 `#476`**）。
· 排查已排除：`imported-sources.json`（6.5MB，listen 前读完）· `book-482`（486 文件，listen 前）·
  GC（peakHeap 281MB）· PoW（`gk-pow` 24ms）。


---

## ★ 验收修正（WorkBuddy，2026-10-16 · handoff §6「交还流程」逐条）

Trae 本批**代码已成型、文档已写到 `#477`，但整批未提交**（意外中断）。按 handoff 第 6 节验收，结果：

| 验收项 | 结论 |
|-|-|
| ① 提交 · 工作树干净（data/ 除外） | ❌ ⇒ ✅ **修正提交**：24 个已改 + 4 个新增（`log-sink` ×2、`source-headers` ×2）从未入库 ⇒ 已按 `#476` 提交；`data/` · `tmp/` · `.tmp-*/` · `.trae/` · `*.bak*` 全部排除 |
| ② backlog 状态 · 挂账 · §8 交接行 | ✅ 条目齐（`#476` 已修 · `#472` 在办 · `#473`/`#475`/`#477` 待办）；§8 **交接行缺失** ⇒ 已补 |
| ③ typecheck + 隔离复跑 · bundle 重建 | ✅ tsc / vue-tsc **全 0 错**；legado 229 · rss 125 · facade 78 · server 全量 135/137、**空闲隔离 137/137**（两例确为**负载抖动**）；core 全量被中止 ⇒ 改动相关隔离 **48/48**；**`#476` 冒烟 5/5**（3226）；bundle + dist + 桌面 `web-dist` 已重建 |
| ④ 当日 memory 交接段 | ❌ ⇒ ✅ **修正**：`memory/` **只到 10-12**（10-13~10-15 未写，内容不可事后补造）⇒ 已建 10-16 并登记「缺失」事实 |
| ⑤ changelog / project-status | ⚠️ 本文（10-16 卷 1）已由 Trae 写好 ⇒ 验收方**删掉自己补的重复卷**，改为在本文件追加本节；`project-status` 缺 10-16 行 ⇒ 已补 |

### 遗留（交接后仍需注意）

1. **`#477` 未闭环**（本批唯一在办/待查项）：TTY 之外仍有 5~70s 同步阻塞（`recover ms=17367/62313/70562`），
   `diag.blocks` 只对上 `data-persist`(912ms) ⇒ 又一处**未埋点**同步路径（listen 后 / 首次请求）。
   下一步：给 listen 后启动段与首次请求路径补 `recordBlock` 再定位，**勿并入 `#476`**。
2. **`#472` 全量基线未跑完**：首轮与 :3000 同机跑把用户 Web 端挤到「卡片全拉不到」⇒ 已停。
   续跑必须照 `notes-ops.md` Runbook：独立端口 + `YUEDU_DATA_DIR` 指向 **data/ 副本** + 并发 ≤4 + 单源 240s 看门狗
   （源覆盖层是整份快照覆盖写 `imported-sources.json`，两实例共用 data/ 会冲掉用户在 UI 上存的源修复）。
3. **`#475` 待用户给确切源 id/名称**：`-class.chapter@li` 语法我们支持（探针 count=2），但用户报的源从未落盘。
4. **`#468①` 待用户打包复测**、**`#476` 乱码修正待重启验证**（`start-server.bat` 加 `chcp 65001`）。
5. **两例负载敏感测试**（`login-window` / `stall-watch`）与批量测试并行必抖 ⇒ 判失败前必须空闲单跑。

---

## 第三十五批（`#468b` + `#477①`，2026-10-16 WorkBuddy）：RSS 正文窄条回归修复 · #477 埋点就位

### ① `#468b` `.rd-content` 塌缩窄条（用户截图回归）
- **症状**：RSS 阅读界面（影视聚合播放器正文）无论最大化与否，内容区都是 ~300px 窄条。
- **根因**：`#468①` 给 `.se-body:not(.se-paged) > .rd-content` 加了
  `margin-left/right: auto` —— HTML 正文分支的 `.se-body.se-html` 是 **column flex**，
  flex 子项上 auto 外边距**取代默认的 `align-self: stretch`**（交叉轴 auto margin 优先）
  ⇒ `.rd-content` 尺寸退化为 fit-content ⇒ 塌缩到最小内容宽。最大化/非最大化同塌。
- **修**：补 `width: 100%` —— 未最大化：面板 920px ⇒ 内容盒 886px < 918 ⇒ **充满**（=改动前）；
  最大化：被 max-width 压到 **918px 居中**（`#468①` 口径不变）。文字/漫画/PDF 分支同规则无害
  （块级本就满宽；全局 border-box）。
- 用户要求口径钉死：**未最大化=充满阅读界面；最大化=918px**。

### ② `#477①` 全请求埋点（只埋点，不定罪不修行为）
- `index.ts` 加 3 个全局钩子：`onRequest` ⇒ `trackStart('req <method> <url>')`，
  `onSend` + `onResponse` 双保险收尾（trackEnd 幂等）；`app.listen` 段包 `trackStart('boot:listen')`。
- 停摆再发生时，看门狗快照直接点名「卡死时在飞的请求」。首要嫌疑：静态服务 `fs.readFileSync`
  （server-bundle 18MB / assets，首访 + Defender），**等用户复现取证**。
- **锁**：server 全量 137（1 例 `login-window` 负载抖动，隔离 1/1）· 冒烟 6/6
  （`tmp/smoke-477-track.mjs`，3227：就绪/静态/重复请求无 slow 误报/无停摆误报）。
- bundle + web dist + 桌面 web-dist 均重建 ⇒ **需重启 3000**。

### ③ `#477①` 埋点首战告捷（基线实例 3210，跑批 2 分钟内）
```
[stall] stall ms=5117 inflight=req POST /api/run@45s, src:…category@45s, req POST /api/run@44s,
        src:…content@44s, req POST /api/run@40s, src:…content@40s
[stall] recover ms=8651 / 14102（后一例 inflight 为空 ⇒ 还有未被 track 的在飞动作）
```
- 快照按预期点名「停摆时在飞的请求」⇒ 下一步对照 `src:` 标签的慢动作定位同步点；
- `recover` 无 inflight 的那类 ⇒ 快照写入发生在停摆**前**、停摆期间新动作进不来，
  或动作起点在 worker 内部（L1 `Atomics.wait` 已知设计）⇒ 待多攒几例再定罪。

### ④ `#472` 全量基线交付（700 源：书源 600 / RSS 48 / CMS 52）
- **怎么跑**（用户口径：分段 + 提高并发 + 30 分钟内）：`.tmp-472/run-segments.mjs`
  100 源/实例换新端口（3230~3235）· 并发 20 · 独立 `YUEDU_DATA_DIR` 副本（不动 :3000 数据）
  ⇒ 700 源 **38 分钟**，进度增量落盘（`results.jsonl`）可续跑。
- **★ 三轮口径修正（不修，数字全是反的）**
  1. **CMS 终段 = `play` 不是 `content`**：maccms 引擎只有 home/category/search/detail/**play**
     （`packages/engine-maccms/src/engine.ts`）—— 首轮一律发 `content` ⇒ 52 个 CMS **100% 撞
     `UNSUPPORTED_ACTION@validate: content`**，看着像「CMS 全灭」，实为**量具错**。
     修：终段发 `play`（`extra.playRaw = chapters[0].payload.raw`），判据 = 返回 `url` 非空
     ⇒ 整批重跑后 CMS **0 通 → 23/52**。
  2. **订阅源正文 = `UnifiedContent.html`**：契约里 `html` 与 `paragraphs` **互斥**
     （`packages/core/src/contract/types.ts:309`）—— 只数段落数 ⇒ 真有正文的 RSS 全被判
     「正文空（0 段且无媒体）」。修：判据加 `html` 非空 ⇒ RSS **5 通 → 10/48**。
     （legado 的 `content` 只回 `paragraphs`、不产 `html` ⇒ 口径不受影响，600 个书源不用重跑。）
  3. **能力缺失 ≠ 故障**：`SOURCE_DISABLED@validate: exploreEnabled`（**用户自己关的发现开关**
     **130 个**）与 `发现规则为空`（源本来没有 `exploreUrl`，38 个）共 **168 段次**，
     与「RSS 无 `searchUrl`」同族记 **n/a**：不进站点侧 CSV、不算规则侧缺陷、不拉低通率。
  4. ★ **中文网络错误此前一条都认不出**：引擎报的是 `NETWORK@request ("Error: 连接被重置 …")`、
     `… TLS 证书已过期 …`、`… DNS 解析失败 …`、`正文页 HTTP 403/404` —— 分类正则只认 errno
     （ECONNRESET/ENOTFOUND…）⇒ **90 条真·站点侧**被当成规则侧，站点清单凭空少一大块。
     修：判据按中文描述逐条补齐（先 404/403，后 TLS/DNS/重置/超时）⇒ 站点侧 344 → **388 条**。
- **★ 并发 20 是不是把源压超时了？**（不然清单会误导用户删源）
  抽样 30 个「首轮含超时段」的源，用**并发 6 + 顺序打散 + 独立实例 3240** 复跑
  （`.tmp-472/recheck.mjs`）：**仍超时 20 · 通过 2 · 换成非超时失败 8**
  ⇒ 超时主要是**站点真慢/被墙**，不是我们压出来的，**清单可以照删**。
- **结果**（[汇总](../../live/baseline-472-summary.md) · [站点侧 CSV 263 行](../../live/baseline-472-site-side.csv) · [并发复检](../../live/baseline-472-recheck.md)）
  | 类型 | 源数 | 两链全通 | 通率 | 含站点侧 | 含规则侧 |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 书源 legado | 600 | 202 | 33.7% | 197 | 233 |
  | RSS 订阅 | 48 | 10 | 20.8% | 34 | 8 |
  | CMS 影视 | 52 | 23 | 44.2% | 24 | 8 |
  规则侧 TOP：**搜索 0 结果 96**（关键词是上游默认词「我的」，需换真实书名复测）·
  **分类 0 卡片 57** · **目录 0 章 47** · RULE_PARSE 34 · 正文空 25 · JS 运行期异常 17。
- **`sourceUrl` 曾全员空 / 剩 23 行**：`/api/sources` 对 maccms 既不下发顶层 `url` 也不下发 `raw`，
  而 id 是 `safeSourceId` **有损**压出来的（`[^\w.-]`→`_`，`:` 与 `/` 同形 ⇒ 不可逆）
  ⇒ 直接读数据副本 `imported-sources.json` 的 `raw.apiUrl` 补齐（现 **0 行缺失**）。
