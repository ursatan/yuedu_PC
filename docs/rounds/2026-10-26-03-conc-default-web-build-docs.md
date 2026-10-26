# 2026-10-26-03 · #630/#631/#632 并发回退默认 4 · 修好 web build · 文档改增量记录

> 本轮起因：用户实测「目录仍 20-30s，甚至 50s」，并给了三条指令：
> ① 排查目录慢，若并发自适应没改善/更慢就**取消**；② 重新设计文档记录策略；③ 先修 `#631`。

## 0. 结论

| 事项 | 结论 |
|---|---|
| 目录 20-30s 的真因 | **不是自适应，也不是前端产物旧**：极可能是 **10-14 之前启动的旧进程**（bundle 只在启动时加载，重打不重启＝白打） |
| 并发自适应 | **默认已回退成 4**（`#509` 的老值），自适应改成显式开关 `YUEDU_TOC_CONC=auto` |
| 同机同时段实测 | 默认 4：目录段 **5.64 / 4.53 / 5.41s**；`auto`(16)：**4.43 / 3.28 / 2.85s**（1612 章） |
| `#631` web build | **已修**（不是打补丁，是断掉错误入口）：构建通过、包内 jsdom 归零 |
| `#632` 文档策略 | 改为**每轮一个文件**（`docs/rounds/YYYY-MM-DD-NN-*.md`）+ 编号体检脚本，**不再压缩旧表** |

## 1. 目录慢：先证伪三个假设

### 1.1 「前端产物旧导致目录慢」——不成立

前端只 import `@yuedu/core` 的**契约类型**与**纯函数**（`contract` / `highlight-rule-matcher` /
`site-customize` / `export`），目录求值在**服务端**跑。证据：在用户自己的 3000 上直接打
`/api/run/stream`（不经过前端），1612 章照样 5.0~5.9s ⇒ 慢在服务端，与 dist 新旧无关。

### 1.2 「并发自适应让它更慢」——同机实测**相反**

同一台机、同一 bundle、同一本书，交替各 3 次（1612 章，`[toc]` 行是新增的常开日志）：

| 档位 | 目录段耗时 | 选档日志 |
|---|---|---|
| 默认（`conc=4`） | 5.64s / 4.53s / 5.41s | `[toc] 1612 章目录 5.64s · conc=4 · fixed` |
| `YUEDU_TOC_CONC=auto` | 4.43s / 3.28s / 2.85s | `[toc] 1612 章目录 2.85s · conc=16 · worker · 探测 4ms` |

⇒ 自适应本身**是提速的（约 −40%）**。但用户的实际观感是变慢 —— 两者矛盾，只能解释为
**他测的那次跑的不是新 bundle**。核对进程：3000 的 node 进程创建于 **10:14:37**，而
`server-bundle.mjs` 在 10:10 才重打 ⇒ 10:14 之前看到的 20-30s 必然是**旧代码**。
（这正是 `#263` 那条纪律：`start-server.bat` 跑预打包 bundle，**重打不重启＝没改**。）

### 1.3 处理：按用户指令回退默认，但保留开关与证据

- 默认回到 **4**（`#509`）。理由：用户机器 4 核、同时跑浏览器 + 本服务 + 源巡检，
  满载下高并发的结构化克隆开销可能反转结论，而我无法在「他的满载瞬间」复现；
  按「没有把握就不改默认」处理。
- 自适应保留：`YUEDU_TOC_CONC=auto`（`#630` 的全部机制、7 条锁都还在，只是不默认开）。
- **新增一行常开日志**（这次排查看不到数字，就是缺它）：
  `[toc] 1612 章目录 5.41s · conc=4 · fixed` —— 目录段 ≥800ms 时打印，
  下次用户复现，cmd 窗口里直接能看到「目录到底花了多少 + 当前档位」。

## 2. `#631`：web build 坏了 3 天（真因是「入口选错」）

### 2.1 症状

```
"gunzipSync" is not exported by "__vite-browser-external", imported by packages/core/src/selector/java-net.ts
```

### 2.2 真因

`apps/web/src/utils/book-export.ts`（`#620` 导出功能）从**根入口** `@yuedu/core` 取
`buildEpub/buildTxt/...`。根入口 = `src/index.ts` = 整个 core ⇒ 连带把
`selector/js.ts → java-net.ts(node:zlib)` 与 `dom/index.ts(jsdom)` 拖进**浏览器**依赖图。
`export/` 那一层本来就是「零 Node 依赖」的纯函数（文件头写着），但 `package.json` 里**没有 `./export` 映射**，
所以只能从根入口拿。

### 2.3 修法（与仓内既有做法一致）

1. `packages/core/package.json` 增加 `"./export": "./src/export/index.ts"`；
2. `book-export.ts` 改成 `from '@yuedu/core/export'`，并写明「不许回根入口」的原因。

### 2.4 验证

- `pnpm --filter @yuedu/web build` **通过**（1m24s）；
- 构建日志里 `externalized` 警告 **0 条**（原来有 jsdom 的 `util`、`node:vm` 两条）；
- `dist/assets/index-*.js` 里 `jsdom` 出现 **0 次**；
- 前端包体积：主 chunk 3.23MB / gzip 1.07MB（不再夹带 jsdom）。

> ⚠️ 这条同时解释了「为什么前端三批改动（`#617`/`#618`、`#620`~`#625`、`#626`/`#614`）一直没进 dist」：
> 从 `#605` 起构建就一直失败，没人跑过 build。**修好后已重建 dist**（静态文件，不用重启服务）。

## 3. `#632`：文档策略改成「增量轮次」

### 3.1 原来的问题（量化）

`backlog.md` / `project-status.md` 有 **7500 非空白字符**的硬上限，而它们每轮都在**长**：
做完的任务留在表里 ⇒ 每轮都得手工压缩旧行。本轮光是压出 532 字符就改了三遍，
还顺手发现 `#629` 一直没归档。这类工作是 **O(历史)** 的，越往后越贵，且容易压丢信息。

### 3.2 新策略

```
docs/rounds/            ★ 新增：每轮一个文件，只追加、永不修改、**不限字数**
  2026-10-26-01-toc-perf.md
  2026-10-26-02-toc-concurrency.md
  2026-10-26-03-....md   ← 本文件
docs/live/backlog.md    只放**未完成**的编号（做完就从表里删，历史在 rounds 里）
docs/live/project-status.md  只放「现在是什么状态」，不再堆已完成列表
docs/archive/           旧快照（不变）
docs/logs/              旧 changelog（**冻结，不再新增**；新轮次一律进 rounds/）
```

规则：

1. **文件名**：`<日期>-<当天第几轮>-<短名>.md`（如 `2026-10-26-03-toc-default.md`）；
2. **标题行**：`# <日期>-<NN> · #<编号> <一句话>`（编号只写在标题行，正文里提到的不算新任务）；
3. **只追加**：一个文件写完就不再改（后续修正另起一轮，正文里写「修正第 X 轮」）；
4. **不设上限**：轮次文件是**历史事实**，不做压缩。要短的是 live 的"状态"，不是历史；
5. `backlog.md` 做完即删行 —— **不再有"已归档索引"手工表**；查历史用脚本：

```bash
node scripts/rounds-index.mjs          # 列全部轮次 + 编号体检 + 下一个可用号
node scripts/rounds-index.mjs --open   # backlog 里还没做完的
node scripts/rounds-index.mjs --next   # 只要下一个可用编号
```

6. `docs/logs/` 的旧文件保持原样（`check:docs` 里已标"封存"豁免），**新轮次不要往那写**。

### 3.3 本轮落地

- 新增 `scripts/rounds-index.mjs`：解析轮次文件名/标题 → 列轮次、算「下一个可用号」、
  校验同日序号重复、并交叉检查「backlog 说未完成但其实已有轮次做完」；
- `scripts/docs-size.mjs` 增加 `docs/rounds/` 分桶（**limit = null**，只统计不判超）；
- 两个 10-26 的旧 changelog 用 `git mv` 迁进 `docs/rounds/`（内容一字未改，只改标题行格式），
  `docs/logs/` 从此冻结。

## 4. 护栏

| 项目 | 结果 |
|---|---|
| `npx tsc -p packages/engine-legado --noEmit` | 干净 |
| `toc-conc-630.test.ts` | **8/8**（新增「默认必须固定 4」的断言，防默认值被悄悄改回去） |
| web build | 通过（见 §2.4） |
| 生产实测 | 见 §1.2（1612 章；两种档位各 3 次） |

## 5. 给用户的下一步

1. **重启 `start-server.bat`**（本轮改的是 core/engine ⇒ 必须重打 + 重启；bundle 已重打）；
2. 打开七猫任一长目录书，看 cmd 窗口那行 `[toc] … 章目录 …s · conc=…`：
   - 若 ≥5s：把 `YUEDU_TOC_CONC=auto` 加进 `start-server.bat` 再试（同机实测 −40%）；
   - 若仍是 20-30s 但 `[toc]` 那行很小 ⇒ 慢在别处（网络/渲染/重复请求），把那几行日志发我。
