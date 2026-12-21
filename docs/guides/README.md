# 悦读（yuedu_PC）指南索引 v0.2

> **基线**：`c5be11f`（tree `ce7e79b`，1338 文件，R15 合并后的公开快照）。
> **三册版本**：v0.2（2026-12-17）。行号已重锚到该提交；核对不到行号的条目只保留文件名。
> **计量口径**：非空白字符（去掉所有 `\s`，中文一字算 1）。

> **时效声明（2026-12-20 追加）**：本索引与三册的**行号**仍以 `c5be11f` 为准；但「数字类」结论
> （测试例数、首屏字节、UI 指标、脚本数量）**一律以 `node scripts/check-docs-numbers.mjs` 的当前取数为准**——
> 当前实测：测试 **4,258 例**（4,256 通过 / 2 跳过 / 0 失败）、首屏 **740,489 B / gzip 261,957 B**、
> 入口 **360,568 B**、`@media` **25 块 / 16 文件**、公开树 `scripts/` **16 个**。
> 下文「本版改了什么」里的 4,245 / 22 块 / 8 个脚本是 **v0.2（12-17）当时**的数字，保留作历史，不当作现状。

## 四册怎么读

| 册 | 读者 | 先读哪几章 | 不写什么 |
|---|---|---|---|
| [书源编写指南](./source-authoring.md) | 源作者、需要修源的人 | §2 五分钟、§4 选择器、§8 常见误传 20 条、§9 排障 | 不写内部架构；不承诺本仓没有的能力 |
| [用户手册](./user-guide.md) | 普通用户 | §2 安装、§5 书架、§6 阅读器、§9 源管理、§13 FAQ | 不写规则语法；不写服务端实现 |
| [开发者文档](./developer-guide.md) | 改代码的人 | §2 结构、§5 测试、§6 服务端、§7 代理安全、§10 迭代 | 不写用户操作教程 |
| [术语表](./terminology.md)（R53 新增） | 所有人（写文案前先查） | 11 组唯一叫法：源 / 书源 / 影视源 / 书架 / 目录 / 选集 / 线路 / 正文 / 换源 / 详情浮层 / 小窗 | 不发明新词；不做全量替换 |

配套决策记录：[`../adr/README.md`](../adr/README.md)。

## 本版改了什么（v0.1 → v0.2）

1. **行号全部重锚到 `c5be11f`**：`ReaderOverlay.vue` 以 **7,385 总行 / 7,125 非空**为准；`navBack` 在 `composables/useReaderFrameNav.ts`，HTML 壳/报文桥在 `composables/useReaderHtmlShell.ts`，工具栏在 `composables/useReaderToolbar.ts`。
2. **量化数字重算并写死判据**：测试基线为本轮实测 **4,245 例**（4,243 通过 / 2 跳过 / 0 失败；server 643、web 895、mount 160）；UI 指标见开发者文档 §9.4 与用户手册 §12.3。
3. **补齐 R14 安全面**：`proxy-private-guard.ts`、`proxy-credential-scope.ts`、`site-same.ts` + `site-same.cases.json`；书源指南新增 §7「跨域图床取图与凭据」（含方案 A 未落地前的现状），开发者文档新增 §7「代理安全边界」。
4. **UI 更正**：`@media` 为 **15 文件 / 22 块**，结论改为「无统一三档断点 + `MainLayout`/`SearchView` 无断点」；P0-2 保留键盘不可达，删除「触屏无出口」。
5. **误传清单化**：`@textNode`、`@attr(x)`、`@元素名`、`updateJs`、`exploreList`、`bookInfoUrl`、`java.createSign`、`java.utf8ToGbk`、`ajax(url,timeout)`、`encodeURI(str,enc)` 等 20 条只出现在书源指南 §8 反例表。
6. **截图**：用户手册的图注改为内联图片，文件在 `docs/guides/images/`（47 张原分辨率 PNG，合计 9,430,399 B，未缩放未转码）。
7. **快照裁剪说明**：5 个内部脚本、根 17 个 scripts、内部 768 篇 docs（公开树只随附读者文档）、`pnpm yuedu` / `scripts/source-tdd.mts` 仅内部存在；唯一保留漂移是 `start-server.bat` 4 处写死本机绝对路径（P2）。

## 维护约定

- 只改 `docs/guides/**` 与 `docs/adr/**`；不改 `apps/`、`packages/`、`scripts/`、根 `package.json`、`README.md`、`docs/README.md`、`data/rules/**`（源规则样例，不入库）。
- 每册 ≤30,000 非空白字符；ADR ≤7,500。超了按册拆分，并在本索引串联。
- 代码行号随 base 变动；下次重锚时逐条核对，核不准就删行号。
- 截图在 `docs/guides/images/`，随仓库发布（已压缩）。
- 不写本仓不存在的能力；不确定的写进「未验证清单」，不写成结论。

## 快照裁剪说明（不是缺陷）

| 现象 | 公开快照 | 内部仓库 |
|---|---|---|
| 根 `package.json` scripts | 7 个（`typecheck` / `test` / `test:all` / `check:docs` / `check:web-el-registry` / `docs:check` / `inject:snapshot`） | 18 个 |
| `scripts/` | 8 个文件（含本轮 `inject-snapshot.mts` + `inject-endpoints.json`） | 另 5 个内部脚本 |
| `docs/` | 12 篇（连根目录 3 篇共 15 篇） | 802 篇，超标 0 |
| `pnpm yuedu` / `scripts/source-tdd.mts` | 不存在 | 存在 |

三册均按公开快照可执行的命令编写；内部工具只在开发者文档 §2.5 说明，不作为步骤要求。
