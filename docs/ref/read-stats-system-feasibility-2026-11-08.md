# 阅读统计体系升级 · 可行性分析

- 日期：2026-11-08
- 来源：用户提供的「阅读行为统计」完整设计（豆包产出），本文结合本仓**实际代码与数据结构**做可行性判断。
- 结论：**可行**，但需要把「流水 + 增量聚合」作为主路径，分 2~3 期落地；第一期建议只做 **session 流水 + 基础指标 + 时段分布 + 断点**，其余指标随数据自然长出来。
- 本文只做分析与方案，**不含实现代码**；文末列出需要拍板的决策点。

---

## 0. 结论摘要（先看这 6 条）

1. **现状只有「天级秒数」和「按书总时长」两套粗数据**，没有会话粒度 ⇒ 平均单次时长、时段分布、阅读速度、热力图、会话间隔等指标**现在算不出来**，必须新增 session 流水。
2. **服务端 sqlite 是合理主存**（本仓 Web/桌面都连同一个本地服务端，sqlite 已是用户数据唯一真相源，`SCHEMA_VERSION=6` 有成熟迁移机制）；前端 IndexedDB 只适合做**崩溃缓冲**，不适合做统计主库。
3. **计时模型必须升级**：现有 `read-time.ts`（墙钟）+ B1 本地日桶（正文 + 前台 + 非朗读 + 非自动滚动）只能产出「天级总时长」，需要改成「**活动窗口累计**」才能得到 `effective_ms`；120s 阈值应改成**相邻活动事件间隔**，不能要求「翻页」。
4. **朗读 / 自动滚动与目视阅读必须分离**：现有口径是「不计」，新设计是「单独标记、单独统计」 ⇒ 建议会话增加 `mode = visual | auto | listen`，朗读/自动不计入目视指标，但计入各自的独立指标。
5. **历史数据基本不能回填**：`read_records` 只有按书总时长（无时间线、且主键是 `bookName` 不是 `bookUrl`），本地日桶只有天级秒数 ⇒ 会话、时段、速度、回看都无法重建。建议把旧数据冻结为「历史总额」，新体系**从启用日起算**，界面明确标注起点。
6. **不建议照抄**：日级定时任务、独立的 `book_time_dist`/`book_break_point` 表、每 30s 写服务端、`chapter_id` 作为稳定主键、仅用「翻页间隔」判有效、把朗读并入目视时长 —— 都与本仓架构或数据现实冲突，后文给替代。

---

## 1. 现状差距

### 1.1 现有资产（真实代码位置）

| 能力 | 位置 | 现状 |
|---|---|---|
| 本地日桶 | `apps/web/src/utils/read-stats.ts` | `localStorage` 键 `yuedu.readStats.v1`，`{ 'YYYY-MM-DD': 秒 }`，保留 400 天；明白「日总秒数」，无会话、无时段、无书目维度 |
| 阅读计时（旧） | `apps/web/src/stores/reader.ts`（`beginReadSession/endReadSession`）+ `apps/web/src/utils/read-time.ts` | **墙钟**计时；章节切换结算一次；`POST /api/user/read-time` 按书累计；不含有效/无效区分 |
| 阅读时长总表 | `packages/core/src/user-store/sqlite.ts` → `read_records` | 列：`deviceId, bookName, author, readTime, lastRead`；主键 `(deviceId, bookName)`；**只有总时长，没有时间线** |
| 书目与进度 | 同库 `books` | 已有 `bookUrl`（主键）、`wordCount`、`totalChapterNum`、`durChapterIndex`、`durChapterTitle`、`durChapterTime`、`durChapterPos`（本仓未写，恒 0） |
| 阅读态 | `apps/web/src/stores/reader.ts` | `chapter`、`chapterIdx`、`toc`、`detail`、`prefs.enableReadRecord` |
| 朗读态 / 自动滚动 | `reader.ts` 的 `read-aloud` store、`ReaderOverlay.vue` 的 `autoScrollOn` | 已有明确开停状态，可直接作为计时门控 |
| 翻页态 | `ReaderOverlay.vue` | 分页模式有 `curPage/pageCount` 与翻页方法；滚动模式没有「页」概念 |
| 设备标识 | `apps/server/src/index.ts` | `POST /api/user/read-time` 默认 `deviceId='local'`；**没有真正多端去重逻辑** |
| 迁移机制 | `packages/core/src/user-store/sqlite.ts` | `PRAGMA user_version` + `migrate()` 逐级补列/补表；`dict_rules`（v5）就是新增表的同类先例 |

### 1.2 指标可得性矩阵

| 指标 | 现在能否算 | 结论 / 缺口 |
|---|---|---|
| 今日 / 近 N 天时长 | ✅（本地日桶） | 但只有「秒数」，**无法区分有效/在线/朗读** |
| 历史总额 | ✅（`read_records` 按书聚合） | 只能到书级总量，无时间线；主键用书名，**无法与 `books.bookUrl` 稳定关联** |
| 连续阅读天数 | ✅（本地日桶，`sec>60`） | 口径可保留，数据源可升级为 `user_read_stat` |
| 总在线 vs 有效时长 | ❌ | 旧计时是墙钟；需要新的活动窗口模型 |
| 平均单次有效时长 | ❌ | 无 session |
| 时段分布（dawn/morning/afternoon/night） | ❌ | 日桶没有小时信息；必须 session 切片 |
| 阅读速度（字/分） | ❌ | 缺「本次读了多少字」；`chapters.wordCount`/`books.wordCount` 常为空或不可靠 |
| 弃读判定 | ⚠️ 粗算 | 可用 `books.durChapterTime` + `lastIdx/totalChapterNum` 近似；<95% 与 30 天阈值可算，但源头目录更新会漂移 |
| 回看检测 | ❌ | 需要会话内页码/章节回退事件 |
| 断点 TOP5 | ⚠️ 部分 | 「当前停在哪一章」可从 `books` 取；「断点次数」需要 session |
| 阅读进度曲线 | ❌（只有当前点） | 需要每次会话的 `start_progress/end_progress` 或周期快照 |
| 热力图 / 星期分布 | ❌ | 需要按小时的会话切片；日桶不够 |
| 会话间隔分析 | ❌ | 无 session |
| 朗读单独统计 | ❌ | 现在只「排除」，没有独立统计 |
| 漫画页数 | ❌ | 需要漫画阅读器的页事件接入（当前统计只覆盖 ReaderOverlay） |

> 一句话：**只要把 session 流水落下来，上表 80% 的指标都能在 P1/P2 直接出**；剩下的（速度、回看、漫画）需要额外的内容侧数据或阅读器事件。

---

## 2. 存储落点

### 2.1 推荐：服务端 sqlite 为主 + 前端本地崩溃缓冲

| 方案 | 优点 | 代价 | 结论 |
|---|---|---|---|
| **服务端 sqlite（推荐）** | 已是用户数据唯一真相源；Web/桌面同库；备份/导出走既有机制；SQL 聚合快；清缓存不丢 | 需要新增表 + API + schema 迁移；写库频率要控制 | ✅ 主存 |
| 前端 IndexedDB | 零服务端改动、隐私好 | **按 origin 分仓**（Web 与桌面不共享）；清缓存/换浏览器丢；多标签页并发难合并；分析要在每个端重做 | 只做**崩溃缓冲**（session 未结束时本地暂存） |
| localStorage 日桶（现状） | 简单、看板同步可读 | 只有天级秒数，无法承担新体系 | 保留为离线兜底/过渡，不升级为主库 |

**写入节奏**：会话**结束时**写一条 `read_session`（含 `effective_ms`）；阅读中每 2 分钟把「未结束会话」的 checkpoint 写 localStorage（崩溃/刷新恢复），**不每 30s 打服务端**。聚合表在会话结束时**增量 upsert**（一次事务内改 `book_read_stat`/`user_read_stat`），不依赖定时任务。

### 2.2 建议表结构（概念 DDL，P1 最小集）

```sql
-- 流水：一次「连续阅读」一行；主键是客户端 UUID ⇒ 天然幂等
CREATE TABLE read_session (
  session_id     TEXT PRIMARY KEY,
  device_id      TEXT NOT NULL DEFAULT 'local',
  book_url       TEXT NOT NULL,          -- 用 bookUrl，不用书名
  book_name      TEXT NOT NULL DEFAULT '',
  book_author    TEXT NOT NULL DEFAULT '',
  chapter_index  INTEGER NOT NULL DEFAULT 0,
  chapter_title  TEXT NOT NULL DEFAULT '',
  start_at       INTEGER NOT NULL,       -- epoch ms
  end_at         INTEGER NOT NULL,
  total_ms       INTEGER NOT NULL,       -- 前台在线（可含朗读/自动）
  effective_ms   INTEGER NOT NULL,       -- 目视有效
  read_words     INTEGER NOT NULL DEFAULT 0,
  read_page_count INTEGER NOT NULL DEFAULT 0,
  mode           TEXT NOT NULL DEFAULT 'visual',  -- visual | auto | listen
  start_progress REAL NOT NULL DEFAULT 0,
  end_progress   REAL NOT NULL DEFAULT 0,
  tz_offset_min  INTEGER NOT NULL DEFAULT 480,    -- 会话切片用；默认东八区
  created_at     INTEGER NOT NULL
);
CREATE INDEX idx_read_session_book_time ON read_session(book_url, start_at);
CREATE INDEX idx_read_session_start ON read_session(start_at);

-- 按书聚合（P1 只存核心 + 四时段，不再单开 book_time_dist）
CREATE TABLE book_read_stat (
  book_url       TEXT PRIMARY KEY,
  book_name      TEXT NOT NULL DEFAULT '',
  author         TEXT NOT NULL DEFAULT '',
  total_ms       INTEGER NOT NULL DEFAULT 0,
  effective_ms   INTEGER NOT NULL DEFAULT 0,
  visual_ms      INTEGER NOT NULL DEFAULT 0,
  listen_ms      INTEGER NOT NULL DEFAULT 0,
  auto_ms        INTEGER NOT NULL DEFAULT 0,
  dawn_ms        INTEGER NOT NULL DEFAULT 0,
  morning_ms     INTEGER NOT NULL DEFAULT 0,
  afternoon_ms   INTEGER NOT NULL DEFAULT 0,
  night_ms       INTEGER NOT NULL DEFAULT 0,
  session_count  INTEGER NOT NULL DEFAULT 0,
  page_count     INTEGER NOT NULL DEFAULT 0,
  word_count     INTEGER NOT NULL DEFAULT 0,
  first_read_at  INTEGER NOT NULL DEFAULT 0,
  last_read_at   INTEGER NOT NULL DEFAULT 0
);

-- 按日全局（P1 看板直接读它；日键按用户时区）
CREATE TABLE user_read_stat (
  day            TEXT PRIMARY KEY,       -- YYYY-MM-DD（用户时区）
  total_ms       INTEGER NOT NULL DEFAULT 0,
  effective_ms   INTEGER NOT NULL DEFAULT 0,
  visual_ms      INTEGER NOT NULL DEFAULT 0,
  listen_ms      INTEGER NOT NULL DEFAULT 0,
  auto_ms        INTEGER NOT NULL DEFAULT 0,
  dawn_ms        INTEGER NOT NULL DEFAULT 0,
  morning_ms     INTEGER NOT NULL DEFAULT 0,
  afternoon_ms   INTEGER NOT NULL DEFAULT 0,
  night_ms       INTEGER NOT NULL DEFAULT 0,
  session_count  INTEGER NOT NULL DEFAULT 0,
  page_count     INTEGER NOT NULL DEFAULT 0,
  word_count     INTEGER NOT NULL DEFAULT 0
);
```

- **断点**：不建 `book_break_point` 表。`books.durChapterIndex/durChapterTitle/durChapterTime` 本身就是「当前断点」；「断点 TOP5」用 `read_session`（每书最后一次会话的 `chapter_index`）+ `books` 现算。
- **弃读**：不落库。`last_read_at` + `books.totalChapterNum/durChapterIndex` 现算，阈值放配置里。
- **设备**：`device_id` 保留列但**不建注册表**。Web 端每次 origin 生成一次 `yu-<uuid>` 存 localStorage；桌面端沿用同一机制；历史 `read_records` 的 `'local'` 视为 legacy。多端合并视图按 `book_url` 聚合即可；去重靠 `session_id`（`INSERT ... ON CONFLICT(session_id) DO NOTHING`），**不靠时间戳**（时钟漂移）。
- **时区**：会话落库 epoch ms + `tz_offset_min`；日键/时段切片在服务端按该 offset 计算（默认 +480）。不要用服务端本地时区直接切日。

---

## 3. 计时模型升级（最关键）

### 3.1 两种时长

- `total_ms`：会话期间「前台 + 页面可见」的总在线时长；
- `effective_ms`：满足**全部条件**的「有效阅读」时长：
  1. 页面可见且窗口聚焦（Web 无法可靠读取「屏幕锁定」⇒ 用 `visibilitychange` + `blur/focus` + 心跳间隔近似；桌面 `powerMonitor` 暂不接入，归桌面会话负责）；
  2. mode = `visual`（朗读 / 自动滚动不算目视有效）；
  3. **相邻活动事件间隔 ≤ 120s**：活动 = 翻页 / 滚动超过阈值 / 切章 / 点击 / 键盘；
  4. 单次活动窗口上限（建议 120s），防止「打开页面挂着不动」被记满。

> 照抄方案里的「两次**翻页**间隔 ≤120s」在滚动模式下永远不满足（滚动阅读没有翻页）⇒ 必须泛化成「活动事件」。120s 是**空闲超时**，不是「必须翻页」。

### 3.2 会话边界

在现有 `ReaderOverlay` 生命周期上新增一个「会话合成器」（建议 `apps/web/src/utils/read-session.ts`）：

- **开始**：正文进入可见（`chapter` 有内容）且 `enableReadRecord` 开启；
- **结束并落库**：关闭阅读页、切书、切章**不结束**（同一会话），但以下立即结束：
  - 页面隐藏超过 120s / 页面关闭 / 卸载（尽量在 `pagehide` 用 localStorage checkpoint 兜底）；
  - 开始朗读（另起 `listen` 会话）；
  - 开始自动滚动（另起 `auto` 会话）；
  - 切到另一本书（另起会话）。
- **切章**：不结束会话，累加 `read_page_count`、更新 `end_progress`；`start_progress` 只在会话开始时取一次。
- **刷新/崩溃**：每 2 分钟 checkpoint 到 localStorage（`session_id` 固定），重进时若 checkpoint 未过期（例如 10 分钟）则续接，否则结算后落库。

### 3.3 时段切片

- 边界：`dawn 0–6 / morning 6–12 / afternoon 12–18 / night 18–24`；
- 在**会话结束时**把 `[start_at, end_at]` 按上述边界切段，按段长分别累加 `effective_ms`/`listen_ms`/`auto_ms` 到对应 bucket；
- 跨日也要切（`user_read_stat` 的日键不能把 23:50–00:10 全算到开始日）；
- 不需要定时任务：切片是一次纯函数，会话结束顺手算完。

### 3.4 朗读与自动

- 建议 `mode` 三值而不是布尔的 `is_read_aloud`：一次会话中用户可能从目视切到朗读 ⇒ **切模式就结束当前会话、另起一条**，流水天然可比对；
- 朗读只进 `listen_ms`，目视指标完全不含；自动滚动只进 `auto_ms`，不进有效日；
- 看板 P1 给「目视 / 听书」两张卡，自动滚动可只做脚注（避免用户误以为被统计）。

### 3.5 漫画 / 页数

- 文本分页模式的 `read_page_count` 可以从 `ReaderOverlay` 现有 `curPage` 变化计数；
- 滚动模式没有「页」⇒ 建议记「阅读器可视高度进过的屏数」或直接记 0，并在口径里说明；
- 漫画阅读器若不在 `ReaderOverlay` 分支内，P1 不纳入统计（明确写「文本阅读统计」），P2 再接。

---

## 4. 与既有能力的冲突与统一

| 既有规则 | 新设计 | 建议统一方式 |
|---|---|---|
| 本地日桶：正文 + 前台 + 非朗读 + 非自动，`sec>60` 算有效日 | 有效时长 + 时段 + 朗读单独 | **`sec>60` 只保留为「有效日」展示门槛**，底层换成 `sum(effective_ms) > 60s`；日桶在 P1 可继续写（离线兜底），P1 验收后由 `user_read_stat` 接管 |
| 朗读、自动滚动**不计** | 朗读单独统计、自动不计 | 朗读：从「排除」升级为「独立 `listen_ms`」；自动滚动：仍不计入目视，但保留 `auto_ms` 便于排查「为什么时长没涨」 |
| `enableReadRecord` 统一门控 | 新体系 | 继续做**总开关**：关闭后不生成新 session、不更新聚合；历史数据只读不动 |
| 旧 `read_records`（墙钟、按书） | 新 session 体系 | **冻结为「历史总额」**：P1 起停止向它写新增量（或仅保留兼容读），避免它继续把朗读/挂机时长算进「历史」；新体系另起起点。是否停止写入见决策点 D-3 |
| `read_records` 主键 `(deviceId, bookName)` | 新表用 `bookUrl` | 不做物理合并。旧表只用于展示历史总额；新表独立。按书名合并会撞同名书 |
| 旧计时器「墙钟 + 章节切换结算」 | 有效时长 | 旧逻辑保留为 `total_ms` 的近似来源；`effective_ms` 由新合成器独立计算，**不要**在旧计时器里硬塞 120s 逻辑（两套计时会打架） |

**「历史总额」处理建议**：升级当天做一次快照，UI 显示「历史总额（截至 2026-XX-XX，含朗读/挂机）」，新体系显示「自 2026-XX-XX 起」。两者**并列不做加总**，与 B1 的既有文案一致。若坚持继续写旧表，则需明确「历史总额」会继续含朗读/挂机，不能当作目视有效时长。

---

## 5. 历史数据与「从今天开始积累」

| 旧数据 | 能回填什么 | 不能回填什么 | 建议 |
|---|---|---|---|
| `read_records`（按书总时长） | `book_read_stat` 的 legacy total（可存 `legacy_ms` 列或只读展示） | 会话、时段、速度、回看、间隔、热力图 | 冻结为历史总额；不拆进 `book_read_stat.effective_ms` |
| 本地日桶（`yuedu.readStats.v1`，自 2026-11-06） | `user_read_stat.day` 的**天级总秒数**（可标记 `source='bucket'`） | 时段、有效/在线拆分 | 可选：一次性导入 `legacy_day_ms` 列，**不写进 `effective_ms`**；或保留为独立「本地历史」卡片 |
| `books.durChapterTime/durChapterIndex` | 每本书「最后断点」的近似 | 历史阅读轨迹 | 只用于弃读/断点，不用于时长 |

**结论**：新体系**从启用日零起点**是诚实且唯一可行的做法；界面明确「新统计从 X 日起」，不做假回填、不把旧墙钟数字包装成「有效时长」。

---

## 6. 分期方案

### P1（立即见效，建议 2~4 个轮次）

**范围**：session 流水 + 三个聚合表 + 基础看板（替换现有 StatsView 的数据源）。

- core/contract：`ReadSession` 类型、`UserDataStore` 方法（`upsertReadSession` + 读取）；
- sqlite：`SCHEMA_VERSION` +1，新增三表（`CREATE TABLE IF NOT EXISTS`，与 `dict_rules` 同手法）；
- server：`POST /api/user/read-session`（幂等）、`GET /api/user/read-stats?days=7|30`、`GET /api/user/read-sessions?bookUrl=`；
- web：`utils/read-session.ts`（会话合成、活动窗口、切片纯函数，**可单测**）+ `ReaderOverlay` 接入 + localStorage checkpoint；
- 看板：今日/近 N 天**有效**时长、有效日连续、**目视 / 听书**分列、**时段四桶**、平均单次有效时长、按书 TOP（时长 + 最后断点 + 弃读标记）；
- 旧日桶：P1 期间继续写（离线兜底），看板优先读新表；历史总额仍显示旧快照。

**改动面**：`packages/core`（types/sqlite/store）、`apps/server`（API）、`apps/web`（reader/utils/views）。**风险**：核心库 schema 变更要兼容旧数据；会话边界与刷新恢复最易出错。**验证**：纯函数单测（切片/活动窗口/跨日）+ API 测试 + 真机读 2 分钟（含翻页、朗读、自动滚动各一段）核对三类毫秒数。

### P2（指标增强）

- 阅读速度（字/分）：需要每章字符数；从 `chapter` 正文长度或 `chapters.wordCount` 取，缺失则标记「不可用」；
- 页数/回看：`read_page_count`、会话内回退计数；
- 会话间隔直方图、星期分布、热力图（P1 已存时段，可直接出）；
- 进度曲线（每次会话 start/end progress 足够画粗曲线）；
- 弃读/回看阈值可配置。

**风险**：字数统计口径不统一（源给的 `wordCount` 可能是「字」或「词」）⇒ 只做「字符/分」近似并标注估算。**验证**：固定一章人工核对字数与时长。

### P3（治理与多端）

- 保留策略（原始 session 保留 365 天，聚合永久；到期归档/删除）；
- 清空统计、导出 CSV/JSON、隐私说明；
- 若未来接 WebDAV/多端同步：按 `session_id` 去重、按 `book_url` 合并、处理同时阅读的重叠区间；
- 统计页面的洞察卡（最佳时段、最长连续、常读作者等）。

---

## 7. 明确不建议照抄的部分

| 原方案 | 问题 | 替代 |
|---|---|---|
| 日级定时任务做聚合 | 本仓服务端没有调度器；定时任务易漏跑、重启丢窗口、还要处理补算 | **会话结束增量 upsert**；查询时现算；不做 cron |
| 独立 `book_time_dist` 表 | 只有 4 个桶，单独建表 = 多一次 JOIN/一致性负担 | 聚合表里放 `dawn_ms/morning_ms/afternoon_ms/night_ms` 四列 |
| 独立 `book_break_point` 表 | 断点 = 每本书最后一个会话章节，`books`/`read_session` 已能现算 | 不建表，查询时取「每书最近一条 session」 |
| 每 30s 写服务端（防抖） | 写库频率高、幂等/冲突复杂、SQLite 写放大 | 结束写一次 + 本地 2 分钟 checkpoint |
| `chapter_id` 作为会话主键一部分 | 本仓章节标识是 `(bookUrl, index)`/URL，源更新会漂移；`chapters` 表以 URL 为主键 | `book_url + chapter_index + chapter_title`（标题仅展示） |
| 只用「翻页间隔 ≤120s」判有效 | 滚动阅读没有翻页 ⇒ 永远无效 | 「活动事件（翻页/滚动/切章/点击/按键）间隔 ≤120s」+ 窗口上限 |
| 把朗读并入「总时长/有效时长」 | 与用户既有决策冲突，且会污染目视速度/时段 | `mode` 分离，朗读进 `listen_ms`，目视指标不含 |
| 用 `is_read_aloud` 布尔字段 | 一次会话可能中途切朗读 ⇒ 半段归属不清 | 切模式即**拆会话**，用 `mode` 三值 |
| `read_words` 直接按会话精确统计 | 本仓没有精确的「本次读了多少字」（进度只到章） | 用「章节字符数 × 进度增量」近似，或 P2 再做；缺失时置 0 并标注 |
| 依赖「屏幕锁定」事件 | Web 无可靠锁屏 API；桌面 `powerMonitor` 属桌面进程（本轮不碰） | visibility + blur/focus + 空闲超时近似，口径里写明 |
| 以「书名字典」关联旧新数据 | `read_records` 主键是书名，同名书会串；新旧表关联不可靠 | 新表一律 `book_url`；旧表只展示总量 |

---

## 8. 需要用户拍板的决策点

| # | 决策 | 选项 | 我的建议 |
|---|---|---|---|
| D-1 | 主存位置 | A 服务端 sqlite；B 前端 IndexedDB；C 双写 | **A**（+ 本地 checkpoint） |
| D-2 | 旧「历史总额」 | A 冻结为只读历史；B 继续写旧表；C 一次性折算进新表 | **A**（避免朗读/挂机继续污染历史；不做假折算） |
| D-3 | 「有效日」门槛 | A 沿用 `effective_ms > 60s`；B 改成 `> 300s`；C 取消门槛 | **A**（与现有文案/用户习惯一致） |
| D-4 | 朗读呈现 | A 独立「听书」卡；B 完全隐藏；C 与目视合并（不建议） | **A** |
| D-5 | 自动滚动 | A 只记 `auto_ms` 但不进任何看板；B 完全不记；C 计入目视 | **A**（便于解释「时长没涨」） |
| D-6 | 120s 有效阈值 | A 活动事件间隔 120s + 单窗口上限；B 固定 60s；C 不设阈值 | **A** |
| D-7 | 原始 session 保留期 | A 365 天；B 180 天；C 永久 | **A**（聚合永久，原始一年） |
| D-8 | 漫画/非 `ReaderOverlay` 阅读 | A P1 不统计并明示「文本阅读统计」；B 等阅读器接入 | **A** |
| D-9 | 本地日桶去留 | A P1 保留为离线兜底，P2 下线；B 立即删除；C 与新表长期双写 | **A** |
| D-10 | 设备标识 | A 每 origin 生成 UUID；B 继续 `'local'`；C 用户可命名设备 | **A**（多端合并按 `book_url`，`device_id` 只用于排重/排重叠） |

---

## 9. 风险与验证清单

1. **刷新/崩溃丢会话**：checkpoint 2 分钟一次；重进 10 分钟内续接；超时结算落库。验证：读 1 分钟后刷新，核对只有一条 session 且毫秒数连续。
2. **跨午夜/时段切片错位**：纯函数单测覆盖 23:50–00:10、05:59–06:01、11:59–12:01、17:59–18:01。
3. **重复计数**：同一 `session_id` 重放必须幂等；两个标签页同时阅读需按 `device_id` 限制「同时只能一个活动会话」，或允许但按 session 各自计费（需决策）。
4. **SQLite 体积**：按每天 20~50 条会话估算，一年 1~2 万行，远小于现有缓存表；不需要分表。
5. **目录漂移**：`chapter_index` 只用于展示断点；不参与金额计算。弃读判定要看 `totalChapterNum` 是否可信，不可信时降级为「仅按最近阅读时间」。
6. **回归基线**：P1 只新增表和接口，不改旧计时/旧上传链路 ⇒ 旧基线不受影响；新增纯函数必须有单测，`pnpm check:docs` 与 typecheck/build 照常。

---

## 附：P1 指标 → 数据来源对照

| 看板项 | 数据源 | 计算 |
|---|---|---|
| 今日有效 | `user_read_stat.effective_ms`（今日） | 直接读 |
| 近 7/30 天 | `user_read_stat` 区间求和 | SQL SUM |
| 连续有效日 | `user_read_stat` 按日倒序 | 逐日 `effective_ms > 60s` |
| 历史总额 | `read_records` 聚合快照 | 只读展示 |
| 目视 / 听书 | `user_read_stat.visual_ms` / `listen_ms` | 直接读 |
| 时段占比 | 四列 | 四列求和取比例 |
| 平均单次有效 | `read_session` | `AVG(effective_ms) WHERE mode='visual'` |
| 按书 TOP | `book_read_stat` | `ORDER BY effective_ms DESC` |
| 断点 TOP5 | `read_session` 每书最近一条 + `books.durChapterTitle` | 窗口函数或分组取最新 |
| 弃读 | `book_read_stat.last_read_at` + `books.totalChapterNum/durChapterIndex` | 现算，标「估算」 |
