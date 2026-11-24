# Legado 手机端备份 / 恢复互通方案

> 日期：2026-11-24
> 范围：**只读比对与方案**。本文不改代码、不动 `data/`、不重启 3000、不提交。
> 上游依据：本机 `F:\legado`（Kotlin Android 版，`app/src/main/java/io/legado/app/...`）。
> 本仓依据：`F:\yuedu_PC`（以文中 `文件:行` 为准）。

---

## 0. 结论速览

| 问题 | 结论 |
|---|---|
| 手机端备份 zip 能不能直接读？ | **能**。zip 内是「一实体一 JSON」，UTF-8、pretty-print、null 字段省略；**没有 manifest、没有版本字段**（`Backup.kt:51-97`）。 |
| 能不能生成一份手机端能恢复的 zip？ | **能，但只对「字典型」数据无损**：书源/RSS/订阅/替换/字典/高亮规则/TTS/书签/划线。 |
| 书架与进度能不能双向？ | **有条件能**：仅限「网络书 + 源仍存在」的书。本仓 `bookUrl` 是 `源ID\0详情URL` 的转义串（`user-map.ts:58-65`），可由手机 `bookshelf.json` 的 `origin + bookUrl` **确定性重建**；本地书、影视书（`vod:`）**做不了**。 |
| 哪些注定做不了？ | 手机本地书（`bookUrl` = 手机绝对路径，`LocalBook.kt:324`）、手机封面/背景图、书籍备忘 `bookMemo.json`（本仓无表）、RSS 收藏与已读（本仓未落库）、阅读页布局 `readConfig.json`/`themeConfig.json`（Android 主题资源）、阅读统计（本仓 `read_session` 是另一套口径）、音频缓存（可再生，不该进备份）。 |
| 最大的坑 | **同名同作者唯一索引**：两端 `books` 都有 `(name, author)` 唯一索引，且恢复是 REPLACE 语义 ⇒ 同一本书 `bookUrl` 不同时会**先删旧行再插新行**，旧行的进度随之消失（`BookDao.kt:220-232`、本仓 `sqlite.ts:258-262`）。本仓现有导入只处理主键冲突，撞唯一索引会整批抛错（`sqlite.ts:1100-1115`），必须先补预检。 |
| 需要拍板 | 见 §3.6（7 条）。最高风险 = **书架/进度是否纳入互通**、**唯一索引冲突策略**。 |

---

## 1. Legado 侧的真实格式与行为

### 1.1 zip 内部结构

备份根目录 = `filesDir/backup`（`Backup.kt:112-114`），最终打成 `backup{yyyy-MM-dd}[-设备名].zip`（`Backup.kt:119-128`），**zip 本身不加密**，只有三个敏感条目单独 AES（§1.6）。

条目由勾选项拼出（`Backup.kt:51-97`），实际写盘 `Backup.kt:262-314`：

| zip 条目 | 内容 | 实体 / 注解 | 写盘位置 |
|---|---|---|---|
| `bookshelf.json` | 书架（含阅读进度、`readConfig`） | `Book`，主键 `bookUrl` | `Backup.kt:265-275` |
| `bookGroup.json` | 分组 | `BookGroup`，主键 `groupId` | `Backup.kt:285` |
| `bookMemo.json` | 书籍备忘（整本书一条文本） | `BookMemo`，主键 `bookUrl` | `Backup.kt:276` |
| `bookmark.json` | 书签 | `Bookmark`，主键 `time` | `Backup.kt:277` |
| `highlight.json` | 划线/笔记 | `BookHighlight`，主键 `time` | `Backup.kt:278` |
| `highlightRule.json` | 自动高亮规则 | `HighlightRule`，主键 `id`（自增）+ `uuid` 唯一 | `Backup.kt:279-284` |
| `bookSource.json` | 书源 | `BookSource`，主键 `bookSourceUrl` | `Backup.kt:286` |
| `directLinkUpload.json` | 直链上传规则 | `DirectLinkUpload` | `Backup.kt:78` |
| `rssSources.json` | 订阅源 | `RssSource`，主键 `sourceUrl` | `Backup.kt:287` |
| `rssStar.json` | 订阅收藏（单篇文章） | `RssStar` | `Backup.kt:288` |
| `sourceSub.json` | 规则订阅（书源订阅链接） | `RuleSub`，主键 `id`（自增） | `Backup.kt:301` |
| `replaceRule.json` | 替换净化规则（含 `previewText` 样本） | `ReplaceRule`，主键 `id`（自增） | `Backup.kt:289-293` |
| `txtTocRule.json` | TXT 目录规则 | `TxtTocRule` | `Backup.kt:302` |
| `httpTTS.json` | TTS 引擎（HTTP） | `HttpTTS`，主键 `id`（自增） | `Backup.kt:303` |
| `keyboardAssists.json` | 键盘辅助方案 | `KeyboardAssist` | `Backup.kt:304` |
| `dictRule.json` | 字典规则 | `DictRule`，主键 `name` | `Backup.kt:305` |
| `autoTask.json` | 自动任务 | `AutoTaskRule` | `Backup.kt:306` |
| `servers.json` | WebDAV / 书源服务器配置 | `Server` | `Backup.kt:311-330`（AES） |
| `readRecord.json` | 阅读记录（每设备每书一行） | `ReadRecord`，主键 `(deviceId, bookName, author)` | `Backup.kt:296-299` |
| `searchHistory.json` | 搜索历史 | `SearchKeyword`，主键 `word` | `Backup.kt:300` |
| `coverRule.json` | 封面规则 | `BookCover` | `Backup.kt:79` |
| `config.xml` / `videoConfig.xml` | App 偏好（SharedPreferences XML） | `PreferenceSnapshot` | `Backup.kt:88-93` |
| `readConfig.json` / `shareReadConfig.json` | 阅读界面样式（`readConfig.json` 是 10 套命名样式的数组；`shareReadConfig.json` 是单个对象） | `ReadBookConfig` | `Backup.kt:89-90` |
| `themeConfig.json` | 主题 | `ThemeConfig` | `Backup.kt:91` |
| `cookies.json` | 持久 Cookie | `Cookie`（AES） | `Backup.kt:62-63` |
| `runtimeSourceCache.json` | 源变量缓存 | `Cache`（AES） | `Backup.kt:65-66` |
| `covers/` `bg/` `readRecordCovers/` | 封面 / 背景 / 阅读记录封面文件 | 图片文件，非 JSON | `BackupMedia` + `Backup.kt:246-256` |

**关键回答：没有版本字段、没有 manifest、没有校验文件。** 恢复端只能靠「文件是否存在」判断这项有没有备；缺文件 = 跳过（`Restore.kt:263-467`）。

**「没这个文件」有两种含义，必须分开**（`Backup.kt:472-490`）：
- `bookmark.json` / `highlight.json` / 绝大多数实体用默认 `writeEmpty = false` ⇒ **列表为空就不写文件**，所以「没有该文件」通常表示**空数据**，不是「没勾选」。
- `bookMemo.json` / `highlightRule.json` 显式传 `writeEmpty = true` ⇒ 即使为空也写 `[]`。
- `servers.json` 无条件写（空列表也会写成一段 AES 密文，实测 24 字节）。


### 1.2 序列化与编码

- JSON 用 GSON，**开启了 `setPrettyPrinting()`**（`utils/GsonExtensions.kt:32-62`）⇒ 手机端 zip 里是带缩进的多行 JSON，不是紧凑格式。
- **没有 `serializeNulls`** ⇒ null 字段**整个不出现**。所以解析端必须把所有字段当「可缺省」。
- JSON 文件按 **UTF-8** 写入（`Backup.kt:472-490` 的 `writeListToJson` 用 `OutputStreamWriter`）；zip 条目名同样按 UTF-8（Java `ZipOutputStream` 缺省）。
- 字段名 = Kotlin 属性名，**不是数据库列名**。典型：`HighlightRule` / `ReplaceRule` 的排序字段列名是 `sortOrder`，但 JSON 键是 **`order`**（`ReplaceRule.kt:63-64`、`HighlightRule.kt:34-35`）。
- `Book.readConfig` 在备份 JSON 里是 **嵌套对象**（`data class ReadConfig`，21 个字段，`Book.kt:507-529`）；Room 的 TypeConverter（`Book.kt:532-536`）只影响数据库列，不影响 GSON 备份格式。同理 `BookHighlight.style`、`HighlightRule.style` 是 **JSON 字符串**（因为字段类型本身是 String），不要与 `readConfig` 混淆。

### 1.3 恢复口径（逐实体）

恢复入口 `Restore.restore()`（`Restore.kt:225-467`），**全程没有「整包事务」**：逐文件、逐实体写库，中途失败会留下半恢复状态。

| 文件 | 去重键 | 冲突行为 | 是否删旧数据 |
|---|---|---|---|
| `bookshelf.json` | `bookUrl`（主键）+ `(name, author)` 唯一索引 | 已存在同 `bookUrl` ⇒ `update`；update 撞约束则 `insert`（REPLACE）；不存在 ⇒ 收集后批量 `insert`（REPLACE）（`Restore.kt:281-302`） | **不删**（但 REPLACE 会因唯一索引删掉同名同作者的另一条 `bookUrl` 行 —— `BookDao.kt:228-232` 的注释已明说） |
| `bookMemo.json` | `bookUrl` | `restore()` 覆盖，且只恢复「本次书架里出现过」的 `bookUrl`（`Restore.kt:304-306`） | 不删 |
| `bookmark.json` | `time` | `insert` = REPLACE（`Restore.kt:307-309`） | 不删 |
| `highlight.json` | `time` | REPLACE；异常被 catch，不中断整体（`Restore.kt:310-318`） | 不删 |
| `highlightRule.json` | `id` / `uuid` | **`replaceAll`：先清空整表再写**（`Restore.kt:319-325`） | **会删**（这是唯一「整表替换」的实体） |
| `bookGroup.json` | `groupId` | REPLACE（`Restore.kt:326-333`） | 不删 |
| `bookSource.json` / `rssSources.json` / `rssStar.json` / `sourceSub.json` | 各自主键 | REPLACE（`Restore.kt:334-358`） | 不删 |
| `replaceRule.json` | `id`（自增） | REPLACE + 同步 preview 样本（`Restore.kt:349-352`） | 不删；但**自增 id 撞本地无关规则时会覆盖那条规则** |
| `searchHistory.json` / `txtTocRule.json` / `httpTTS.json` / `dictRule.json` | 各自主键 | REPLACE（`Restore.kt:353-367`） | 不删 |
| `keyboardAssists.json` | 无稳定键 | **`deleteAll()` 后整表插入**（`Restore.kt:368-371`） | **会删** |
| `readRecord.json` | `(deviceId, bookName, author)` | 见下 | 不删 |
| `servers.json` | `id` | 解密后 REPLACE（`Restore.kt:392-404`） | 不删 |
| `cookies.json` | `url` | `insert` 或写 CookieStore（`Restore.kt:405-411`） | 不删 |
| `runtimeSourceCache.json` | `key` | REPLACE，保留本机独有的条目（`Restore.kt:412-416`） | 不删 |
| `config.xml` | 键 | 逐键写入，跳过 `RestoreIgnore` 名单（`Restore.kt:469-525`） | 不删键，只改白名单内键 |
| `readConfig.json` / `shareReadConfig.json` / `themeConfig.json` / `coverRule.json` | 整文件 | **删旧文件 → 复制新文件 → 重载**（`Restore.kt:425-467`） | **会删旧文件** |

`readRecord.json` 的合并函数 `mergeRestoredReadRecord`（`ReadRecordMerge.kt:3-21`）：

```
key 不完全一致 → 直接用 incoming
key 一致：
  lastRead      = max(本机, 备份)
  章节标题/索引/位置 = 取 lastRead 较晚的那条（较晚那条 index<0 且无标题时回退另一条）
  readTime      = 若「备份里的 deviceId == 本机 androidId」→ max；否则 → incoming 覆盖
  coverUrl/resolvedAuthor → 非空优先
```

⇒ **跨设备恢复时，`readTime` 是「以备份为准」而不是累加**。旧备份（无 `deviceId`）会被补成当前 `androidId`，因而走 `max` 分支（`Restore.kt:372-383`）。

### 1.4 恢复时对未知字段 / 版本差异的态度

- **未知 JSON 字段**：GSON 默认忽略，不报错。
- **未知 zip 条目**：根本不读，忽略。
- **缺失 JSON 文件**：整项跳过（`fileToListT` 返回 null）。
- **字段缺省**：Kotlin 构造器默认值兜底（例如 `Book.type` 缺省 8、`Book.canUpdate` 缺省 true）。
- **旧版书源格式**：若 `bookSource.json` 不是数组（老版本是「对象 map」），恢复端会回退到 `ImportOldData.importOldSource()`（`Restore.kt:336-342`）⇒ 本仓若要兼容「很老的手机备份」，这条也要实现或明确拒绝。
- **旧版高亮样式**：手机自己恢复时也要先跑 `applyLegacyHighlightStyles()`（`Restore.kt:310-314`）把老格式转成新格式 ⇒ 说明 `style` 结构确实随版本变过，本仓不能只实现一版换算。
- **版本不同的备份**：没有版本号可判，**只能靠「字段是否出现」**。例如本机 `F:\legado` 这一版的 `Book.ReadConfig` 已是 **21 个字段**（新增 `reverseTocDisplay`、`paragraphAnchor`，`Book.kt:507-530`），旧备份没有这两个字段，按默认值 `false`/`null` 恢复 ⇒ 会静默重置。
- 注意：`AppConfig` 里另有一份 `restoreIgnore.json`（`BackupConfig.kt:16-28`），决定 `config.xml` 里**哪些键不恢复**（阅读配置、主题、封面配置、本地书开关、Cookie 开关、源变量开关……见 `BackupConfig.kt:76-112`）。这是「用户端设置」，不在备份包内。

### 1.5 勾选项与「成组」关系

12 个勾选键（`BackupConfig.kt:30-43, 45-57`）：

| 勾选键 | 覆盖条目 | 默认 |
|---|---|---|
| `backupBookshelf` | `bookshelf/bookGroup/bookMemo` | 开 |
| `backupAnnotations` | `bookmark/highlight/highlightRule` | 开 |
| `backupSources` | `bookSource/rssSources/rssStar/sourceSub` | 开 |
| `backupRules` | `replaceRule/txtTocRule/httpTTS/keyboardAssists/dictRule/autoTask/servers/coverRule/readConfig/shareReadConfig(部分)` | 开 |
| `backupHistory` | `readRecord/searchHistory` | 开 |
| `backupReadRecordCovers` | `readRecordCovers/` | **关**（`contentIsEnabled` 走 `ignoreConfig==false`，`BackupConfig.kt:216-227`） |
| `backupSettings` | `config.xml/videoConfig.xml/readConfig.json/themeConfig.json` | 开 |
| `backupPersistedCovers` / `backupOtherCovers` / `backupBackgrounds` | 图片文件 | 开（但依赖封面里有文件） |
| `backupCookies` | `cookies.json`（需口令） | **关** |
| `backupSourceVariables` | `runtimeSourceCache.json`（需口令） | **关** |

成组依赖（读代码可确认，不是猜）：
- `readRecordCovers` 只有在 `backupHistory` 也勾了时才生效（`Backup.kt:294-295`）。
- `bookMemo.json` 虽在 `bookshelf` 组，但恢复时要按 `bookshelf` 里的 `bookUrl` 过滤（`Restore.kt:304-306`）⇒ **只恢复备忘不恢复书架 = 备忘一条都不落**。
- 阅读记录封面、`covers/` 里的文件都靠「路径字符串 + 同名文件」配对，缺文件不影响 JSON 恢复，只是图裂。

### 1.6 敏感条目加密

- 口令 = `LocalConfig.password`（`Restore.kt:226`），算法 `BackupAES`；本仓已逐字节对齐移植在 `apps/server/src/backup-aes.ts`（见 `backup-build.ts:14`）。
- `cookies.json` / `runtimeSourceCache.json`：**口令为空时直接抛错**，不静默跳过（`Restore.kt:231-262`）。
- `runtimeSourceCache.json` 兼容「明文 JSON 数组」（`isJsonArray` 分支，`Restore.kt:252-258`）。
- `servers.json` 也尝试解密，失败则按明文数组读（`Restore.kt:392-404`）。
- 加密的是**每个条目文本**，不是 zip 整体。

### 1.7 明确「不确定」的地方

1. **WebDAV 服务器密码**在 `config.xml` 里也是密文（`Restore.kt:499-511`），解密失败且有旧值时保留旧值。具体算法与 `BackupAES` 是否一致 **未在本次只读核对中确认**。
2. 手机端阅读记录页「多设备 `readTime` 是否求和展示」——`ReadRecord.kt:122-136` 有聚合分隔符 `AGGREGATE_SEPARATOR` 与 `authors:` 前缀，说明确有跨设备聚合，但**具体展示口径未逐行核对**。
3. `Book.readConfig` 里 `paragraphAnchor`（段落锚点，`Book.kt:529`）的 JSON 结构 **未展开**，本仓无对应字段。
4. 手机端对 `bookshelf.json` 中「`bookUrl` 是相对/特殊 scheme」的容错 **未确认**（例如 `content://` 本地书）。
5. 未找到「备份格式版本」相关代码 ⇒ 认定无版本字段（可能只是这一版没有）。

---

## 2. 本仓现状

### 2.1 存储与主键（`packages/core/src/user-store/sqlite.ts`）

| 表 | 主键 / 唯一键 | 说明 | 行号 |
|---|---|---|---|
| `books` | `bookUrl`；`UNIQUE(name, author) WHERE NOT(name='' AND author='')` | **列名与 Legado `Book` 几乎 1:1**，另有 4 个扩展列 `payload/readStyle/progressSec/durationSec` | `207-262` |
| `book_tombstones` | `bookUrl` | 本仓独有的删除同步 | `267-270` |
| `chapters` | `(url, bookUrl)`；`UNIQUE(bookUrl, index)` | 目录缓存，随书级联删 | `272-294` |
| `bookmarks` | `time` | 8 字段，与上游同名同义 | `296-306` |
| `highlights` | `time` | 13 字段，`style` 是 JSON 串 | `308-323` |
| `dict_rules` | `name` | 5 字段 | `326-332` |
| `replace_rules` | `id`（自增） | 列名 `order`（≡ 上游 `sortOrder`） | `334-349` |
| `highlightRules` | `id`（自增）+ `UNIQUE(uuid)` | 12 列，**缺上游新增的 `group`** | `354-368` |
| `book_groups` | `groupId` | 8 字段同名 | `370-379` |
| `read_records` | **`(deviceId, bookName)`** | 只有 5 字段；**上游主键是 3 列（含 `author`）** | `381-388` |
| `read_session` / `book_read_stat` / `user_read_stat` | 各自 | 本仓独有统计（P1），上游无对应 | `393-452` |
| `prefs` | 单行 JSON | 全局阅读偏好（`GlobalReaderPrefs`，90+ 字段） | 见 `emptyGlobalReaderPrefs` |

`prefs` 是「整体一份 JSON」，与上游「`config.xml` + `readConfig.json` + `themeConfig.json` 三套」**结构完全不同** ⇒ 只能做白名单映射（§3.2-I）。

### 2.2 既有导入 / 导出能力

| 能力 | 形态 | 位置 |
|---|---|---|
| **快照导出** `/api/user/snapshot` | 单份 JSON，字段 `version/exportedAt/books/chapters/bookmarks/highlights/replaceRules/highlightRules/dictRules/bookGroups/readRecords/prefs` | `apps/server/src/user-snapshot.ts:17-34` |
| **快照合并导入** `importSnapshot()` | 默认「只补新增」；`overwrite` 时「主键冲突以快照为准」；**永不删除**；逐实体规则见文件头表格 | `packages/core/src/user-store/import.ts:10-35, 114-131` |
| **整库备份 zip** | 单条目 `yuedu-snapshot.json` + 可选 `cookies.json` / `runtimeSourceCache.json`（AES，沿用上游文件名） | `apps/server/src/backup-build.ts:16-40, 182-184, 250-330` |
| **备份勾选项** | 8 项：`bookshelf/annotations/rules/history/settings/chapters/cookies/sourceVariables`；**明确不做**书源与封面 | `backup-build.ts:83-122` |
| **备份恢复** | **只能从 WebDAV 列表里选文件**（`/api/webdav/restore`），**没有本地文件上传** | `apps/server/src/index.ts:5154-5243` |
| **书源 / RSS / CMS 源导出** `/api/sources/export` | 直接输出 `raw` 数组 —— **已经是 Legado 导入格式** | `apps/server/src/index.ts:4933-4947` |
| **源导入** | 识别 `legado` / `rss` / `maccms` 三类（`sources.kind`） | `packages/core/src/source-store/sqlite.ts:142-176` |
| **TTS 引擎** | `data/tts-engines.json`，字段与上游 `HttpTTS` **同名且是超集**（多了 `method/body/headers/timeoutMs/secondary`） | `packages/core/src/tts/types.ts:1-14, 100-145` |
| **本地书** | 文件在 `<DATA_DIR>/local-books`，`payload = {"fileName":...}`，`bookUrl = encodeItemKey("loc_book\0{fileName}")` | `apps/server/src/local-book-file.ts:76-142`；`user-data.ts:61-75` |
| **音频缓存** | `<DATA_DIR>/audio-cache/<md5_16(bookUrl)>/<md5_16(稳定章节URL)>.<ext>` + `index.json`（非权威） | `apps/server/src/audio-cache.ts:10-28` |
| **搜索历史** | **只在浏览器 localStorage**（`SourceSearchDialog.vue:63`），服务端不持有 | 同左 |

### 2.3 与 Legado 的字段差异（会导致静默丢失的点）

1. **`bookUrl` 口径不同**：上游是详情页 URL；本仓是 `encodeItemKey(源ID + "\0" + id)`，`\0 → %00`、`% → %25`（`user-map.ts:28-65`、`reader.ts:271-285`）。→ 所有以 `bookUrl` 为键的数据（书架进度、`BookHighlight.bookUrl`）**不能直接对拷**，但可确定性互转（§3.2-B）。
2. **`read_records` 主键少了 `author`**（上游 3 列，本仓 2 列）⇒ 同名不同作者的书会并成一行。
3. **`HighlightRule` 少 `group` 字段**（上游 `HighlightRule.kt:37-38`）。
4. **`BookReadConfig` 少 2 个字段**：`reverseTocDisplay`、`paragraphAnchor`（上游 `Book.kt:507-530`，共 21 个；本仓 `user-data.ts:167-206` 是 19 个）。
5. **高亮样式 `style` 的颜色格式不同**：上游是 ARGB **整数**（`HighlightStyle.fill: Int`），本仓用 **CSS 颜色串**，且 `fontPath` 改名 `fontFamily`（`apps/web/src/utils/highlight-style.ts:19-31`）⇒ 必须转换，不能直传。
6. **`prefs` 结构不同**（§2.1 末，§3.2-I）。
7. **阅读进度只持久化到章**：本仓写书架时 `durChapterPos` 恒为 0（`user-map.ts:144, 195`），章内位置靠阅读器运行时；上游两者都持久化 ⇒ 互通过程中「章内位置」会退化为章首。

### 2.4 本仓独有、Legado 装不下的数据

| 数据 | 依据 |
|---|---|
| `books.payload`（引擎上下文，含 `bookUrl`/`vodId`） | `user-data.ts:307-319` |
| `books.readStyle`（逐书样式覆盖） | `user-data.ts:320-341` |
| `books.progressSec/durationSec`（影视播放进度） | `user-data.ts:342-...`、`sqlite.ts:253-256` |
| `book_tombstones`（跨端删除） | `sqlite.ts:264-270` |
| `read_session` / `book_read_stat` / `user_read_stat`（统计 P1/P2） | `sqlite.ts:390-435`、`user-data.ts:1115-1121` |
| CMS 影视源（`sources.kind='maccms'`） | `source-store/sqlite.ts:146` |
| 音频缓存（2GB 级、可再生） | `audio-cache.ts:1-34` |
| 桌面端窗口/浮窗偏好、`float-geometry.json` | `apps/desktop/**` |
| 搜索历史（仅 localStorage） | `SourceSearchDialog.vue:63` |

---

## 3. 互通方案

### 3.1 文件级对照（手机 zip ↔ 本仓）

| Legado 条目 | 本仓对应 | 结论 | 降级表现 |
|---|---|---|---|
| `bookshelf.json` | `books` | **需转换**（`bookUrl` 重建；本地/影视书排除） | 源缺失的书能入库但打不开（提示「源不存在，请先导入书源」）；本地书跳过并计数 |
| `bookGroup.json` | `book_groups` | **无损** | `cover` 是手机图片路径 → 置空 |
| `bookMemo.json` | 无 | **做不了** | 计入「未导入 N 条」，可在报告里列出书名 |
| `bookmark.json` | `bookmarks` | **无损** | — |
| `highlight.json` | `highlights` | **需转换**（`style` 颜色；`bookUrl` 若存在需重建） | 样式转不了时退化为默认底色 + 保留笔记/正文 |
| `highlightRule.json` | `highlightRules` | **需转换**（`style`；补 `uuid`；`group` 丢弃） | — |
| `replaceRule.json` | `replace_rules` | **无损**（`id` 原样写，注意 id 撞车） | — |
| `dictRule.json` | `dict_rules` | **无损** | — |
| `httpTTS.json` | `data/tts-engines.json` | **需转换**（`id:number → string`；本仓开关默认关） | 引擎入库但「未启用」 |
| `bookSource.json` | `sources(kind=legado)` | **无损**（本身就是同一套 JSON） | — |
| `rssSources.json` | `sources(kind=rss)` | **无损** | — |
| `sourceSub.json` | `sources`（订阅链接） | **做不了/需确认**（本仓 `source-subscriptions.ts` 只落订阅本身，不等价 `RuleSub` 的 `autoUpdate/js/showRule`） | 只保留 name+url |
| `rssStar.json` | 无 | **做不了**（本仓 RSS 收藏未落库） | 计入未导入 |
| `readRecord.json` | `read_records` | **需转换**（主键少 `author`；`deviceId` 归一） | 同名不同作者会合并；`readTime` 按策略（§3.6-D5） |
| `searchHistory.json` | 无服务端存储 | **做不了** | 计入未导入 |
| `txtTocRule.json` | 内置常量（不可编辑） | **做不了** | 忽略，报告里说明 |
| `keyboardAssists.json` / `autoTask.json` / `coverRule.json` | 无 | **做不了** | 忽略 |
| `servers.json` | `data/webdav.json` | **做不了**（结构不同，且密码加密口径未确认） | 忽略；用户在本仓自行配 WebDAV |
| `config.xml` / `videoConfig.xml` / `readConfig.json` / `shareReadConfig.json` / `themeConfig.json` | `prefs` 单行 JSON | **需转换（子集）** | 只映射字号/行距/字体/翻页/主题等白名单；未映射键在报告里列出 |
| `cookies.json` | `hub.exportSourceCookies()`（`sourceId → cookie 串`） | **需转换**（键是 URL 不是 sourceId） | 匹配不到源的 Cookie 丢弃 |
| `runtimeSourceCache.json` | 源变量（`cache` 表 / 源变量 KV） | **需转换**（key 形态不同） | 匹配不到源则丢弃 |
| `covers/` `bg/` `readRecordCovers/` | 无本地封面文件 | **做不了** | 忽略（本仓封面走远端 URL） |

### 3.2 字段级对照（关键实体）

> 标注：**无** = 同名同义直接搬；**转** = 需转换；**弃** = 装不下/丢弃；**扩** = 本仓扩展（导出手机时丢弃）。

**A. `bookshelf.json` → `books`**（上游 `Book.kt:43-130`，本仓 `sqlite.ts:208-257`）

| Legado 字段 | 本仓 | 判定 |
|---|---|---|
| `bookUrl` | `bookUrl` | **转**：导入 = `encodeItemKey(origin + "\0" + bookUrl)`（仅当 `origin != loc_book` 且 `bookUrl` 是 URL）；导出 = `decodeItemKey` 后 `split("\0")[1]` |
| `tocUrl` `origin` `originName` `name` `author` `kind` `customTag` `coverUrl` `customCoverUrl` `intro` `customIntro` `charset` `type` `group` `latestChapterTitle` `latestChapterTime` `lastCheckTime` `lastCheckCount` `totalChapterNum` `durChapterTitle` `durChapterIndex` `durVolumeIndex` `chapterInVolumeIndex` `durChapterPos` `durChapterTime` `wordCount` `canUpdate` `order` `originOrder` `variable` `syncTime` `persistedCoverUrl` | 同名列 | **无** |
| `readConfig`（**嵌套对象**，21 字段） | `readConfig`（JSON 串，19 字段） | **转**：需序列化成字符串入库；`reverseTocDisplay`、`paragraphAnchor` **弃**；其余原样 |
| `type` 位掩码 / `group` 位掩码 | 同语义位掩码 | **无**（`BookType` 常量完全一致：text=8/audio=32/local=256/notShelf=512，`user-data.ts:33-52`） |
| —— | `payload` `readStyle` `progressSec` `durationSec` | **扩**（导出丢弃；`payload.bookUrl` 仅用于构造 `bookUrl`） |

**B. `bookUrl` 互转的唯一规则**（方案的基石）

```
手机 → 本仓：bookUrl = encodeItemKey(`${origin}\u0000${bookUrl}`)
本仓 → 手机：const k = decodeItemKey(bookUrl).split('\u0000');
            origin = k[0];  id = k.slice(1).join('\u0000');
            可导出 ⇔ origin !== 'loc_book' && id 不是 `vod:` 前缀 && id 是 http(s) URL
```
依据：`reader.ts:271-285`（`itemKey` 优先级）、`user-map.ts:58-65`（转义可逆）、`user-data.ts:61-75`（本地书标志）。

**C. `bookGroup.json`**：8 字段逐一相同（`BookGroup.kt:16-29`）⇒ **无**，仅 `cover`（手机路径）**弃**；实测 7 键（`cover` 全为 null 时 GSON 省略）。

**D. `bookmark.json`**：8 字段完全一致（`Bookmark.kt:15-23`）⇒ **无**，主键 `time` 一致。风险：同毫秒碰撞 → REPLACE 覆盖（§3.3-③）。

**E. `highlight.json`**：13 字段一致；**只有 `style` 需转**（ARGB int → `#RRGGBBAA`，`fontPath` → `fontFamily`），`layoutTitleLength` 的 `-1` 哨兵两端一致（`BookHighlight.kt:32-33`）。

**F. `highlightRule.json`**：`id/uuid/name/pattern/isRegex/scope/isEnabled/style/order/timeoutMillisecond/applyToTitle/applyToBody` 都对得上；`style` 转；`group` **弃**；`id` 导出时建议重编号（`Int.MIN_VALUE` 哨兵冲突）。

**G. `replaceRule.json`**：15 字段一致（含 `order` / `sortOrder` 列名差异，JSON 键都是 `order`）⇒ **无**；`previewText` 是手机端预览样本，**弃**。

**H. `httpTTS.json`**：`name/url/contentType/pauseDuration/concurrentRate/loginUrl/loginUi/header/jsLib/enabledCookieJar/loginCheckJs` ⇒ **无**；`id`（Long）→ 本仓 string id **转**；`lastUpdateTime` ↔ `updatedAt` **转**；`method/body/headers/timeoutMs/secondary` 是本仓扩展（导出丢弃，手机按 `url` 的尾选项语法自洽）。

**I. `config.xml` → `prefs`（只做白名单子集）**

| 手机键 | 本仓 `prefs` | 判定 |
|---|---|---|
| `readStyleSelect` 指向的 **`readConfig.json` 那一套**（实测 10 套 × 76 键）里的 `textSize/lineSpacingExtra/textFont/textBold/paragraphIndent/paragraphSpacing/pageAnim/…` | `fontSize/lineHeight/fontFamily/fontWeight/...` | **转**：字号×比例这类换算要逐项定标；`config.xml` **没有**字号/行距键，别从那里取 |
| `readStyleSelect` + `readConfig.json` 的 10 套命名样式 | `readStylePresets` | **转（风险最高）**：上游「命名样式引用」和本仓「样式值 + 覆盖」不是同一模型（`user-data.ts:320-341`） |
| `themeMode`/`themeConfig.json` | 本仓 `uiTheme` | **弃**（Android 主题资源、壁纸主题无对应） |
| `bookshelfLayout`/`showRss`/`threadCount`/`defaultCover*`/`backupPath`/`webDav*` | — | **弃**（本仓不适用，或属于设备本地配置） |

### 3.3 双向兼容的风险与对策

| # | 风险 | 后果 | 对策 |
|---|---|---|---|
| ① | **`(name, author)` 唯一索引** | 上游恢复用 REPLACE ⇒ **删旧行再插新行**，旧行进度/书签归属随之丢失（`BookDao.kt:220-232`）；本仓用 `ON CONFLICT(bookUrl) DO UPDATE`（`sqlite.ts:491-499`）⇒ 撞唯一索引会**整批抛错**、恢复中断（`sqlite.ts:1100-1115`） | 导入前先按 `(name, author)` 预检：命中且 `bookUrl` 不同 ⇒ 按用户策略（跳过 / 认领为已有 `bookUrl` / 覆盖）。**不要**依赖 `ON CONFLICT(bookUrl)` 兜住唯一索引冲突 |
| ② | **`bookUrl` 对不上** | 书架「重复成两本」或进度不生效 | 只走 §3.2-B 的确定性映射；映射失败（非 URL / 本地书 / 影视）一律排除并在预览里列清单 |
| ③ | **书签/划线主键 `time` 碰撞** | REPLACE 静默覆盖另一条 | 导入时若 `time` 已存在且内容不同 ⇒ 改 `time = max(time)+1` 后插入（不改内容语义，只让两条共存） |
| ④ | **进度冲突**（本机读得更远 vs 备份更晚） | 回跳 | 上游对 `books` 是**直接 `update` 覆盖**、不比较时间（`Restore.kt:292-297`）；本仓建议改用 `durChapterTime` 较晚者胜，并在导入报告里列出被跳过的行 |
| ⑤ | **编码**：手机是 pretty JSON、null 省略、字段可能是数字/字符串混用（如 `wordCount` 是 String） | 解析失败/类型污染 | 复用本仓 `fill()` 白名单装配 + `numOf/strOf` 容错（`import.ts:93-107`）；解析层只认已知键，未知键丢弃 |
| ⑥ | **大文件与体积**：手机备份可能带 `covers/`（数百 MB）；本仓完整备份带目录可达几十 MB | 内存打爆 / 上传超时 | 解析用流式/逐条目读，逐条目限额（单条目 > 32MB 直接拒绝并提示）；本仓「Legado 兼容备份」**不导出图片、不导出目录** |
| ⑦ | **失败回滚**：上游逐条写、无整体事务 | 半恢复 | 本仓做成「**先全量解析进内存 → 一次性事务写入**」；写入失败整体回滚，并保留导入报告 |
| ⑧ | **`highlightRule` 整表替换语义** | 若照抄，会删掉本机自建规则 | 默认**不照抄**（只补/覆盖），另设「与手机一致：整表替换」显式开关（默认关）。上游行为见 `Restore.kt:319-325` |
| ⑨ | **自增 id 撞车**（`replaceRule` / `httpTTS` / `sourceSub`） | 覆盖本机无关规则 | 导入时若 id 已存在且内容不同 ⇒ 重新分配 id（`max(id)+1`），并保持导出侧可逆性（导出时用文件内自增序号） |
| ⑩ | **敏感条目口令** | 勾了 Cookie 却没口令 | 沿用上游：**前置校验、直接报错**（`backup-build.ts:259-272` 已有同款），不静默跳过 |

### 3.4 功能形态（设置 → 数据备份）

现状：`SettingsView.vue` 的「数据备份」分区（UI `SettingsView.vue:1887-1936`；逻辑 `SettingsView.vue:994-1241`）目前只有 **WebDAV 备份 / 恢复**（含「覆盖 / 合并」两种恢复方式）与 JSON 快照接口，**没有本地文件导入/导出入口**。勾选清单由 `/api/backup/options` 下发（`index.ts:5275`，唯一真相源）。

建议改为「**一个分区 + 两个模式 Tab**」：

```
设置 → 数据备份
┌ 模式 A：Legado 兼容备份 / 恢复   ← 与手机 App 互通
│   [导出为 Legado zip]   [从 Legado zip 恢复]
│   勾选：☑书架 ☑书签与划线 ☑替换规则 ☑字典 ☑高亮规则
│         ☑书源 ☑订阅源 ☑TTS 引擎 ☐阅读记录 ☐阅读设置 ☐Cookie ☐源变量
└ 模式 B：本项目完整备份 / 恢复   ← 含本仓独有数据
    [导出完整 zip]   [从完整 zip 恢复]
    勾选：☑书架与分组 ☑书签与标注 ☑规则与工具 ☑阅读记录 ☑阅读设置
          ☐书籍目录 ☐书源(CMS/RSS/Legado) ☐TTS 引擎 ☐本地书清单
          ☐源变量 ☐Cookie
```

**必须成组 / 互相依赖的勾选项**

| 组合 | 规则 | 理由 |
|---|---|---|
| 目录 → 书架 | 勾目录必须勾书架 | 已有校验（`backup-build.ts:169-175`） |
| 书签/划线 → 无 | 不依赖书架 | 键是 `(bookName, author, chapterIndex)`，书不在也能存 |
| 高亮规则 → 无 | 不依赖 | 全局规则 |
| 封面文件 → 书架 | 本仓不做封面文件，无此组合 | — |
| 书源 → 书架 | **建议**：勾书架时默认同时勾书源 | 否则导入的书全部「源缺失」打不开 |
| 源变量/Cookie → 口令 | 勾了就必须要口令 | 上游同款（`Restore.kt:231-251`） |
| TTS 引擎 → 无 | 不依赖 | — |
| 本地书清单 → 本地书文件 | 只导清单 = 恢复后书在、文件缺 | 完整模式里应当**默认不导出本地书**，或同时提供「打包正文文件」选项（大） |
| 阅读设置 | 建议独立、默认不勾 | 跨端映射是子集，误勾会覆盖本机样式 |

### 3.5 分阶段实施计划

| 阶段 | 内容 | 量级 | 风险 |
|---|---|---|---|
| **P0 取证与验证** | ①用真实手机备份样本（或按 §1 手工构造）跑「只读解析器」，输出差异报告；②**验证 §3.2-B 的 `bookUrl` 重建假设**：导入一份真实 `bookshelf.json`，确认本仓能打开同一本书、续读到同一章；③验证 `style` 颜色换算与手机端显示一致 | **S** | ★★★ **最高**（假设不成立 ⇒ 书架互通整条作废，只剩字典型数据） |
| **P1 读（导入 Legado 备份）** | `apps/server/src/legado-import.ts`：`readLegadoZip(bytes) → LegadoArchive`（纯函数，可单测）+ mappers；复用 `importSnapshot` 的合并语义；新增 `POST /api/backup/legado/import`（multipart）；界面加「从 Legado 备份恢复」+ 预览清单 + 导入报告 | **M** | 中（唯一索引预检是硬门槛） |
| **P2 写（导出 Legado 兼容备份）** | `legado-export.ts`：按勾选生成 12 类 JSON（pretty-print、UTF-8、空数组也写文件以表达「已勾选」）；不导出图片/目录；文件名 `backup{yyyy-MM-dd}.zip`；新增 `GET /api/backup/legado/export`；在真机导入验证 | **M** | 中高（手机端 REPLACE 语义会动用户手机数据，必须先在隔离环境验证） |
| **P3 完整备份补齐** | 模式 B 增加勾选项：书源（含 CMS）、TTS 引擎、本地书清单、搜索历史（需先把 localStorage 的搜索历史迁到服务端，或明确不备）；增加「本地文件导出/导入」入口（现在只有 WebDAV） | **M** | 低 |
| **P4 冲突交互与打磨** | 导入前冲突预览（同名同作者、书签同毫秒、规则 id 撞车），三种处置；进度冲突策略可选；报告可导出 | **M** | 中 |
| **P5（可选）回环自证** | 本仓 → zip → 本仓 的 round-trip 单测；手机 → 本仓 → 手机 的人工验收清单 | **S** | 低 |

**建议先做 P0，且只做 P0**：在 §3.2-B 被证实前不要动恢复管线。P0 的产物是一份「真实样本 + 字段差异报告」，可直接作为 P1 的测试基线。

### 3.6 需要用户拍板的决策点

1. **书架/进度是否纳入互通范围？**
   - 方案 A（推荐）：纳入，但仅「网络书 + 源已存在 + `bookUrl` 可重建」的书；其余排除并列表告知。
   - 方案 B：只互通字典型数据（书源/规则/书签/划线/TTS），书架与进度明确「不互通」。工作量最小、风险最低。
2. **同名同作者、不同 `bookUrl` 的冲突怎么处理？**（跳过 / 认领到本机已有书 / 以备份为准覆盖）
3. **`highlightRule` 是否提供「整表替换」模式？**（与手机一致，但会删本机规则；默认关）
4. **`read_records.readTime` 口径**：备份为本机设备 → 取 max；**备份为其他设备 → 覆盖还是累加**（上游是覆盖，`ReadRecordMerge.kt:14`）。本仓只有 `local` 一个设备位。
5. **阅读记录主键差异**：是否把本仓 `read_records` 主键扩成 `(deviceId, bookName, author)`（需要迁移，影响既有数据）。
6. **阅读设置是否纳入互通**：只映射白名单（字号/行距/字体/翻页），其余丢弃；还是完全不映射。
7. **完整备份（模式 B）是否包含本地书正文与音频缓存**：包含会让 zip 达到 GB 级；建议都不含（本地书只导清单，音频缓存明确“不备，可再生”）。

---

## 附录 A：依据索引（便于复核）

**上游（`F:\legado\app\src\main\java\io\legado\app\`）**

- `help/storage/Backup.kt:51-97` 条目清单；`:112-128` 路径与文件名；`:262-314` 写盘；`:472-490` JSON 写法
- `help/storage/BackupConfig.kt:30-43` 勾选键；`:45-57` 键数组；`:76-112` 忽略键；`:216-227` `contentIsEnabled`
- `help/storage/Restore.kt:225-467` 恢复主流程；`:264-303` 书架；`:307-333` 标注；`:349-371` 规则；`:372-391` 阅读记录；`:392-416` 敏感条目；`:443-467` 阅读配置；`:469-525` 偏好
- `data/entities/Book.kt:43-130` 字段；`:507-530` `ReadConfig`；`:532-536` TypeConverter
- `data/entities/ReadRecordMerge.kt:3-21` 合并规则
- `data/dao/BookDao.kt:220-232` REPLACE 与唯一索引注释
- `model/localBook/LocalBook.kt:324` 本地书 `bookUrl` = 文件绝对路径
- `utils/GsonExtensions.kt:32-62` pretty-print / 严格模式

**本仓（`F:\yuedu_PC`）**

- `packages/core/src/user-store/sqlite.ts:207-262` books DDL + 唯一索引；`:272-388` 其余表；`:491-499` upsert SQL；`:1100-1115` 批量写（无逐行容错）；`:1168-1206` upsert 入口
- `packages/core/src/user-store/import.ts:10-35` 合并语义表；`:93-107` `fill()` 白名单；`:114-131` 入口
- `packages/core/src/contract/user-data.ts:61-75` 本地书 payload；`:160-206` `BookReadConfig`；`:226-341` `ShelfBook`；`:586-648` 书签/高亮；`:670-712` 高亮规则；`:1090-1113` 阅读记录
- `packages/core/src/source-store/sqlite.ts:142-176` sources 表与唯一索引
- `packages/core/src/tts/types.ts:1-14, 100-145` TTS 契约
- `apps/server/src/user-snapshot.ts:17-34` 快照字段
- `apps/server/src/backup-build.ts:1-40` 设计理由；`:83-122` 勾选项与「不做」清单；`:150-176` 校验；`:182-184` 条目名；`:250-330` 打包
- `apps/server/src/backup-aes.ts` AES（与上游逐字节对齐）
- `apps/server/src/index.ts:4933-4947` 源导出（Legado 格式）；`:5154-5243` WebDAV 备份/恢复；`:5275` 备份勾选项
- `apps/server/src/audio-cache.ts:10-34` 音频缓存键与目录
- `apps/server/src/local-book-file.ts:76-142` 本地书文件
- `apps/web/src/stores/reader.ts:271-285` `itemKey`
- `apps/web/src/utils/user-map.ts:28-65` 主键转义；`:116-200` `bookUrl` 映射
- `apps/web/src/utils/highlight-style.ts:19-31` 高亮样式字段对照（ARGB ↔ CSS）
- `apps/web/src/views/SettingsView.vue:994-1241` 备份/恢复逻辑（含覆盖/合并模式）；`:1887-1936` 备份分区 UI

## 附录 B：P0 的验证方法（不改代码也能做）

1. **样本**：手机 App「备份到本地」得到 zip；至少覆盖 `bookshelf.json` / `bookmark.json` / `highlight.json` / `replaceRule.json` / `bookSource.json`。若没有真机备份，可按 §1 字段清单手工构造最小样本。
2. **解析核对**：逐条比对 JSON 键与 §3.2 表；重点确认 `readConfig` 是**嵌套对象**、`style` 是字符串、`order` 键名（不是 `sortOrder`）。
3. **`bookUrl` 假设验证**：
   - 从 `bookshelf.json` 取一条 `origin` + `bookUrl`；
   - 在本仓前端用同一源搜索该书，取搜索结果 payload 的 `bookUrl`；
   - 两者若不相等（源站改版/跳转），§3.2-B 需要降级为「按 `(name, author)` 模糊匹配 + 用户确认」。
4. **回环**：本仓导出 → 用上游 `Restore` 的解析逻辑（或真机）导入 → 再导回本仓，比对 12 类数据的条数与关键字段。

---

## 附录 C：真实样本核对（`data/backup.zip`，2026-11-24，只读）

样本 6.17MB / 24 个条目（22 个 JSON/XML + `covers/`、`bg/` 各 1 张）。2026-11-24 已**重导**，本次含**书签与划线**。实测数据（用于校正 §1、§3.1）：

| 条目 | 实测 | 与文档的差异 |
|---|---|---|
| `bookshelf.json` | 4.27MB，**3109 本**，键 **31 个** | 少 `customTag`/`persistedCoverUrl`（值为 null 不写）；`readConfig` 是**对象**、样本实例 16 键、全库并集 18 键（`startDate/startChapter/paragraphAnchor` 为 null 不写），上游类共 21 字段 |
| `bookSource.json` | 8.49MB，**707 个源**，32 键 | 含 `coverDecodeJs`/`weight`/`bookSourceComment`/`eventListener`/`exploreScreen` |
| `rssSources.json` | 4.61MB，**507 个源**，45 键 | 含 `enableReadRecord`/`ruleNextPage`/`loadWithBaseUrl`/`style`/`injectJs` |
| `rssStar.json` | **1 条**，11 键（`description` 是整页 HTML） | — |
| `bookmark.json` | **5 条**，8 键（`bookAuthor/bookName/bookText/chapterIndex/chapterName/chapterPos/content/time`），2.5KB | 与 `Bookmark` 8 字段**完全一致**；`chapterIndex` 为 **0 基**（316=第 301 章） |
| `highlight.json` | **2 条**，13 键；`style` 是 **JSON 字符串**，1.5KB | 与 `BookHighlight` 13 字段一致；`layoutTitleLength=14`（标题 13 字 + 1 换行） |
| `replaceRule.json` | **54 条**，14 键（含 5 个 `scope*` 字段，**没有 `previewText`**） | 与本仓 `replace_rules` 14 列**完全对齐** ⇒ 无损成立 |
| `dictRule.json` | 7 条，5 键 | 一致 |
| `txtTocRule.json` | **30 条**，7 键 | 本仓只有内置常量，无法承载 |
| `httpTTS.json` | 3 条，13 键，`id` 可**为负**（-100） | 本仓 id 是字符串，需转换 |
| `keyboardAssists.json` | 32 条，4 键 | — |
| `searchHistory.json` | **215 条**，3 键（`word/lastUseTime/usage`） | 本仓**已改为服务端** `search_history`（旧 localStorage 一次性迁移）；本仓全量 + Legado 兼容双向互转 |
| `readRecord.json` | **470 条**，12 键；`deviceId` 实测为**空字符串** | 上游恢复会把空 deviceId 补成 androidId ⇒ 走 `max` 分支；本仓应归一为 `local` 并取两边较大值 |
| `readConfig.json` | **10 套**命名样式，每套 **76 键** | 文档原写“6 套”，已改 |
| `shareReadConfig.json` | **单个对象**（不是数组），76 键 | — |
| `themeConfig.json` | 13 套主题，8 键 | — |
| `config.xml` | **153 个键**；**没有**字号/行距/字体键 | 排版在 `readConfig.json`，`config.xml` 只有 `readStyleSelect` 索引 + 颜色/行为 |
| `servers.json` | 24 字节 **AES 密文**（空数组加密） | 印证 §1.6 |
| `covers/` | 1 张（245KB） | — |
| `bg/` | 1 张（996KB） | — |
| `bookMemo.json` / `highlightRule.json` | `[]` | — |
| **缺失** | `cookies.json`、`runtimeSourceCache.json`、`sourceSub.json`、`autoTask.json`、`coverRule.json`、`directLinkUpload.json`、`readRecordCovers/` | cookies/源变量默认不勾；其余为 0 条 |

书架侧统计：**113 个来源**；`loc_book` **17 本**（`content:` scheme）；**3 本 `data:` scheme** 的 `bookUrl`；空作者 **50 本**；`(name, author)` **无重复**；`type` 分布 `8:785 / 24:1978 / 64:259 / 80:70 / 264:17`；**只有 130/3109 本有非零进度**。

**仍缺的样本**：`cookies.json` / `sourceSub.json`（上游默认不勾选导出）、`autoTask.json` / `coverRule.json`（0 条）、`readRecordCovers/`。`servers.json` 为 24 字节 AES 密文（空数组加密）。

### C.1 书签 / 划线映射实测（2026-11-24 重导样本）

**字段对齐**

| 实体 | 手机端字段（键数） | 本仓 | 结论 |
|---|---|---|---|
| `bookmark.json` | `time/bookName/bookAuthor/chapterIndex/chapterPos/chapterName/bookText/content`（8） | `bookmarks` 同 8 字段 | **完全一致**，主键 `time` 一致 |
| `highlight.json` | `time/bookName/bookAuthor/bookUrl/chapterIndex/chapterName/chapterPos/chapterPosEnd/chapterUrl/layoutTitleLength/note/bookText/style`（13） | `highlights` 13 字段 | 一致；**仅 `style` 需转换** |

**坐标 / 锚点**（手机端含标题，本仓不含）

- 划线：`bodyPos = max(0, chapterPos - layoutTitleLength)`，落库 `layoutTitleLength=0`；导出加回。
- 书签：没有 `layoutTitleLength` 字段，但 `chapterPos` 同样含标题 ⇒ 用 `chapterName.length + 1` 减 / 加。
- 实测（隔离 3399、真实源站、`anchorRange` = ±256 窗口 + 空白不敏感兜底 + 唯一命中）：

| 项 | 章 | 原始 pos | 归一化 | `anchorRange` 纠正 | 落点 |
|---|---|---|---|---|---|
| HL | 317 | 71 | 57 | **54** | 同段（para 1） |
| HL | 316 | 2207 | 2193 | 2193 | 原段（para 64，原文已漂移） |
| BM | 316 | 2305 | 2291 | **2167** | 同段（para 64），exact |
| BM | 317 | 286 | 272 | 256 | 前一段（para 7，原文漂移） |
| BM | 317 | 476 | 462 | **436**（空白不敏感兜底） | para 12 |
| BM | 317 | 483 | 469 | 469 | para 13 |

> 「原文漂移」= 源站正文已变化，手机端存档的 `bookText` 在当前正文里已找不到；此时按原偏移落点，不强行挪到别处（`anchorRange` 的「唯一命中才采用」）。**能在本章找到的 2 条 snippet 全部落在同一段**。

**样式（ARGB ↔ CSS）**：手机端 `style` 是 **JSON 字符串**，颜色为**有符号 32 位 ARGB int**；本仓是 CSS 串。实测换算：

| 字段 | 手机端 | 本仓 CSS |
|---|---|---|
| `fill` | `-2130710154` | `rgba(255,241,118,0.502)` |
| `underline.color` | `-2937041` | `rgba(211,47,47,1)` |
| `box.color` | `0` | `null`（跟随文字色） |
| `fillShape` | `MARKER` | `marker` |
| `underline.kind` | `WAVY` | `wavy` |

> 导出时必须把 `style` **序列化成字符串**（样本即字符串）；直接写对象会让手机端 Gson 反序列化失败 —— 已在导出侧修正。

**P0 结论**：导入 5 书签 / 2 划线 / 50 搜索历史（限 50 条）；**同一本书可打开、续读到同一章**（`durChapterIndex=317`、第 302 章标题匹配、正文 >200 字）；样式与锚点如上。

### C.2 「做不了」项：是否值得补

| 项 | 手机端职责 | 本仓等价能力 | 量级 | 判断 |
|---|---|---|---|---|
| `bookMemo.json` | 每本书一条纯文本备忘（书评/摘抄本） | **已补**：`book_memos` 表 + 详情页「📝 备注」入口 | **S** | **已实现**：随书备份（本仓全量 + Legado 兼容写 `bookMemo.json`） |
| `rssStar.json` | 单篇文章收藏/稍后读，带整页 HTML | 无（RSS 只到「源」这一层） | **M** | **不补**：本仓 RSS 是弱功能，先有独立阅读页再谈收藏 |
| `searchHistory.json` | 搜索历史/联想 | **已补**：服务端 `search_history` 表，跨端可用（旧 localStorage 一次性迁移） | **S** | **已实现**：本仓全量 + Legado 兼容写 `searchHistory.json` |
| `txtTocRule.json` | 用户可编辑/启停的 TXT 目录规则 | 有内置常量、不可编辑 | **M** | **不补**：内置规则够用；开放编辑带来正则误用与支持成本 |
| `keyboardAssists.json` | 软键盘按键替换（E-ink/自定义键盘） | 无（PC 无软键盘） | — | **不补**：PC 场景不适用 |
| `autoTask.json` | 定时刷新/备份/通知 | 无（服务端可跑 cron，但没有 UI/模型） | **L** | **不补**：PC 常驻 + 桌面端是另一套调度模型，收益不足 |
| `coverRule.json` | 正文/搜索页提封面规则 | 无（换源/详情已带封面） | **M** | **不补**：边际收益小 |
| `servers.json` | 多个 WebDAV 服务器列表 | 有，单实例 `data/webdav.json` | **S** | **不补多服务器**：单实例够用；导入忽略并提示 |
| `covers/` | 书架封面本地缓存 | 无（远端 URL 直出） | **L** | **不补**：属性能优化，另立需求 |
| `bg/` | 自定义阅读背景图 | 无（纯色/内置背景） | **M** | **不补**：等于重做一套背景系统 |
| `readRecordCovers/` | 阅读记录封面 | 有（远端 `coverUrl`） | **S** | **不补**：已覆盖 |

**结论**：只建议补 **`bookMemo`（S）** 与 **`searchHistory` 服务端化（S）**；其余明确不补，导入时按「不支持项」计数并说明。

