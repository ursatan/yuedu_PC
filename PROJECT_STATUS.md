# 阅读 yuedu_PC · 项目状态（根目录摘要）

> **文档版本**：v2.0（替代 2026-09-06 的 v0.1）
> **最后更新**：2026-11-25
> **定位**：根目录 30 秒入口，只做摘要；**权威状态**见 [`docs/live/project-status.md`](docs/live/project-status.md)，**待办编号**见 [`docs/live/backlog.md`](docs/live/backlog.md)，**逐轮明细**见 [`docs/rounds/`](docs/rounds/)。本文件不再维护逐批历史。

---

## 1. 项目一句话

**yuedu_PC = 插件式解析引擎集合（TypeScript 内核，Node ≥ 22）**：兼容 Legado 书源 / AppleCMS（maccms）/ RSS，提供 Web、Server、Electron 桌面端三形态；核心包 `@yuedu/core`，pnpm workspace monorepo。定位是**纯浏览辅助平台**，发布包不内置任何书源、CMS 源或源规则。

- 许可证：GPL-3.0-only
- 主分支：`main`
- 桌面产品版本：`0.1.0`（Electron 35.7.5）

---

## 2. 当前快照（2026-11-25）

### 2.1 阶段

- 历史阶段 **Phase 1~8 与 M0~M5 均已交付**，不再作为进度口径。
- 当前主线 = [`docs/ref/roadmap-2026-10-18.md`](docs/ref/roadmap-2026-10-18.md)（A 流畅 / B 省心 / C 丰富 / D AI 旁路）：**P0~P3 已交付，P4 未开工**。
- 最新轮次：`#880` 日终收口（A 类收尾、B2/#537 完成、AUD-1 立项）；`#879` AUD-1 已由 `4c79ceb` 修复（音频预取补桌面 UA 兜底）；`#477` 性能观察仍未结案。
- 下一个可用任务号：`#881`（以 `node scripts/rounds-index.mjs --next` 为准）；下一个决断号：`D16`。

### 2.2 能力现状（摘要）

| 链路 | 状态 |
|---|---|
| 引擎主干 | 可用：目录 100% / 正文 87% / 搜索 59%；站点侧失效、限频、验签不计回归 |
| 发现/搜索 | Legado、CMS(maccms)、RSS 三引擎可用 |
| 阅读 | 分页重建、无限滚动、漫画三章拼接+双击缩放、书签、仿真卷曲 Canvas2D、动画设置、小窗 PiP 三态/歌词/朗读控制、阅读统计 |
| 音频 | 音频缓存 P1/P2 落地（独立 audio-cache、首播后台整章落盘、配额淘汰）；AUD-1 荔枝离线修复 |
| 数据 | 现网数据在 `data/`（不入库）；备份兼容 Legado 备份格式（不含 CMS 项），全量备份包含本仓全部可备份项 |
| 桌面 | Electron 0.1.0；绿色 zip 为唯一发布形态；`YueDu.exe`（客户端）/ `YueDu-Server.exe`（服务+托盘）；portable 与安装器均不再作为发布形态 |

### 2.3 产物

- `apps/desktop/release/YueDu-0.1.0-win.zip` 117,672,808 B（2026-11-25 14:27 重打，由并行会话完成，内容未逐一复核）。
- `start-server.bat` 自 2026-11-24 起仅作开发者/兜底入口，不是官方启动方式。

---

## 3. 仓库结构

```
yuedu_PC/
├── apps/
│   ├── web/        # Vue 3 + Vite 前端（dev 5173，代理 /api -> 127.0.0.1:3000）
│   ├── server/     # Fastify 5 服务端（默认 3000，含 REST + SSE + 静态 dist）
│   └── desktop/    # Electron 35 桌面壳（YueDu.exe / YueDu-Server.exe）
├── packages/
│   ├── core/       # 契约、DOM、选择器、网络、沙箱、TTS、导出等共享内核
│   ├── engine-legado/   # Legado 书源引擎
│   ├── engine-maccms/   # AppleCMS/maccms 引擎
│   ├── engine-rss/      # RSS 引擎
│   └── facade/          # 统一门面 EngineHub
├── docs/           # live=当前有效 / rounds=逐轮 / logs=封存 / archive=快照 / ref=原始参考
├── scripts/        # 文档护栏、源医生、规则 lint、rounds 索引、探针校验
├── skills/         # 项目专用技能
├── tools/          # 小工具
├── tmp/            # 探针脚本与临时产物（脚本保留，输出可清）
└── data/           # 现网运行数据（不入库，不随发布）
```

> 上游 Legado 参考源码不在本仓（原 `others/` 已由用户删除）；需要对照语义时读 `F:\legado`（只读）。

---

## 4. 环境与常用命令

- Node ≥ 22.18；pnpm 11.24.0；TypeScript 5.9 strict；Fastify 5；Vue 3；Electron 35.7.5。

```powershell
pnpm install
pnpm -r typecheck
pnpm -r test
pnpm check:docs        # docs 体积/编号护栏
pnpm check:release     # 发布目录清洁检查
pnpm --filter @yuedu/server start     # 3000
pnpm --filter @yuedu/server dev       # 开发热重载
pnpm --filter @yuedu/web build        # 只重建前端 dist（无需重启 3000）
start-web-dev.bat                     # 5173 热更新，不碰 3000
pnpm --filter @yuedu/desktop start    # Electron 开发启动
pnpm --filter @yuedu/desktop dist     # 绿色包（release/）
pnpm --filter @yuedu/desktop dist:server  # 服务端形态
```

**热更新约定**：3000 无热更新。只改前端 → 重建 dist，不重启；改 `packages/core`、`packages/engine-*`、`apps/server` → 需重打 bundle 并重启 3000。release 只在日终打一次。

---

## 5. 验证状态（如实）

- 本次仅重写根目录文档，**未复跑 typecheck / test**；需要时按第 4 节命令现跑。
- 最近一次文档验收：`#880` 记录 `node scripts/docs-size.mjs` 0 超标。
- 2026-11-25 清理后探活：`GET http://127.0.0.1:3000/` 返回 **200**；`data/yuedu.db`、`data/kv.json` 均在。

---

## 6. 边界与不变量

- 发布包不含任何内置书源、CMS 源、源规则；不提供源规则内容。
- 不接 LLM 兜底；源医生为无 LLM 规则诊断。
- 服务端只绑 `127.0.0.1`；CORS 白名单；脚本沙箱隔离。
- `data/` 为现网数据，未经授权不改不删；不提交 `data/`、`apps/desktop/release`、`node_modules`。
- 提交纪律：不 push、不 amend、不使用 `git add -A`、不碰 `stash@{0}`（用户常设）。
- 阅读/播放/详情浮层仅关闭按钮或 ESC 关闭，点击外部不关闭。

---

## 7. 已知风险与限制

| 类型 | 内容 |
|---|---|
| 环境 | 本机 Node 子进程受限（`spawnSync`/`cmd.exe` EBUSY），L1 `java.ajax` 恒空；批量删除 >50 文件会被工具沙箱拦截 |
| 代理 | 本机 `http_proxy` 指向沙箱代理，curl 走代理而 Node fetch 直连；`/api/diag` 的 `env.proxyMismatch` 标识 |
| 站点侧 | 域名失效/限频/验签变更属真不可达，不得记成回归 |
| 性能 | `#477` 观察未结案；`TOC_CONC` 默认 4，`YUEDU_TOC_CONC=auto` 仅实验；DOM/L1/B2 默认关 |
| 环境瓶颈 | `data/` 在 HDD F:、页文件 HDD D:、物理内存 8GB；已定性为 CPU 份额争抢，环境治理（SSD/内存/Defender 排除）待拍板 |
| 未实测项 | 见 `docs/live/project-status.md` 的「本日未测到」，不得按已验证转述 |

---

## 8. 交接协议

1. 先读 [`docs/live/memory.md`](docs/live/memory.md)（铁律/偏好）、[`docs/live/handover-manual.md`](docs/live/handover-manual.md)（自举/诊断）、[`docs/live/backlog.md`](docs/live/backlog.md)（编号唯一源）。
2. 状态看 [`docs/live/project-status.md`](docs/live/project-status.md)，路线看 [`docs/ref/roadmap-2026-10-18.md`](docs/ref/roadmap-2026-10-18.md)。
3. 每轮新建 `docs/rounds/<日期>-<NN>-<短名>.md`；编号用 `node scripts/rounds-index.mjs --next`；完成项从 backlog 删行。
4. 收尾跑 `pnpm check:docs`，只改本轮相关文件，不批量 add。

> 根目录 [.agent-memory.md](.agent-memory.md) 是 30 秒恢复入口；本文件与 docs/live 冲突时，以 docs/live 为准。
