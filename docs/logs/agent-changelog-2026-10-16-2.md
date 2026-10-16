# 2026-10-16 卷 2（卷 1 满 8000 字符轮转，承接卷 1）

### ① `#472` 全量基线交付（700 源：书源 600 / RSS 48 / CMS 52）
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

---

# 2026-10-17（`#483` 反爬重放收尾 + `#480-b` 真批量 IPC）— commit `1455857`

### ① `#483` 138阅读网（13txt.net）真站实测四处缺陷
用户报：「发现页点源弹一次浏览器，切分类又弹、点卡片又弹、点目录也弹」+ 每步 `[stall] 9s`。

- **① cookie 恢复早于源注册**：`hub.setSourceCookies()` 首行 `if (!sources.has(id)) return false`
  —— 恢复块原本排在 `hub.loadDir()` **之前** ⇒ 重启后 `cf_clearance` **静默全丢**（无任何 warn）。
  修：挪到 `overlay.apply()` 之后 + 未注册源 warn。冒烟日志由「0 个源」变「已恢复 1 个源」。
- **② cookie store 抓快照**：`makeCookieStore` 用 `sourceCookies.get(id) ?? {}` 抓到**游离** `{}`；
  `mergeSourceCookies` 写进**另一个**对象 ⇒ 重放中途回收的 cookie 本次/后续请求都看不见
  （日志一直「回收 cookie 4 条」，但每个 URL 依旧撞 CF）。修：惰性登记实时 map；加单测锁（hub 35/35）。
- **③ 收尾关掉最后一个标签页**：反爬重放收尾 = 关渲染 tab + `closeBlankTabs` ⇒ 标签页归零
  ⇒ **Chromium 整只退出** ⇒ 下次动作重新拉起浏览器（用户看到的「弹一下又关」）。
  修：两处恒留 ≥1 标签页；启动加 `--disable-background-timer-throttling` 等反节流三件套
  ⇒ 后台 tab 也跑得动 CF 的 timer 挑战，**不必再 `activate` 抢前台**。
- **④ 每 URL 都走 6.5s 完整 CF 等待**：加主机级「已清关」记忆（30min）⇒ 后续 `delayMs` 1200 +
  不 activate + 短页面（<500 字节）兜底重试。
- **实测**（隔离实例 3871，自有 `YUEDU_DATA_DIR`）：首次 13.4s/60 卡，之后 **1.2~2.4s/60 卡，全程不弹窗**。

### ② 附带实测结论：CF 放行绑 UA/TLS 指纹，cookie 救不了直连
矩阵（`probe*.mjs`）：`EngineHub/0.1` + clearance → **200**；源自带 Android Chrome 120 + 同一 cookie
→ **403**；中性 UA 直连某些分页 → **404 + CF 挑战页**。⇒ 这个站**每个请求都必须走渲染**，
「清关后 http 直连」不成立 ⇒ 保留「热会话短等待重放」作为通路。

### ③ `#480-b` 真批量 IPC（`bench-ipc`，真 worker 池，1310 章 × 2 次 JS）
- **纠偏**：池 4→8→16 **几乎无效**（1.80→1.65s）⇒ 卡的是**消息条数**，不是并行度。
- 批量合流（`setImmediate` 合批，默认 32/批，`YUEDU_SANDBOX_BATCH` 可调；批内顺序执行、
  RPC 按 `job` 路由、预算按批计且同 timeout 才合批）⇒ conc=8 1.72→**1.54s**、conc=32 1.72→**1.36s**；
  `TOC_EVAL_CONC` 8→16（16 最优 1.41s，24 回退 1.67s）。core 全量 **737/737**。
- ★ **未达 <2s**：JS 求值段只 1.6s→~1.4s。微基准显示单次 eval 固定开销里 **编译仅 0.005ms**（可忽略）、
  全局快照 `Reflect.ownKeys` 0.044ms，其余 ≈ 每次重建 `javaNs`/`orgNs`/`androidNs` + bindings 克隆
  ⇒ 挂 **`#484`**（命名空间常量外提）。
