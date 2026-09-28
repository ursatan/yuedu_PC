# Agent-Handover 跨账号交接（换 WorkBuddy 账号继续开发）

> 摘要：这份文档让**任何账号**在**不依赖对话上下文**的前提下接手 `yuedu_PC`。切换账号后把 §1 的台词
> 粘给新账号即可；本账号日后接手时照 §7 回来。所有必需信息都在**仓库内**（`F:\yuedu_PC\docs\`）或本文件里。

---

## 1. 切换账号后，第一句话就说这句（可直接复制）

```
读 F:\yuedu_PC\docs\live\agent-handover.md，按「§2 新账号启动清单」逐步做：
先跑 §2.2 的环境检查命令，再读 docs/README.md 与 docs/live/handover-manual.md，
然后按 docs/live/project-status.md 的「待办任务列表」继续开发。
上一个账号的最后状态见 docs/logs/agent-changelog-202609.md。
```

> 项目里还有一份项目自带的 agent 记忆文件：`F:\yuedu_PC\.agent-memory.md`（追加式），可一并读。

---

## 2. 新账号启动清单（每步都有可验证的产出）

### 2.1 先确认「东西都在」

| 必须存在 | 路径 | 缺失怎么办 |
|---|---|---|
| 代码仓库 | `F:\yuedu_PC`（git 本地仓库，**无远端**） | 从备份/上一账号所在磁盘复制整个目录 |
| 参考源码（只读） | `F:\legado`（Kotlin/Android 上游） | 克隆 `LegadoTeam/legado`（**语义以它为准**）。⚠️ 上游源码**不入库**：曾放在 `docs/ref/legado-src/` 的摘录已于 2026-09-28 移除，需要对照就直接读 `F:\legado` |
| 语料 | `F:\yuedu_PC\data\sources\book-482\` | 已在仓库内 ✓ |
| 文档 | `F:\yuedu_PC\docs\{live,logs,archive,ref}\` + `README.md` | 已在仓库内 ✓ |
| 探针 | `F:\yuedu_PC\tmp\probe-*.mjs` **（不在 git 里！）** | 同机同盘 ⇒ 直接可用；换机器：先把 `F:\yuedu_PC\tmp\probe-*` 打包拷过去（清单见 `docs/ref/probe-inventory-20260928.md`） |
| 技能（Skill） | `C:\Users\SATAN\.workbuddy\skills\` | 见 §2.3 |
| 工作区记忆 | `C:\Users\SATAN\WorkBuddy\<日期时间>\.workbuddy\memory\` | 见 §2.4（**新账号的工作区目录名不同，需要复制**） |

### 2.2 环境检查（三条命令，逐条跑）

```bash
export PATH="/usr/bin:/bin:$PATH"                 # 本机 PATH 会周期性丢 /usr/bin，每条 bash 命令都要前置
cd /f/yuedu_PC && git log --oneline -3            # 能看到提交历史（最新应是 docs/live/agent-handover 那次）
node -v                                           # 需要 ≥ 22
```

```bash
# 服务端是否在跑（★ 别用 curl localhost，本机代理会把它拦成 502）
node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>console.log('HTTP',r.status)).catch(e=>console.log('DOWN',e.message))"
# DOWN ⇒ 让用户双击 F:\yuedu_PC\start-server.bat（关窗即停）
```

```bash
cd /f/yuedu_PC && pnpm -r typecheck                # 期望：无输出
cd /f/yuedu_PC && pnpm --filter web build          # 前端构建（服务端按请求读 dist，构建完即生效）
```

> 想跑测试：`pnpm -r test` 期望 **629 条 = 620 通过 + 9 条环境失败**（沙箱禁止 spawn curl；判据
> `YUEDU_DEBUG_SYNCFETCH=1` 会看到 `spawnSync curl EBUSY`）。⚠️ core 失败会让 pnpm 提前退出，
> 想看全量就按包分别跑。

### 2.3 技能清单（`C:\Users\SATAN\.workbuddy\skills\`）

| 技能 | 用途（什么时候必须加载） |
|---|---|
| **`legado-source-triage`** | **修「一批书源实测报错」的固定流程**：清单 → 归因到缺陷类别 → 修引擎里对整类生效的能力（**不做源级补丁**） |
| **`yuedu-ui-probe`** | 写「真浏览器端到端探针」（CDP）的套路与踩坑：可复核断言、真鼠标合成、`click` 打公共祖先、`:deep` 与 `v-html`… |
| `legado-entity-contract` | 把上游 Kotlin 实体逐条提取为 TS 契约类型（字段名/默认值必须读源码，禁止按 grep 估算） |
| `pnpm-symlink-doctor` | pnpm 报 "Cannot find module" 但包确实声明了（symlink 损坏）时的修复流程 |

> 若新账号在**另一个 Windows 用户**下（看不到上面目录）：把整个 `skills` 目录复制到新用户的
> `C:\Users\<新用户>\.workbuddy\skills\`，或在 WorkBuddy 里重新安装同名技能。
> 不装技能也能干活 —— 但会丢掉「按类别修 / 探针套路」这些沉淀，建议装上。

### 2.4 工作区记忆（需要主动复制）

`WorkBuddy` 的工作区目录名是**会话时间戳**（如 `2026-09-05-22-36-09`），新账号会新建一个目录
⇒ **旧记忆不会自动出现**。把这两样复制过去即可（powerShell）：

```powershell
# 旧工作区记忆 → 新工作区（把 <新工作区目录> 换成新会话的目录名）
$src = "C:\Users\SATAN\WorkBuddy\2026-09-05-22-36-09\.workbuddy\memory"
$dst = "C:\Users\SATAN\WorkBuddy\<新工作区目录>\.workbuddy\memory"
New-Item -ItemType Directory -Force -Path $dst | Out-Null
Copy-Item -Recurse -Force "$src\*" $dst
```

**但真正的权威信息在仓库里**（`docs/live/*`），记忆只是补充 —— 所以即使新账号完全拿不到工作区记忆，
照本文档也能无障碍接手。

---

## 3. 项目地图（一屏看懂去哪找什么）

```
F:\yuedu_PC
  packages/core/            通用能力：contract(契约) / selector(规则求值) / net / sandbox / dom / diag
  packages/engine-legado/   Legado 书源引擎（engine.ts 主战场）
  packages/engine-maccms/   AppleCMS 影视引擎
  packages/facade/          hub：源注册/调度/用户数据
  apps/server/              Fastify REST + 静态托管 web/dist（端口 3000）
  apps/desktop/             Electron 外壳 + build-server.sh（打包 server-bundle.mjs）
  apps/web/                 Vue3 前端（阅读浮层 ReaderOverlay.vue / 播放器 PlayerOverlay.vue …）
  scripts/baseline.mjs      全量/定向基线（回归护栏）
  data/baseline/*.json      历次基线（**最近全量 = 2026-09-25-r3.json，622 源**）
  tmp/                      探针与临时产物（**被 .gitignore，不进版本库**）
  docs/                     ← 文档四区（见下）
```

| 想找什么 | 去哪（**都在仓库内，跨账号可见**） |
|---|---|
| 总索引 / 维护规则 | `docs/README.md` |
| **开工第一入口** | `docs/live/handover-manual.md`（跑起来 / 诊断工具箱 / 环境陷阱 / SOP） |
| 铁律 / 偏好 / 术语 / 环境常量 | `docs/live/memory.md` |
| 待办 / 阻塞 / 里程碑 | `docs/live/project-status.md` |
| 开发计划 / 移植路线（含回滚） | `docs/live/dev-plan.md` · `docs/live/porting-roadmap.md` |
| 引擎能力对照 / 接入契约 | `docs/live/legado-capability-matrix.md` · `docs/live/engine-integration-spec.md` |
| 变更记录（只追加） | `docs/logs/agent-changelog-YYYYMM.md` |
| 历史批次明细 / 旧版全文 | `docs/archive/`（含 `handover-changelog-20260928.md`，第 1~23 批） |
| 原始大块数据 | `docs/ref/`（能力矩阵全表 / Phase 0 基线 / 探针清单 / 上游 .kt 摘录） |

---

## 4. 交接协议（**必须遵守，不是建议**）

### 4.1 四条铁律（违反代价最高）

1. **不猜测、不虚构**：字段名/数量/默认值必须读源码逐条确认；第三方行为查文档。
2. **按类别修，不按源修**：实测清单先归因到**缺陷类别**，修引擎里对该类所有源生效的能力。
3. **判「站点侧」前必须有引擎内复现**（引擎自己发请求 + 用源自身公式复算 + 原样重放）。
4. **兜底必须留痕**（`warnOnce`/可观测；静默兜底是「反复出现的形同问题」的温床）。

### 4.2 交付纪律（改了服务端代码必须走完）

**改代码 → `sh apps/desktop/build-server.sh` 重打 bundle → 冒烟（**换端口** 3401/3402 起实例打接口，
别复用 3000：旧进程占端口会让新实例静默 `EADDRINUSE`）→ 明确告知用户重启 `start-server.bat`**。
只改前端 ⇒ `pnpm --filter web build`，**不用重启**（服务端按请求读 dist）。

### 4.3 汇报口径（用户明确要求）

**症状 → 真因 → 实测数字 → 提交号** 四件事；结论先行、干练直接、不铺垫。
把用户当 0 基础：概念打比方、命令可直接复制、每步有可验证产出。
**安装类任务重试 2 次仍失败 ⇒ 停手，交给用户本地安装**（给命令或国内镜像链接）。

### 4.4 Git 与文档纪律

- 提交：`git add <显式路径> && git commit`（**仓库无远端**，不需要 push）；信息三段式
  ——① 症状与判据（含实测数字）② 真因与上游出处 ③ 修法与回归测试。**别提交 `data/sources` 的批量产物**。
- 文档：**每次改动都要在 `docs/logs/agent-changelog-YYYYMM.md` 追加一条**（倒序，最新在上）；
  live 单文件 > 4500 字 ⇒ 先快照 `docs/archive/` 再精简；大段原始数据进 `docs/ref/`。
- 批量任务：不得占满带宽（≤ 线路 30%）、静默后台跑、**跑批量期间禁止并发其它网络请求**。

### 4.5 环境限制（本机特有，别误判成代码问题）

- **沙箱禁止 spawn curl** ⇒ `java.ajax` 恒空、9 条测试恒失败（**环境非代码**）。
- **本机代理陷阱**：`curl localhost` 会被拦成 502；且某些外站响应会被网络层替换成占位短文案
  （实测 `route snapshot 不存在`）⇒ 见到不像站点的短文本先怀疑网络层。
- **后台进程会在工具调用结束时被回收** ⇒ 启动 + 探活/探针要放在**同一次调用**里。
- **探针在 `tmp/`（不入库）**；跨机器先打包 `tmp/probe-*`。

---

## 5. 当前状态与下一步（详见 `project-status.md`）

- **引擎主干可用**；最近全量基线 `2026-09-25-r3.json`（622 源）；测试 629（620 通过 + 9 环境失败）。
- **待办主线**：**阶段 1.4 前端 localStorage → 服务端**（服务端 24 端点已就绪）。
  ⚠️ **它不该再挂 `#66`**：`#66` ＝「web 端**契约类型来源**」这一个拍板项 + 接线层，
  **2026-09-28 已核实完成**（`aa934ba` 依赖 + `apps/web/src/user-data.ts` 封全端点；`6169cd0` payload/schema）——
  **不要把它当待办**。
- **迁移已完成三个实体（2026-09-28）**：**书架分组 · 书架 · 书签**（策略见 `apps/web/src/utils/server-sync.ts`，
  字段映射见 `utils/user-map.ts`）。**剩余**：观看记录 / 目录 / 高亮 / 净化规则 —— 照同一套路接。
  ★ 三条必须照做的：① `main.ts` **mount 前 await** hydrate；② 推送方式按实体选
  （分组 `reconcile` 全量；书架/书签 `createPusher`→`pushDiff` 增量）；③ **契约里没有的字段**
  （`lastChapter.payload` / `progressSec` / `durationSec` / 书签 `sourceId`）由本地缓存**回填**。
  验收：`apps/web/tests/{server-sync,user-map}.test.ts` **22/22** · `scripts/probe-shelf-bm-sync.mjs` **真浏览器 26/26**。
- ★ **`apps/web` 现在有类型检查了**（`vue-tsc` + `typecheck` 脚本，`pnpm -r typecheck` 覆盖 6 个包）——
  首跑 20 条错误全修，**其中 4 条是真 bug**（详见 `project-status.md` 的「已完成」段）。
- ★ **新类别「类BU」**：`itemKey()` 用 `\u0000` 作分隔符，而 **`node:sqlite` 读回时在第一个 NUL 处截断**
  （实测写 52 读回 22；`WHERE k = ?` 用原值仍命中）⇒ 上服务端前必须 `encodeItemKey()` 转义。
  **同族风险**（其它自由文本字段）已挂账，**要不要在 `user-store/sqlite.ts` 统一防护需用户拍板**。
- 已修（不再是待办）：`#129` jsoup 属性选择器带冒号值 → **类BP**（提交 `63d1c9a`）；
  同批发现的 **类BQ**（jsoup `~=` 是正则 find，被当 CSS 空白分词 ⇒ 静默空，语料 100 处/59 源）→ 提交 `2713748`。
- **已量测并决定「不改」**：**类BR**（`=`/`^=`/`$=`/`*=` 的 trim+`equalsIgnoreCase` 差异）——
  语料 834 处里**规则值含大写仅 11 处 / 7 源（1.3%）**，且实测最能命中的 2 例**都是源侧过期**
  （起点/66书吧 `searchBook` 在 97KB 真实页命中 **0**；求书网 `describe`/`Other categories` 在 17KB 真实页**各 0**）
  ⇒ 完全对齐要改全部 834 处、换零个已证实故障。**再动手的前提是拿到一个「两边大小写确实不同」的真实源**
  （提交 `7ac2bea`；量级工具：`node scripts/scan-jsoup-attr-sel.mjs`）
- **2026-09-28 待办核查一轮**（用户要求「清理已完成待办」）—— 3 项其实已完成/已落地、2 项真因被改判：
  · `#95` **已完成**（`worker-pool.ts:612-640` 已有规则桥，`JAVA_RULE_API_RE` 强制 L1 已撤）
  · `#69` **拆分**：🏷🎨腾讯漫画**已修**（列表+详情都有 cover，经 `/api/proxy` 取图 200 / image/jpeg / 95160B）；
    📂网阅小说（域名 25s 超时）+ 🔞蛋文库（**源自己没写 cover 规则**）归**源侧**
  · `#140` **机制已落地**（`YUEDU_NET_MAX_BODY_MB` + 截断 + `warnOnce('net-truncated')` + 契约 `truncated` + 回归锁）
  · `#111` 真因改判：**不是**「bid 从哪 put」——bid 正常 put；真因是 `engine.ts:2748` 的守卫把 URL 形状的
    `tocUrl` 当「纯 URL」不求值，而 `fetchRuleUrl` 插值只认 `{{}}` 不认 `@get:{…}`（**类BS**，语料 2 源）
  · `#112` 症状已变：**搜索正常（46 条）**，详情才挂在 `resp.content.length`
  · 探针（**均为受 git 跟踪的脚本**）：`scripts/probe-69-covers.mjs`（封面三段验收）·
    `scripts/scan-bs-url-placeholder.mjs`（类BS 量级，**已收窄口径**）
- **已修（2026-09-28）**：**类BS + 类BT 两条一起 ⇒ `#111` 咪咕阅读目录 0 → 2069 章**。
  ⚠️ **同一症状是两个独立缺陷，只修一条都没用**（这条形态以前没记过，务必记住）：
  · **类BS**：`engine.ts` 的 `tocUrlIsRuleText` 守卫把 URL 形状的规则当「纯 URL」⇒ `@get:{…}` 原样发出
    （`interpUrl` 只认 `{{}}`）。修法加 `tocUrlNeedsRuleChain`；**刻意不含 `{{` 起头与 `<js>/@js:`**（都踩过）
  · **类BT**：`@get:{k}` 只读顶层 `variables`，不回落「按源持久变量」⇒ **同进程探针全绿、服务端跨请求为空**
    （Legado 里 `@get:{k}` 与 `java.get(k)` 是同一条链）。修法：上收为 `rule-analyzer.getVarValue` 唯一实现
  · 回归锁 `tocurl-rule-chain.test.ts`（3+1skip）· `get-variable-chain.test.ts`（6/6）
  · ★★ **探针纪律（新）**：`probe-chain` 是「搜索+详情同进程、同一个 `variables`」，**验不到跨阶段变量链**；
    凡涉及 `@put`/`@get`/`java.get`/`cache` 的源，**必须用两次独立 `/api/run` 或重启过的服务端实例**验
- **`#131` 已关闭**：入口＝书架 → 书卡标题栏右侧「✕ 管理」→ 封面中间「▣ 分组」（`ShelfView.vue:408-411`）。
  ⚠️ 此前判「用户答复与代码不符」是**误读**（把「管理」当成了 `/source-mgr` 源管理路由）
- **协议**：上游 Legado = **GPL-3.0**；本仓是其**语义移植/逐条对齐**（不再随包摘录上游源码，
  2026-09-28 已把 `docs/ref/legado-src/` 移除）⇒ 仍以 **GPL-3.0** 发布（保守选择 + 尊重上游）
  （`LICENSE` + `NOTICE.md` 已加）。⚠️ **「最终 git 版本不含任何源」与 `.gitignore` 现有约定冲突**，
  处理方式待用户拍板（源语料目前仍在 git 内）
- 其余待办：`#131`（单本书改分组入口，**动手前先问用户**；⚠️ 2026-09-28 用户答复与代码不符，见 `project-status.md`）·
  `#127`（explore `usedIndexes` 语义，先读 Legado 源码）· `#111`/`#112`（静默空长尾）·
  Phase 2（简繁转换/划线高亮/全文搜索）· Phase 3 主题系统（含 `#130`）· RSS 入口需先隐藏。
- **站点侧不修**：`#94` 七猫官方验签变更 · `#96` 晋江 jsLib 遮蔽 `Map`（已定性，不做源级 hack）。

---

## 6. 交接自检（新账号做完这几条才算接手成功）

- [ ] `git log --oneline -3` 能看到历史；`node -v` ≥ 22
- [ ] 健康检查返回 `HTTP 200`（否则请用户起 `start-server.bat`）
- [ ] `pnpm -r typecheck` 无输出
- [ ] 读完了 `docs/README.md` + `docs/live/handover-manual.md` + `docs/live/project-status.md`
- [ ] 能说出「四个铁律」与「改了服务端代码要做的四步」
- [ ] 至少跑通一个探针（如 `APP=http://127.0.0.1:3000 node tmp/probe-dict-html-unit.mts`）
- [ ] 知道待办里哪一项**必须先问用户**（`#131` 接口形态；⚠️ `#66` 的「契约类型来源」**已拍板且已落地**，别再问）

---

## 7. 本账号日后接手回来（往返交接）

1. `cd /f/yuedu_PC && git log --oneline -20` —— 看新账号做了什么。
2. 读 `docs/logs/agent-changelog-YYYYMM.md`（**只追加**，倒序）—— 每次改动都有条目。
3. 读 `docs/live/project-status.md` 与 `docs/live/porting-roadmap.md` —— 状态与路线是否被推进。
4. 若新账号留下了 `docs/archive/*-snapshot-*.md`，说明它做过结构整理，以 live 为准、archive 备查。
5. 环境复查：§2.2 的三条命令 + `pnpm --filter web build`（确认 3000 上跑的是最新产物）。
6. 与用户确认「上次停在哪」，再按 `project-status.md` 的待办继续。

> **别丢的东西**：`tmp/` 探针（不入库）、`C:\Users\SATAN\.workbuddy\skills\` 技能、旧工作区记忆。
> 若新账号把 `docs/live/*` 精简过，本文档提到的路径仍应存在（旧路径会保留为指针文件）。
