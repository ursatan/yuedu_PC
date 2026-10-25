# 2026-10-25 变更日志（续 b）

> 接 `agent-changelog-2026-10-25.md`（该文件已 8182 非空白字符，按 `check:docs` 的惯例开续篇）。
> 本轮：`#625` URL→书源识别 / `#620` 导出 txt·epub / `#621` 备份可勾选+AES。

## 5 · `#625` 粘贴链接直接选源进详情（`bookUrlPattern` 真正变现）

### 5.1 上游依据：三级反查链

`BookshelfViewModel.addBookByUrl`（`app/src/main/java/io/legado/app/ui/main/bookshelf/BookshelfViewModel.kt:49-110`）：

1. **尾缀显式指定**：`url,{origin}` 形式先剥离 `,{origin}`，origin 既可以是**源 URL**也可以是**源名**，
   且仍要求该源的 `bookUrlPattern` 命中；
2. **域名等值**：`getBaseUrl()` = `scheme://authority`（`NetworkUtils.kt:192-204`），
   DAO `getBookSourceAddBook` 的条件是 `bookSourceUrl == baseUrl`；
3. **整串遍历**：所有「启用 + 配了 pattern」的源，按 `customOrder` 逐条 `matches`。

★ Kotlin 的 `String.matches` 是**整串匹配**，所以 JS 侧必须 `^(?:p)$` —— 否则 `…/book/\d+`
会误命中 `…/book/123/extra`（这个坑 `#617` 已踩过一次，本轮把判定收拢到一处）。

### 5.2 落地

- **`packages/core/src/source-match.ts`（新，零 import）**：`urlBaseOf` / `urlBodyOf` /
  `matchBookUrlPattern` / `resolveSourceByUrl` / `resolveSourceByUrls` / `urlOptionText` /
  `urlOptionOrigin`，含 `UrlSourceMatch.steps` 逐步留痕（哪一级试过、为什么没中）。
- **`packages/engine-legado`**：删掉 `#617` 时写在本地的 `matchBookUrlPattern`，改为从
  `@yuedu/core` 引入（`#588` 教训：同一判据不写两处）。
- **服务端**：`POST /api/shelf/resolve-url`（body `{url?: string|string[], kind?}`）⇒ 逐条返回命中源。
  `urlMatchCandidates()` 同时读 `bookUrlPattern` 与旧键 `ruleBookUrlPattern`。
- **前端**：`AddByUrlDialog.vue`（从书架空态「🔗 粘贴链接加书」和工具栏「🔗 链接加书」进入）——
  每行显示「源名 + 命中方式」，点「进详情」直接 `reader.openDetail(sourceId, {payload:{bookUrl}})`；
  未命中的行给「手动选源」（同域名源排在最前）。

### 5.3 两处**显式偏离**上游（都写了理由）

| 偏离 | 为什么 |
|---|---|
| 第①步先用**地址本体**匹配 pattern，失败再退回上游原样（带尾巴整串） | 上游这条分支是**死代码**：origin 就在尾巴里，带尾巴的整串永远匹配不上 `bookUrlPattern`。本仓是严格超集 |
| 第②步补 ②b：`urlBaseOf` 归一化后比较 | 语料里 99/483 个源的 `bookSourceUrl` 带尾斜杠、54 个带路径 ⇒ 上游的 `==` 对它们恒不命中。全语料仅 2 个 host 多源，误判风险可控 |

### 5.4 验收

- **语料自识别率（`tmp/probe-625-coverage.mts`，483 源）**：变体 A/B 均 **475/483 = 98.3%**，
  **跨站误判 0**；未认回的 8 个全是 `bookSourceUrl` 根本不是 URL 的聚合源（`Dragon`、`书山聚合` 等）。
- **端到端**（3312 实例 + 真语料）：`qbtr.cc/book/12345` 单发命中「添加-目录网址」（727 个候选里唯一）；
  多行 4 条 → 3 命中（域名 / 宽 pattern / 域名）、1 条 `not-a-url` 明确未命中。
- `source-match-625.test.ts` **16/16**（`urlBaseOf` 大小写与端口、百分号编码、整串匹配、①①②③各级、
  NONE、坏正则、禁用源、多行、steps 留痕）。

## 6 · `#620` 导出 txt / epub（替换规则生效、端到端可验）

### 6.1 上游依据

- `ExportBookService.kt:375-403` + `getAllContents:732-766` + `getExportData:768-796`：
  书头 `书名\n作者：X\n简介：\n` + 简介，然后每章 `"\n\n" + format(title + "\n" + body)`；
- `HtmlFormatter.formatText` 的缩进规则是「**换行之后**补 `　　`」⇒ **首行不缩进**（我第一版写错，测试抓出）；
- `replaceExportChapterContent`：有正文 ⇒ 正文；卷 ⇒ `""`（只写标题）；其余 `null` ⇒ **整章跳过**；
- `ExportContentSanitizer`：三种段评图形态（`getDP(n,m)`/`getZP(n)`、`dpshow(n)`+`dpurl(n)`、
  `style=text`+`reviewCount>0`）。

### 6.2 落地（core 侧零依赖、浏览器安全）

| 文件 | 职责 |
|---|---|
| `packages/core/src/export/zip-write.ts` | 最小 ZIP 写入器；`assembleZip` 是**唯一装配实现**，`zipFiles`（异步钩子）/`zipFilesSync`（注入 `node:zlib`）共用 |
| `.../export/sanitize.ts` | 段评图识别 + 剔除；**先还原 `&quot;`/`&#39;`/`&amp;` 实体**再解析（否则认不出） |
| `.../export/txt.ts` | `formatExportText`（三段替换与上游同序）、`resolveExportChapterContent`、`buildTxtHeader`、`buildTxt` |
| `.../export/epub.ts` | `buildEpub`：`mimetype` **第一个且 STORED** + container/opf(3.0)/toc.ncx/nav.xhtml |

web 侧 `apps/web/src/utils/book-export.ts`：**并发 3 + 重试 3**（与 `download-manager` 同值）、
按下标回填保序、卷不发请求、单章失败计入 `failed` 继续、净化走 `reader.purify()`（**与屏幕一致**，
不另写一份净化 —— 这也是为什么 `reader.ts` 要 `return purify`，且批量调用方必须还原它改写的
`effectiveReplaceIds`）。UI：`ExportBookDialog.vue`（格式/范围/含标题/应用替换规则/只导已缓存 + 进度 + 取消）。

### 6.3 验收

- `export-620.test.ts` **13/13**：epub 用**仓内独立的只读解析器**（`local-book/zip.ts` 的
  `readCentralDirectory`/`readEntryBy`）反向解包 —— 自己写自己读等于自证。
- `apps/web/tests/book-export-620.test.ts` **9/9**（乱序返回保序、卷不发请求、失败计数、范围导出、epub 结构）。
- **一个刻意锁定的行为**：空简介会产出 `简介：\n\n\n` —— 这不是 bug，是上游 `qy` 以 `简介：\n` 结尾
  + 章节块 `\n\n` 开头的行为，测试里显式断言并注释「别顺手美化」。
- 已知差异：**epub 不下载正文图片**（只保留原 URL），挂 **`#626`**。

## 7 · `#621` 备份可勾选项 + AES

### 7.1 上游依据（逐条）

- `BackupConfig.kt:59-113`：12 个勾选键 + `contentTitles`；
- `Backup.kt:60-112` `selectedBackupFileNames()`：勾选键 → zip 内条目名的映射；
- `Backup.kt:245-262`：口令为空却勾了 cookies / 源变量 ⇒ **直接抛错**（文案取自 `values-zh/strings.xml:1444-1445`）；
- `Backup.kt:311-330`：`servers.json` / `cookies.json` / `runtimeSourceCache.json` 用 `aes.encryptBase64` **逐条目加密**；
  ★ **整个 zip 不加密**（这点容易想当然）；
- `BackupAES.kt`：`AES(md5Hex(password).encodeToByteArray(0,16))` = **AES-128-ECB/PKCS5**，
  密钥是 `md5Hex` 的**前 16 个字符**的 ASCII 字节（不是「摘要前 16 字节」）。

### 7.2 落地

- **`apps/server/src/backup-aes.ts`**：`backupKey`/`encryptBackupText`/`decryptBackupText`/`isProbablyEncrypted`。
  已用 `openssl enc -aes-128-ecb -a` 交叉验证**逐字节一致**（`hello-backup` + `p@ss` ⇒ `Vc1vt8RcoH+L8cGZ0a4Img==`）。
  ★ 不能复用 `#616` 的 `secret-vault`：那是 **AES-256-GCM + 本机随机密钥文件**（换机解不开），
  而备份的加密目的恰恰是**跨设备恢复** ⇒ 密钥必须来自用户口令。
- **`apps/server/src/backup-build.ts`（新）**：`BACKUP_OPTIONS`（8 项）+ `UNSUPPORTED_BACKUP_OPTIONS`（5 项，带理由）
  + `normalizeBackupOptions`（未知 id / 空集 / 目录无书架 三种都抛错）+ `buildBackup` + `readBackupArchive`
  + `filterSnapshotByIncluded`。
- **`webdav-backup.ts`**：`buildBackupZip`/`uploadBackup`/`restoreBackup` 全部改为走 `backup-build`，
  并接 `hub.exportSourceCookies()` / `hub.exportSourceVariables()`（**新增**后者）与回写回调。
- **服务端**：`GET /api/backup/options`（清单唯一真相源，界面不硬编码）；
  `POST /api/webdav/backup` 收 `{options?, password?}`；`POST /api/webdav/restore` 收 `{password?}`。
  勾选项/口令类错误一律 **400**（`BackupOptionError.code`），不塌成 502「网盘挂了」。
- **前端**：设置页「数据备份」新增勾选框组 + 口令框 + 「为什么没有封面勾选框」折叠说明；
  备份成功提示里回显「内容：…」，`skippedSensitive` 单独提示；恢复提示里显示写回的 Cookie 数与 `legacy` 标记。

### 7.3 ★ `included`：本仓形态与上游的必然差异

上游是「一实体一 json」，恢复端靠 `file.exists()` 判断某项有没有备份。
本仓 `D6=A` 是一份单条目快照（`#201`）⇒ **「没勾」与「勾了但为空」长得一模一样**。
不管的话，一次「只备份书签」的恢复会按空值写其它字段（`importSnapshot` 的 `overwrite` 是**置值**语义）
⇒ 静默数据丢失。所以快照里写 `included: BackupOptionId[]`，恢复端 `filterSnapshotByIncluded` 只放行声明的字段。
旧备份（`#208` ④ 产出，无 `included`）按「快照里实际有哪些字段」推断，老备份不会变成「什么都不做」。

### 7.4 验收

- `backup-621.test.ts` **14/14**（默认勾选、三种选项非法、勾选项真影响产物、`entries` 与 zip 一致、
  无口令拒/有口令过、密文不含明文、上游 AES 参数解回、源变量同理、空数据 `skippedSensitive`、
  错口令 `BAD_PASSWORD`、旧备份 `legacy`、非备份 zip 报错、过滤函数、两条端到端）。
- 既有 `webdav-backup.test.ts` **8/8** 回归绿（解包迁到 `readBackupArchive` 后，两条错误文案断言同步更新，
  判据「必须说清为什么解不开」不变）。
- **真端到端**（3315 实例 + 本地 WebDAV 桩 + 真 sqlite，`tmp/e2e621b/run.mjs`）：**25 条全通过** ——
  勾选项清单 → 种子数据 → 备份（只勾书架+书签）→ 改到 99 章 → 恢复回 7 章 → 未勾的阅读记录未被清空；
  再走 AES 全链：真写源 Cookie → 加密备份（`cookies.json` 标记 encrypted）→ 清空 → 无口令 400 / 错口令 400 /
  对口令恢复且 Cookie 内容与备份前**逐字一致**。

## 8 · 顺手的收拢与修正

- `packages/facade/src/zip-writer.ts`：~120 行本地头/中央目录/EOCD 装配**删除**，改为调用 core 的
  `assembleZip`（压缩函数由服务端注入 `node:zlib`）。此前 core 与 facade 各一套装配 = 改一处漏一处。
  修完 facade 的字节级断言（`direct-link-upload.test.ts` 13/13）仍绿。
- `user-snapshot.ts`：补 `dictRules`。`importSnapshot` 早就支持这个字段，**导出侧一直漏了**（备份会丢字典规则）。
- `hub.exportSourceVariables()`：与 `exportSourceCookies` 对称（上游 `runtimeSourceCache.json` 的来源）。

## 9 · 护栏

| 包 | 结果 |
|---|---|
| core 默认 | **1028/1028** |
| core `YUEDU_JS_VM=0` | 1025 通过 / 3 跳过 / 0 失败 |
| core `YUEDU_JS_CHAIN=0` | 1028/1028 |
| core 双关（VM=0 + CHAIN=0） | 1025 通过 / 3 跳过 / 0 失败 |
| facade | 93/93 |
| engine-legado | 272/272 |
| apps/server | 175/175 |
| apps/web | 559/559 |
| 5 包 `tsc --noEmit` + `vue-tsc --noEmit` | 全干净 |
| `pnpm check:docs` | 172 个 .md，超标 0 |
