# 2026-10-27-05 · `#651` 收尾：源目录概念清零 + 夹具全删

## 用户报的问题

> 源管理页显示「⚠️ 当前服务加载的是「测试夹具」源，不是你的源库 …目录
> `F:\yuedu_PC\tests\fixtures\sources\book`（501 个…）… 修法：用根目录 `start-server.bat`
> 起服务（它会设 `YUEDU_BOOK_DIR`），或给进程设 `YUEDU_BOOK_DIR` 指向 `data/sources/book-*` 后重启。」

**这条告警本身是错的**：那一屏里同一句话还写着「服务实际读进 746 个源」——
746 就是从 `data/yuedu.db` 读出来的真实源数（`#651` 已改成 SQLite 唯一存储）。
红字来自 `#560` 的判断（`paths.bookDirOrigin === 'fixtures'`），而 `#560` 的前提
「启动时扫目录」在 `#651` 之后就**不存在**了：`resolveBookDir` 找不到 `data/sources`
（已被删）⇒ 退到测试夹具并**照旧报错**，于是一个已经不参与的目录把用户吓了一遍。

⇒ 结论：`#651` 只换了存储，**没把「源目录」这个概念一起清掉**。本轮补完。

## 改了什么

### 1. 服务端：目录概念整体退役

| 旧 | 现在 |
|---|---|
| `resolveBookDir()` + `BOOK_DIR_INFO`（env → `data/sources/book-*` → 夹具） | **删除** `source-dirs.ts` 与其测试 |
| `BOOK_DIR` / `CMS_DIR` / `YUEDU_BOOK_DIR` / `YUEDU_CMS_DIR` | 全部移除（`start-server.bat` 里那 9 行也删了） |
| `/api/diag.paths.bookDir / bookDirOrigin / bookDirCount / batches / importedFile / cmsDir` | `sourceDb` / `sourceCount` / `trashCount` / `dataDir`（`warning` 只在库真有问题时给） |
| 迁移扫描 | `legacySourceDirs()`：只扫 `data/sources/book-*` 与老 CMS 目录，扫不到就是空 |

⚠️ 关键：`resolveBookDir` 的**夹具兜底**正是 `#560` 事故源。删掉它之后，
「把 501 个夹具源当用户源搬进库」这条路**从代码上不存在了**（不是靠判断挡住，是没有这段）。

### 2. 前端：红字告警换成「源库异常」单一提示

`SourceManagerView.vue` 里两个块（夹具告警 + 目录异常）合并成一个：只在 `paths.warning`
非空时显示，内容是「源库路径 + 读进多少条 + 回收站多少条」。正常时**不显示任何源路径文案**。

### 3. 四个夹具目录全删（1602 个 JSON）+ `tests/` 整体删除

| 目录 | 文件数 | 处理 |
|---|---|---|
| `tests/fixtures/sources/book` | 502 | 删（语料已在 `data/seed/bookSource.json`） |
| `tests/fixtures/sources/book-482` | 483 | 删（同上） |
| `tests/fixtures/sources/book-1262` | 286 | 删（同上，是同一语料的另一批） |
| `tests/fixtures/sources/rss` | 331 | **合并**成 `data/seed/rssSource.json`（330 条）后删 |

`tests/` 下**没有测试代码**（`find tests -type f` 全是 `.json`），测试都在 `packages/*/src`、
`apps/web/tests`、`apps/desktop/tests` —— 那三个目录**未动**。

### 4. 依赖这些夹具的 6 处代码改指 `data/seed/`

| 位置 | 改法 |
|---|---|
| `packages/engine-rss/src/engine.test.ts`（断言 `total >= 300`） | 读 `data/seed/rssSource.json` |
| `packages/engine-rss/src/login.test.ts`（select 行语料实证） | 同上 |
| `packages/engine-legado/src/__tests__/regression.test.ts` | 读 `data/seed/bookSource.json`；**报告改写到 `tmp/`**（原来写回语料目录，会往源目录里塞 `_regression_*.json`） |
| `packages/engine-legado/tools/debug-phaseb.ts` / `debug-zeros.ts` | 同上（参数从 `[dir] off cnt` 变 `[off] cnt`） |
| `scripts/probe-307-rss-link.mjs` | 不再拷单文件：写 `seed.json` + `YUEDU_SOURCE_DB`/`YUEDU_SOURCE_SEED` |
| `scripts/_probe-rss-inventory.mjs` | 读 `data/seed/rssSource.json` |

### 5. CMS 源目录

`apps/server/sources/cms/sample-cms.json` 也删了（内容已在库 + 种子里）。
它留着就是「第二个源位置」，而 `#651` 起源只从库读。

## 现在的目录事实

```
data/yuedu.db          ← 唯一源库（748 条；回收站随用户删除变化，现为 0）
data/seed/bookSource.json  ← 语料（485 条，空库时铺底；git 入库）
data/seed/rssSource.json   ← RSS 语料（330 条；git 入库）
data/backup-651/       ← 迁移前留档（gitignore）
tests/                 ← 已不存在
```

`data/seed/*` 是**语料**（测试/铺底用，读进库后就不再参与），运行时唯一真相只有 `data/yuedu.db`。

## 验证

- `tsc`：core / engine-legado / engine-rss / server 全干净。
- 测试：见 `tmp/652-test.log`（四包）。
- 启动日志应只剩一行：`源库：…\data\yuedu.db（748 条 · 回收站 N 条）；本次装载 745 条 / 失败 3`，
  **不再出现** `书源目录解析到测试夹具` 之类的提示。
- `/api/diag` → `paths.sourceDb` / `sourceCount` / `trashCount`；无 `bookDir*` 字段。

## 踩坑

- **`.bat` 是 CRLF**：用 `\n` 拼的 old_string 在 `includes()` 里永远匹配不到
  （本轮两次 `throw new Error('... not found')` 都是这个）。按行 `split(/\r?\n/)` 再 `splice` 才稳。
- `data/seed/*.json` 不受 `data/*.json` 忽略规则影响（那条只匹配 `data/` **直接子文件**）。
