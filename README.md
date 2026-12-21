# yuedu_PC

插件式解析引擎集合（TypeScript，Node ≥ 22）：兼容 **Legado 书源** / **AppleCMS（maccms）** / **RSS**，
提供 Web + Server + Electron 桌面端。pnpm workspace monorepo，核心包 `@yuedu/core`。

> ⚠️ **本仓库与发布包都不携带任何源**。书源 / 漫画源 / 影视源 / RSS 的规则文件（含 `data/seed/`、
> `data/jslib-mirror/`）均不入库，需要自行导入或新建；源库 `data/yuedu.db` 首次启动自动创建，
> **安装即空库**（不再有任何「种子铺底」），源列表为空、应用照常运行。请只导入你**拥有使用授权**的源。
> 详见 [NOTICE.md](./NOTICE.md)。

## 文档入口

四册文档都从**同一页**进（R54 起固定，别再满仓库找）：

| 想看什么 | 去哪 |
|---|---|
| **文档总入口 / 四册怎么读**（按角色：使用者 / 源作者 / 改代码的人） | [`docs/guides/README.md`](./docs/guides/README.md) |
| 装、用、书架、阅读器、听书、源管理、FAQ | [`docs/guides/user-guide.md`](./docs/guides/user-guide.md)（用户手册） |
| 写 / 改书源：选择器、`@js:`、常见误传、排障 | [`docs/guides/source-authoring.md`](./docs/guides/source-authoring.md)（书源编写指南） |
| 结构、测试与门禁、服务端、代理安全、迭代 | [`docs/guides/developer-guide.md`](./docs/guides/developer-guide.md)（开发者文档） |
| 同一事物的唯一叫法（源 / 书架 / 目录 / 选集 / 线路 / 小窗…） | [`docs/guides/terminology.md`](./docs/guides/terminology.md)（术语表） |
| 全部文档目录（含 ADR、参考） | [`docs/README.md`](./docs/README.md) |

> 手册配图在 [`docs/guides/images/`](./docs/guides/images/)，42 张 `01..42` 编号图，采集器见
> [`scripts/capture-guide-shots.mjs`](./scripts/capture-guide-shots.mjs)（可复跑，不需要手截）。

## Clone 后如何自行构建

仓库里**不提交**构建产物（`dist/`、`apps/desktop/server-bundle.mjs`、`apps/desktop/release-*/` 等），
克隆后请按下面三步在本地生成：

```bash
# 1) 安装依赖（Node ≥ 22）
pnpm i

# 2) 构建服务端 bundle（生成 apps/desktop/server-bundle.mjs 等）
node apps/desktop/build-server.mjs

# 3) 构建 Web 前端（生成 apps/web/dist）
pnpm --filter @yuedu/web build
```

### 本地开发

```bash
# 开发模式跑 Web（Vite 5173，代理到 3000）
pnpm --filter @yuedu/web dev

# 直接起服务端（默认 3000）
pnpm --filter @yuedu/server start
```

### 桌面端打包（可选）

```bash
pnpm --filter @yuedu/desktop dist   # 绿色 zip（唯一发布产物；YueDu.exe 加 --server-only 即服务端形态）
```

## 发布版本

正式版以 **GitHub Releases** 分发，只有「绿色 zip」（`YueDu-<版本>-win.zip`），免安装：

- 版本号规则 `1.0.<YYMMDD><两位序号>`（同日第二版 `…02`），三处一致：`apps/desktop/package.json`
  = 「设置 · 关于」显示值 = zip 名；
- 发布包里**不含任何源**（打包前由 `pnpm check:release` 硬校验，见下节）；
- 解压后运行 `YueDu.exe` 即桌面端；`YueDu.exe --server-only` 为纯服务端形态。

## 校验

```bash
pnpm -r typecheck   # 全仓类型检查
pnpm -r test        # 各包测试
pnpm check:docs     # 文档体检
pnpm check:web-core # 前端只许引 core 的白名单子路径
```

> **命令行（可选）**：`pnpm yuedu run --source <源id> --action category|detail|content [--json]`
> 直接驱动引擎（不起服务、可进 CI）；判据与 `scripts/source-tdd.mts` 同一份。

> **测试语料 = 你自己的源库**：需要语料的用例只从 `data/yuedu.db` 读源，库为空时自动跳过（不会失败）。
> 各人导入的源不同，因此这些用例**不写死条数**。`data/seed/` 已废弃，不再被任何代码读取。

## 合法合规

本项目**仅用于个人学习与研究**。请遵守所在国家 / 地区的法律法规，以及目标站点的服务条款与
`robots` 约定；不得用于侵权、盗版内容的批量获取或商业分发。源规则与抓取内容的版权归原站点
及原作者所有，本项目不对其主张任何权利；导入何种源、如何使用抓取结果，由使用者自行决定并
承担全部责任。详见 [NOTICE.md](./NOTICE.md)。

## 协议

GPL-3.0-only，见 [LICENSE](./LICENSE) 与 [NOTICE.md](./NOTICE.md)。
