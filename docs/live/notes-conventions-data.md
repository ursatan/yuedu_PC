# 项目约定（数据）：样式归属 / 搜索 / 偏移 / 同步 / 安全

> 本文件由 `docs/live/agent-notes.md` 于 2026-10-02 按主题拆出（`#213`）——**原文搬运，未删信息**。
> 索引见 [`agent-notes.md`](agent-notes.md)；纪律总纲见 [`memory.md`](memory.md)；工具/命令见 [`handover-manual.md`](handover-manual.md)。

- ★★ **我起后台服务时，绝不能影响用户自己起的服务**（用户 2026-10-01 明确投诉：
  「你发起后台服务时，我自己起的服务会离线，蓝牙键盘输入会无效，错乱」）：
  ⇒ **禁 `taskkill /F /IM node.exe`**（会把用户的 3000 服务一并带走）；
  ⇒ 验证一律**换端口 + 独立 `YUEDU_DATA_DIR`** 起临时实例，且**「起实例 + 探针 + 关实例」
  打包在同一次工具调用内**（跨调用遗留的进程最难收拾）；
  ⇒ 关实例只关**自己记下 PID** 的那个，不许按进程名批量杀。
- ★★ **3000 归用户实际使用**（用户 2026-10-02 再强调）：**基线（baseline.mjs）、回归护栏、
  批量实测、全仓测试期间的端到端冒烟——一律打在自己起的临时实例上**（换端口 +
  独立 `YUEDU_DATA_DIR` + `YUEDU_KV_FILE` 副本），**不许打 3000**。
  理由不只是「怕杀进程」：批量跑会把服务端跑成**不接受新连接**的状态（`#194`，
  CLOSE_WAIT 堆积 + L1 同步 HTTP 阻塞主线程）⇒ 用户那边 3000 直接不可用。
  ★ 例外：只有**明确要验「用户那台服务」本身**时才打 3000，且先取得用户同意。
- ★ **阅读样式的归属**：上游是**全局的**（`styleSelect` 是全局偏好；`ReadBookConfig.kt:434` 的
  `shareLayout ? shareConfig : durConfig` **两条都全局**；`Book.ReadConfig` 19 字段**不含**字号/字距/行距）
  ⇒ **用户拍板**：「**全局默认 + 每本书可覆盖**」；每本覆盖＝**本仓显式标注的扩展字段**（上游没有）。
- ★ **书内全文搜索的「已缓存」范围（真实分歧，别当缺陷去修）**：上游 Legado **阅读时就把正文写盘**，
  所以它「只搜 `cacheChapterNames`」是好用的；**本仓刻意不在阅读时攒缓存**
  （`openChapter` 的 `mode` 注释：「对源站不礼貌、也占用户磁盘」）。本仓「已缓存」只有两个来源：
  ① 手动「⬇ 离线缓存」② **书架内书籍的自动预缓存窗口**（`#5-5`，默认当前章之后 20 章，
  只在书架内书籍生效）⇒ **空缓存时必须告诉用户怎么办**（说明行已实现，探针钉住）。
  要让搜索更好用，**先决策「是否阅读时顺手缓存」** —— 那是策略变更，别偷偷改。
  实现：`utils/book-search.ts`（片段左右各 20 字，照抄上游 `getResultAndQueryIndex`）+
  `chapter-cache.ts` 的 `cachedChapterKeys()`（**一次游标**扫出 key 集合，别逐章查）；
  **简繁转正文不转查询词**（用与正文渲染同一个 `convertChineseBatch`）⇒ 命中位置落在显示层坐标系 ⇒ 精确跳转。
  ⚠️ 两个坑已写成回归锁：正则**非法要返回 `null`**（区别于「没命中」）；**零宽匹配必须推进 `lastIndex`**（否则死循环）。
- ★ **正文偏移坐标系只此一份** = `apps/web/src/utils/chapter-text.ts`
  （`text = paragraphs.join('\n')`、0-based 闭开区间）。高亮 / 书签 / 跳转**全用它** ——
  此前有三套互不相同的算法（逐段累加不补分隔符 / 用**整块含标题**的 `textContent.indexOf` /
  段落寻址），不一致的后果是「划歪、跳错段」这类**不报错**的问题。
  与 Legado 的换算：上游 `chapterPos` **含标题**、渲染时 `bodyStart()` 减掉；我们标题是独立 DOM 元素
  ⇒ **正文偏移即 chapterPos**，落库 `layoutTitleLength = 0`（如实值，且导入上游备份能被正确换算）。
  ⚠️ **区间与文字必须同源**：先 `trimRange()` 裁区间、再由区间切文字；
  **绝不用 `selection.toString()` 当文字来源**（不同源会让 `reanchor()` 把高亮挪到别处）。
- **阶段 1.4 同步策略（全仓统一）**：启动读服务端 → **服务端非空 ⇒ 服务端为准** → 空且本地有数据 ⇒
  **一次性搬迁** → 写入「本地缓存 + 推服务端」→ 离线留 `pendingSync`、下次启动重传。
  实现 `apps/web/src/utils/server-sync.ts`（**策略只此一份**）。离线（`status===0`）降级**不抛**，其余错误**照常抛**。
  ⚠️ **必须 hydrate 完再 mount**；另有闸门「**没 pull 过一律不推送**」。
- **推送方式分两种，选错就打请求风暴**：`reconcile`（全量）只给**分组**（≤52、低频）；
  **书架**（数百条、翻章就写）必须 `createPusher` → `pushDiff`（只推变化 + 删本地已移除的）。
- **不硬塞没有对应实体的迁移**：字典规则 / `navMode` / `cm-theme` / 音量倍速 / 字号主题 / **发现页布局 `viewMode`**
  在 24 个 user 端点里
  **没有对应实体**，硬塞＝造第二份真相源。**契约里没有的字段**（`lastChapter.payload` / `progressSec` /
  `durationSec` / 书签 `sourceId`）由本地缓存**回填**，否则「继续阅读」降级、续播归零且**界面上看不出来**。
- ★ **源分组（`bookSourceGroup`）语义只有一份实现**：`apps/web/src/source-groups.ts` + 共用组件
  `components/SourceGroupFilter.vue`（**class 名不可改**：既有探针按 `.sg-*` 断言）。
  ⚠️ 计数口径：`pool` 必须是「其它筛选已作用过的池」，否则出现「下拉里有这个分组、选中却 0 条」。
- **`bookSourceComment` / `bookSourceGroup` 有两个来源**：作者自标（可空）**且**源校验时追加
  （`//error:发现失效` / `校验失败`）⇒ 都只说明「某次校验没过」，**仍必须引擎内复现**。
- **协议**：上游 Legado = **GPL-3.0**；本仓是其**语义移植/逐条对齐**（上游源码不随本仓分发）⇒ 同样 GPL-3.0
  （`LICENSE` + `NOTICE.md` + `"license": "GPL-3.0-only"`）。
- **源语料不入库（2026-11-26 收紧，覆盖旧「开发期照常入库」口径）**：书/漫画/影视/RSS 的**任何源规则文件**
  （`data/seed/bookSource.json`、`data/jslib-mirror/` 镜像脚本、测试里抓取的源快照）**一律不进公开仓库**，
  本地自备；源**只能由用户自己导入/新建**。
  发布正式版仍要清源：`YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`；
  发版自检 `grep -rl "bookSourceName" .` 应为空；缺源目录是受支持状态（`hub.ts:310` 返回 `[]`）。
- **服务端安全边界（`#154`）**：只绑 `127.0.0.1`；CORS 为**白名单**（`null` + localhost:5173），**不是 `*`**；
  `/api` **无鉴权** ⇒ 别把服务端暴露到 LAN/公网。`GET /api/sources/<id>/login-info` 返回**未掩码**的源登录凭据。

## 实体 / 主键 / 类型类高频坑

> 这几条原先只写在旧长期记忆 `MEMORY.md` 的「高频坑速查」里（现已归档到
> [`archive/memory/MEMORY-snapshot-20261018.md`](../archive/memory/MEMORY-snapshot-20261018.md)，不在上游笔记中）；
> `#213` 拆分时**并入本分册**，以免随旧记忆退役丢掉。

- **源唯一键 = `id` = `bookSourceUrl` 规范化**（`https://m.weibo.cn` → `https___m.weibo.cn`）；
  **展示名会重名** ⇒ 日志/报错一律 `源名(id)` 双写。
- **`ShelfBook` 没有 `lastRead`**（那是 `ReadRecord` 的），书架时间戳是 **`durChapterTime`**；传错字段会被**静默丢掉**。
- **累加型 API 不能用于「恢复备份」**（`addReadTime` 会翻倍）⇒ 用置值版；合并时给明确的取舍判据。
- **要给前端 import 的类型放契约层 `@yuedu/core/contract`**（根入口会把 `node:sqlite` 拖进浏览器包）。
