# 变更日志（2026-10-06 第二本）

> 前一本 `agent-changelog-2026-10-06.md` 已 7706（贴近 8000 阈值）⇒ 按命名规则同日加 `-2`
> 换新文件（旧文件保留不动）。

## `#210` 自动化与运维：定时更新书架 / 崩溃日志 / 性能面板（2026-10-06）

**交付物**（改了服务端 ⇒ **bundle 已重打（15:10，17.3MB）⇒ 需重启 3000**；前端 dist 已重建 ⇒ 重启后刷新即可）：

| 块 | 文件 | 内容 |
|---|---|---|
| 崩溃日志 | `apps/server/src/crash-log.ts`（新） | `uncaughtException`/`unhandledRejection` 双路：console 照旧 + **内存 ring（50 条）+ 月度文件** `data/logs/crash-YYYY-MM.log`（同步追加写，防抖会丢）。`recordCrash` **绝不抛**（`JSON.stringify(undefined)` 返回 undefined 的坑被自家单测抓到） |
| 定时更新 | `apps/server/src/shelf-updater.ts`（新） | Legado「书架后台更新」对齐物：逐本重拉 detail 对比 `totalChapterNum`，记 `lastCheckCount`/`latestChapter*`；失败打 `BookType.updateError` 位、成功清掉（**不把失败伪装成没更新**）。串行 + 300ms 间隔，走 detail 池全部护栏。纯函数（`normalizeConfig`/`isUpdatableBook`/`diffToc`）与运行体分离 |
| 端点 | `index.ts` | `GET /api/shelf-update`（状态）· `POST /api/shelf-update/config` · `POST /api/shelf-update/run`（在跑返回 409）· `GET /api/system/errors` |
| 界面 | `SettingsView`「运维」分区 + `apps/web/src/ops-api.ts`（新） | 三卡：定时更新（开关/间隔/立即更新/结果表，5s 轮询仅停留该分区时）· 性能面板（mem/net/traffic/blocks）· 崩溃留痕（最近 20 条 + 日志文件列表） |

**三个刻意决定**（详见 shelf-updater.ts 顶部注释，别「顺手优化」掉）：
1. **只更新书行字段、不写章节表**——`UnifiedChapter` 无 `url`（只有引擎私有 `payload`），而 `ShelfChapter` 主键之一是 `url`；章节表留给阅读链路，没有定论前不造第二份真相源。
2. **配置落 JSON 文件**（`data/shelf-update.json`）同步立即写——`#238`：KV 300ms 防抖，进程被杀就丢。
3. **懒时钟 60s 一跳**到点才跑，不做 `setTimeout(interval)` 精确排程；启动后首个滴答跑首轮（~1 分钟内书架有新鲜度）。

**验证**（全真跑）：
- 服务端单测 **70/70**（含 shelf-updater 13 条：配置归一/过滤/diff/整轮并发自锁/全挂升级留痕/crash ring 上限）
- 冒烟 `tmp/210-smoke.mjs` **10/10**（临时实例 3199 + 独立数据目录：默认配置/config 落盘/关闭态 nextRunAt=null/run 空书架/自锁释放/system/errors/diag+engines 回归）
- `pnpm -r typecheck` 0 错 · `check:probes` 147 脚本 exit 0 · web dist 已重建（15:13）
- ⚠️ 全套件并发下 `webdav-sync` 一度偶发失败（单跑 12/12 过、文件未改动）——疑似套件级时序干扰，未定性，复现再查

**下一个可用号仍 `#299`。**

---

## `#299` 阅读最大化布局（滚动条贴窗口右缘）+ `#209` 手工验收处置与 portable 重打包（2026-10-06 下午）

### 一、`#209` 手工验收反馈的归因（用户实测：1/2/3/6 成功；4/5 失败）

| 现象 | 归因 | 处置 |
|---|---|---|
| ① 只有 `start-desktop.bat` 打开的桌面端设置里有「桌面端」分区，双击 `YueDu-portable.exe` 没有 | **release 里的 exe 是 09-07 的旧包**（`#209` 之前打的），不是缺陷 | 已重打包（见下） |
| ④ 开发态点「注册文件关联」无响应、打开方式里没有「阅读」 | **`packagedOnlyGuard` 刻意拒绝**：开发态写注册表会把 `electron.exe` 写进去，双击 txt 只起一个空 Electron。前端按钮已 disabled + info 区有原因文案（但用户没注意到 ⇒ 文案显眼度可再改进，挂 `D` 系列待拍板） | 打包版上才能真验收（写的是 YueDu-portable.exe 的路径） |
| ⑤ 拖 txt 到 portable exe 打开了客户端但没导入 | 同 ①：旧 exe 没有 argv 导入逻辑 | 已重打包 |

### 二、portable 重打包（两个环境坑，记档）

1. **WorkBuddy 的 node `safe-delete` shim 拦 electron-builder**：它删旧 `win-unpacked` 走回收站（`trash`）⇒ `Error during a trash operation`。绕行：`-c.directories.output=release2`（全新目录不删任何东西）。
2. **`release/win-unpacked` 被系统级锁死**：4 个孤儿 `electron.exe`（被停掉的打包留下）杀掉后**仍然** `Permission denied`（无进程占用也拒 rename）⇒ 不再纠缠，旧目录留给用户手动删。★ 杀孤儿前**先查路径**（PowerShell `Get-Process | Select Path`），只杀仓库 devDependencies 的 electron，绝不按映像名全杀。
3. 发布模式 `YUEDU_RELEASE=1 node apps/desktop/prepare-dist.mjs`：**不携带任何源**（用户 2026-09-28 要求），并清掉开发构建残留。
4. 产物核验：`release/YueDu-portable.exe`（10-06 16:32，80.3MB；旧版备份为 `YueDu-portable-0907-旧备份.exe`）；asar 字符串扫描确认含 `registerRenderer`/`desktop-lib`/`YUEDU_SELFCHECK`/`bookFilesFromArgv`；`app.asar.unpacked/{server-bundle.mjs,web-dist}` 布局与旧包一致，服务端 `web-dist.ts` 候选 3 命中。

### 三、`#299` 阅读最大化布局（用户截图划红框：滚动条贴正文太近）

用户提案「页眉/页面/页脚三区同宽拉满、正文容器撑开、滚动条绑到页面」——**用两条 CSS 达到同等视觉效果**（不动 DOM、不动分页几何）：

- `.se-panel.maxed .se-body:not(.se-paged) { max-width:none }` ⇒ 正文格拉满、**滚动条贴窗口右缘**；
- 其**直接子元素**限宽 918 居中 ⇒ 文字排版宽度与之前逐像素一致（`.rd-floatbar` 自带 -6px 负边距，单独排除 + 930 宽补偿）；
- **分页模式一字不动**：`pageBodyEl === .se-body`，列宽由容器量出 ⇒ 容器一变宽列宽就变全屏宽 ⇒ `.se-paged` 保持窄格居中。

**验证**：`scripts/probe-299-reader-max-scroll.mjs` **22/22**（脚手架 demo 源开书 → 非最大化基线 → 最大化+滚动（视口 1200×560 压出滚动条）：body 右缘=视口宽、滚动条占宽 15px、正文 918 居中（差=滚动条宽，第一版断言把这判成失败 —— `5h`：先怀疑预期）、页眉全宽 → 分页窄格+column-width 量自窄格 → 切换往返无残留）。

**下一个可用号 = `#301`。**

---

## 2026-10-06 晚：`#301` 字数门控 + `#302` 定时更新整轮失败（用户验收反馈）

### 一、`#301` 正文字数组件按类型门控

用户反馈：页眉/页脚 `{正文字数}` 只有文本类书籍生效。修法：`ReaderOverlay.vue` 的 `chapterTextLength`
对 `detail.kind` ∈ {video, audio, image, file} 返回**空串**（原来是误导性的「0」——媒体类章节
`paragraphs` 本来就空）。book/article 不受影响。web dist 已重建（**portable 态要重打包才可见**）。

### 二、`#302` 定时更新整轮 14 本全失败 —— 归因出 ×2 真缺陷（都是 `#210` 的）

| 错误类 | 真因 | 修法 |
|---|---|---|
| `Provided value cannot be bound to SQLite parameter 1`（9 本） | `saveBook` 把**补丁**（只有 bookUrl/type/lastCheck* 几个键）直接当整行 `upsertBook` ⇒ 其余字段全 undefined ⇒ node:sqlite 绑定炸。**凡 detail 拉成功的书也被记成失败**（这就是「整轮全挂」的主力） | `index.ts` 接线处先 `getBook` 取原行 `{...cur, ...b}` 合并；书已不在架（跑到一半被删）则跳过 + `console.warn` 留痕，不硬造行 |
| `SELECTOR_MISS@parse: ac=detail&ids=https___…_%00{…}`（2 本 vod） | detail 的 id 直接用了书行 `bookUrl` —— 那是 `encodeItemKey(itemKey())` **主键**（含 `%00` 分隔符），不是引擎 id。maccms 引擎只见「非 `{` 开头」⇒ 不走 JSON 分支 ⇒ 拿整串拼 `ac=detail&ids=…` ⇒ 源回空。前端自己的「更新目录」传 `payload` 本体所以没这问题 | `shelf-updater.ts` 新增纯函数 `detailIdFromBookUrl()`（与前端 `decodeItemKey` **同一套可逆转义**：先 `%00`→NUL 再 `%25`→`%`）取分隔符后的 id 段；legado 书还原成真 bookUrl、maccms 书还原成 `{"vod_id":…}`（引擎本就接受） |

另有 3 本第一轮报 `NETWORK@request`（Dragon 源）——本轮重跑全 ok，属**偶发网络**，非缺陷。

### 三、冒烟环境的两个坑（代价 ≈1 小时，记入 `notes-env.md`）

1. **源目录与数据目录是两套变量**：`start-server.bat:96-97` 设 `YUEDU_BOOK_DIR=data/sources/book-482`；
   缺省回落**语料目录** `tests/fixtures/sources/book`（`index.ts:135`），**不随 `YUEDU_DATA_DIR` 走**。
   冒烟实例只设了 DATA_DIR ⇒ 源全从语料加载 ⇒ 用户自导的 Dragon/shudugu「不存在」⇒ 12 本假
   `SOURCE_NOT_FOUND`。**判据**：`/api/sources/:id` 404 但独立 importSource 探针 200 ⇒ 查启动脚本环境变量。
   （`data/sources/book-482` 是用户的源工作集，`tests/fixtures/sources/book` 是语料——**两个目录别混**。）
2. `F:/tmp` 盘根临时目录：SQLite `unable to open database file`、写文件 EPERM、实例 listen 前奇慢（≈2.5min）
   ⇒ 临时实例数据目录一律 `os.tmpdir()`。另外冒烟脚本 **finally 别 rmSync 删副本**（数千小文件，
   Windows 上能挂十几分钟——首轮「卡死 15 分钟」的真因）。

### 四、验证（防空转）

- 单测 **71/71**（新增 `detailIdFromBookUrl` 4 断言：maccms 形态 / `%25` 双向 / 裸 URL / 往返自查）。
- **数据副本 + 临时实例真跑一轮**（`tmp/302-smoke-real.mjs`，带全 4 个环境变量）：**14/14 ok**，
  玄鉴仙族 +1 / 以神通之名 +1 / 夜无疆 +3 章（**真抓到了更新**）；SQLite 错误 0 例、vod 书 ok（60/2 集）、
  lastError=null（不再触发「全部失败」升级留痕）。
- `pnpm -r typecheck` 0 错（core/engine-legado/engine-maccms/facade/web/server 全跑）· `check:docs` 全绿。

**下一个可用号 = `#303`；`#211`（RSS）已开工摸底**（上游 `RssSource.kt` 45 字段已提取，
`Rss.kt`/`RssParserByRule`/`RssParserDefault` 三解析入口已读，详见下一节）。

---

## 2026-10-06 深夜：`#211` 第一批（engine-rss）+ `#303` 登记（D9 存源归一）+ release 归并

### 一、`#211` 第一批：RSS 引擎 default 解析路径闭环（commit 见 git log）

上游精读（全部有源码依据）：`RssSource.kt` 主构造器 **45 字段**逐条清点；解析分支 =
`RssParserByRule.parseXML` 里 **`ruleArticles` 为空 ⇒ 走 `RssParserDefault`**（只认 RSS2.0 `item`，
**Atom `entry` 上游不处理**）；`sortUrl` 是**单个 feed URL**（`RssViewModel`：含 `::` 取后段、
`@js:`/<js> 先执行）**不是分类列表**；`type` 是**源级**字段（0网页/1图片/2视频，文章继承）。

交付：`packages/engine-rss`（`model/rss-source.ts` 45 字段模型 + `detectRssSource`/`compileRssSource`；
`parser/rss-xml.ts` = RssParserDefault 移植（图片四级优先 thumbnail>enclosure>描述首图>正文首图、
pubDate 只取直接 TEXT 嵌套跳过、CDATA 剥壳）；`parser/html-text.ts` HTML→段落/抠图/URL 模板；
`engine.ts` 五动作）。detect 判别 = RSS 特征字段并集（语料 330 个实测 0 个有 sourceKind）。
facade：`ImportFormat` + `looksRss` + name 链补 `sourceName`；hub 注册 RssEngine；server 依赖接线。

验证：单测 **15/15**（含 330 语料源 detect+compile 全量实测，覆盖率断言 ≥95%）· facade **66/66** ·
server **71/71** · 端到端冒烟 **15/15**（本地 mock feed + 真 hub：detect 归属 / category / detail→chapters /
content 内嵌正文与实体解码 / 图片型 type=1 / home 分类 / 无 searchUrl 显式报错）。
typecheck 全仓 0 错。**能力门控**：webView 型与 ruleArticles/ruleContent 型一律 `UNSUPPORTED_ACTION`
显式报错（绝不静默跑错）；**剩余批次**：RssParserByRule（236/330 源需要）、searchUrl、订阅 UI。

### 二、`#303` 登记 + `D9`（存源归一，用户 Ask 引出）

用户问「源怎么存」⇒ 盘点出**发布态真缺口**：`main.js` 打包态不设 `YUEDU_DATA_DIR`/`YUEDU_KV_FILE`/
`YUEDU_IMPORTED_FILE` ⇒ portable 态 `DATA_DIR` 落临时解压目录 ⇒ 用户源/书架 DB/kv **随删随走**
（cookies.json 已进 userData 是 `#209` 修的，其余没跟上）。登记 `#303`，修法挂 `D9`（A=DATA_DIR→userData
+ 界面源统一 overlay + 485 文件源=批量工作集；B=全迁单文件）。

现状盘点（答用户）：三种存源形态——① 文件源一源一 json（`data/sources/book-482/` 485 个 +
`apps/server/sources/cms/`，由 `YUEDU_BOOK_DIR`/`YUEDU_CMS_DIR` 指）；② 界面导入/新建/开关/墓碑 =
`data/imported-sources.json` 覆盖层单文件（148 源 + 14 墓碑，4.3MB）；③ 缺省回落**语料目录**
`tests/fixtures/sources/book`（502 个）——**源目录与数据目录是两套变量**（今晚 #302 排障刚踩过）。
语料 RSS 331 个在 `tests/fixtures/sources/rss`。

### 三、工程杂项

- **release 归并**：`release2/`（308MB）与 `release/win-unpacked*`（中间产物）已清；`app.asar` 被系统
  锁死的残余（`release/win-unpacked`、`win-unpacked.tmp`、`release2` 空壳）**重启电脑后可删**。
  正确输出目录 = `apps/desktop/release`（package.json `build.directories.output`）。
- pnpm 新包链接坑复现：新建 workspace 包后 `pnpm install` 报 Already up to date 但链接是空目录 ——
  清状态文件 + `--ignore-scripts`（esbuild postinstall 同步 spawn 本机 EBUSY 必失败）重链；仍缺的
  用 `New-Item -ItemType Junction` 手动补。
