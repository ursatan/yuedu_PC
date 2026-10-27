# 2026-10-27-04 · `#651` 源库统一：两处存储 → 单一 SQLite

## 用户原话（问题定义）

> 「不再在两个地方（`data/sources/book-482`；`data/imported-sources.json`）存储，因为目前总是
> 出现找不到源文件、不统一源文件的情况。我在用，我告诉你源名称，你却找不到源文件/源规则。」

这不是「谁没找仔细」，而是**结构上就不可能找到**：同一个源可能只存在于没被翻到的那一处。

## 取证（实测，不是推测）

| 事实 | 数字 |
|---|---|
| 目录源 `data/sources/book-482/*.json` | 484 个（1 源 1 文件，**id = 文件名**） |
| 覆盖层 `data/imported-sources.json` | 265 条（**id = `deriveId(bookSourceUrl)`**） |
| 启动后内存 hub 里 | 749 条 |
| 其中唯一 `bookSourceUrl` | **747** ⇒ 2 对重复 |
| 目录内 1 个非源 JSON（`_index.json` 类） | 1 个，本来就被跳过 |

重复的两对（用户点名的正是这两个）：

| 源 | 目录版 id | 覆盖层版 id |
|---|---|---|
| 速读谷 | `https___www.shudugu.org`（**书架 9 本书挂它**） | `https___www.shudugu.org_` |
| 📚木里聚合 | 90 个 `_` | 118 个 `_` + `2026_5_2_16_30` |

迁移时又查出**第 3 对**（只在覆盖层内部重复）：`苹果MCS·影视小说聚合`
（`…vod_at_json` vs `…vod_`）。

根因链：`safeSourceId` 把非 URL 字符折成 `_`（**多对一**）→ 文件名必须安全化 → 文件名被当成 id
→ 从界面再导一次同一源，派生 id 与文件名不一致 → **同源两条、两套 id**。

## legado 上游怎么做（`F:\legado`，逐条对照）

| 维度 | 上游 | 出处 |
|---|---|---|
| 存储 | Room/SQLite 表 `book_sources`（**只有这一处**） | `BookSource.kt:29` |
| 唯一标识 | **`bookSourceUrl` 直接作主键**，不做安全化 | `BookSource.kt:33-35` `@PrimaryKey` |
| 去重 | `@Insert(onConflict = REPLACE)` ⇒ 主键相同即覆盖 | `BookSourceDao.kt:276` |
| 删除 | `delete from book_sources where bookSourceUrl = :key` | `BookSourceDao.kt:347` |
| 判「是不是源」 | 主键非空即书源 | `BookSourceImport.kt:96,128` |
| 导出/备份 | **单个 JSON 数组** `bookSource.json` | `Backup.kt:286` |
| `book_sources_part` | `@DatabaseView` **视图**（省规则大字段），不是第二份存储 | `BookSourcePart.kt:11-29` |

⇒ 上游**根本没有「源文件」概念**：没有目录、没有 1 源 1 文件、没有「文件名即 id」。

## 三方案实测（2000 源 / 单源均 12.8KB / 共 25.1MB，`tmp/bench-source-store-651.mjs`）

| 操作 | ① 单文件 JSON | ② 1 源 1 文件 | ③ SQLite |
|---|---|---|---|
| 首建全量 | 638 ms | **14 584 ms** | 3 151 ms |
| 启动读全量 | 559 ms | **4 872 ms** | **410 ms** |
| 改 1 源 | **1 123 ms**（全量重写） | **9 ms** | 40 ms |
| 按名找 1 源 | 559 ms（只能全读） | **3 405 ms** | **24 ms** |
| 落盘体积 | 27.3 MB | — | 28.4 MB |
| 身份唯一性 | 靠代码自觉 | **靠文件名（会失真）** | **UNIQUE 强制** |
| 一次导 2000 条原子性 | ✅ | ❌ 2000 次写 | ✅ 事务 |

**② 的致命点不是慢，是「文件名=身份」** —— 正是上面那 3 对重复的成因。
① 适合当导出/备份格式，不适合当运行时库（改一源重写 25MB、坏文件=全库）。
用户拍板：**③ SQLite 单库**；目录只作初始语料，归并后删除。

## 落地

```
data/yuedu.db
  sources(id PK, identity UNIQUE(部分索引), name, kind, raw,
          enabled, search_enabled, explore_enabled, custom_order, added_at, updated_at)
  sources_trash(id PK, identity, name, kind, raw, deleted_at, added_at)
  source_meta(key, value)         ← 本模块自己的 schema 版本（不动 PRAGMA user_version）
```

- **唯一标识**：`identity` = `bookSourceUrl`（trim），**部分唯一索引** `WHERE identity <> ''`
  （空身份的历史源各留各的，不互相顶掉）。判据唯一实现在 core 的 `sourceIdentityOf`，
  facade 的 `sourceIdentity` 改为转调它（此前两边各写一份）。
- **`id` 只是路由别名**：沿用历史值不变（书架 `books.origin`、cookies、置顶名单都引用它）。
- **删除 = 整行搬进 `sources_trash`**（raw 一起搬）⇒ 任何源都可恢复，不再分「文件源/用户源」；
  旧实现里文件源只记墓碑、文件不删的两套语义一并消失。
- **开关与 raw 同行**：不再有「文件源的开关寄存在覆盖层 `states`」这层映射。
- 语料：`data/seed/bookSource.json`（485 条，单个 Legado 数组，**入库**）；空库时自动铺底。
- 迁移去重规则：**同一 identity 以目录源为准**（书架引用目录源 id，速读谷有 9 本书）；
  被合并的条目逐条打日志（不静默）。

## 新入口（解决「按名字找不到」）

```bash
npx tsx scripts/src.mts find 木里聚合      # 按名字/域名/id 找（默认命令）
npx tsx scripts/src.mts show 木里聚合 --rule   # 看规则原文
npx tsx scripts/src.mts stats / groups / list --off
npx tsx scripts/src.mts export [路径]      # Legado JSON 数组（可导回上游）
npx tsx scripts/src.mts rm / trash / restore / empty-trash
```

## 实测结论

- 迁移：`文件源 485 · 覆盖层 266 · 合并重复 3 · 回收站 3 ⇒ 库内 748 条`
  （485 文件 + 266 覆盖层 − 3 合并 = 748，对得上）。
- 启动：`源库 748 条 · 回收站 3 条；本次装载 745 条 / 失败 3`（3 条是**既有**规则问题，见 `#652`；
  旧 `loadDir` 是把编译失败**静默 `catch` 掉**的，现在会打名字）。
- 端到端：编辑 `bookSourceComment` → 保存 → 重启 → **仍在**；开关 `enabled:false` 同样活过重启；
  删除 → 从列表消失 + 进回收站 → `restore-removed` → **回到列表且备注还在**。
- `find 木里聚合` → 1 条（此前两处各一条）；`find 速读谷` → 6 条（同名站点多，属正常）。

## 回退

`data/backup-651/`（`imported-sources.json` + `sources-copy/`）与 `data/yuedu.db.bak-before-651`。
回退 = 停服 → 覆盖回旧库 → 恢复这两个目录 → 用旧 bundle 启动。

## 踩坑

- **`process.getBuiltinModule('node:sqlite')` 而不是 `await import`**：本模块的调用方是同步路径
  （启动装载、CLI 单条查询），为一个 import 把整条链改成 async 不值当；esbuild 也不会动它。
- **docblock 里写 `book-*/*.json` 会提前闭合注释**（`*/`）⇒ 整个文件 TS1109 语法炸。
- 迁移**绝不能从测试夹具搬**：`resolveBookDir` 在 `data/sources` 不存在时退到
  `tests/fixtures/sources/book`（501 个、数字文件名）—— 不设防就是 `#560` 事故复刻。
  已用 `BOOK_DIR_INFO.origin === 'fixtures' ? [] : [...]` 挡掉。
