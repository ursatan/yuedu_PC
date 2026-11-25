# Agent-Handover 跨账号交接（换 WorkBuddy 账号继续开发）

> 摘要：这份文档让**任何账号**在**不依赖对话上下文**的前提下接手 `yuedu_PC`。切换账号后把 §1 的台词
> 粘给新账号即可；本账号日后接手时照 §7 回来。所有必需信息都在**仓库内**（`F:\yuedu_PC\docs\`）或本文件里。

---

## 1. 切换账号后，第一句话就说这句（可直接复制）

```
读 F:\yuedu_PC\docs\live\agent-handover.md，按「§2 新账号启动清单」逐步做：
★ 先做 §2.0 —— git status / git stash list / tmp 最新文件，查上一个账号有没有留下未提交的半成品；
再跑 §2.2 的环境检查命令，然后读 docs/README.md 与 docs/live/handover-manual.md，
最后按 docs/live/backlog.md §8 的顺序继续开发（编号唯一源就是它）。
上一个账号的最后状态见 docs/logs/agent-changelog-202609.md。
```

> 项目里还有一份项目自带的 agent 记忆文件：`F:\yuedu_PC\.agent-memory.md`（追加式），可一并读。

---

## 2. 新账号启动清单（每步都有可验证的产出）

### 2.0 ★★ 第一步永远是「先查残留」，不是「先开工」

上一个账号可能是**被 429 用量限制打断**的（2026-09-29 真实发生过：`#161` 代码写完、bundle 也重打了，
却在「端到端复核 + 提交」之前断了 ⇒ 工作区里躺着**未提交、未验证**的半成品）。
**照着「上一次提交」继续干活，会把这份半成品当成已完成，或者直接覆盖掉。**

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
git log --oneline -5      # ① 上次提交到哪
git status --short        # ② ★ 有没有未提交的残留改动（排除 ?? tmp/ 与 ?? .workbuddy/）
git stash list            # ③ ★ 有没有被 stash 的半成品
git diff --stat           # ④ 残留动了哪些文件
```

**判定与处置（照表走）**：

| 看到什么 | 说明 | 怎么做 |
|---|---|---|
| 无未提交改动 | 上一个账号收尾干净 | 直接按 `backlog.md` §8 的顺序开工 |
| 有改动、且**该任务的回归锁/探针能过** | 属「**做完没来得及提交**」（2026-09-30 `#161` 就是这种） | **先补齐验证 → 提交 → 归档三步**，再开新任务 |
| 有改动、但**测试/探针过不了**、或改动半个文件 | 属「**改到一半**」 | 先 `git diff > tmp/resume-<日期>.patch` 存档，再决定继续改还是 `git checkout -- <路径>` 回退 |
| `git stash list` 非空 | 上个账号临时收起的改动 | `git stash show -p` 看清内容再 `git stash pop`（**别直接 drop**） |

**还要查「产物新鲜度」**（代码改完了 ≠ 用户跑的是新行为）：

```bash
# 服务端 bundle 与前端 dist 的 mtime 是否**新于**对应源码
ls -l apps/desktop/server-bundle.mjs apps/web/dist/index.html
ls -l packages/engine-legado/src/engine.ts apps/web/src/components/ReaderOverlay.vue
# ★ 最硬的判据：拿本次改动新加的字符串去 grep 产物（0 ⇒ 产物是旧的）
grep -c "tocError" apps/desktop/server-bundle.mjs        # 例：#161 的标记
```

### 2.1 先确认「东西都在」

| 必须存在 | 路径 | 缺失怎么办 |
|---|---|---|
| 代码仓库 | `F:\yuedu_PC`（git 本地仓库，**无远端**） | 从备份/上一账号所在磁盘复制整个目录 |
| 参考源码（只读） | `F:\legado`（Kotlin/Android 上游） | 克隆 `LegadoTeam/legado`（**语义以它为准**）。⚠️ 上游源码**不入库**：曾放在 `docs/ref/legado-src/` 的摘录已于 2026-09-28 移除，需要对照就直接读 `F:\legado` |
| 语料 | `F:\yuedu_PC\data\sources\book-482\` | 已在仓库内 ✓ |
| 文档 | `F:\yuedu_PC\docs\{live,logs,archive,ref}\` + `README.md` | 已在仓库内 ✓ |
| **待办与编号** | ★ [`docs/live/backlog.md`](backlog.md)（**编号唯一源**：任务 `#141` 起 / 待拍板 `D1` 起） | 已在仓库内 ✓。**「下一步做什么」只看它** |
| 探针 | `F:\yuedu_PC\tmp\probe-*.mjs` **（不在 git 里！）** | 同机同盘 ⇒ 直接可用；换机器：先把 `F:\yuedu_PC\tmp\probe-*` 打包拷过去（清单见 `docs/ref/probe-inventory-20260928.md`） |
| 技能（Skill） | `C:\Users\SATAN\.workbuddy\skills\` | 见 §2.3 |
| 工作区记忆 | `F:\yuedu_PC\.workbuddy\memory\` | **已在仓库内 ✓**（2026-09-30 起固定到仓库，随 git 走）。见 §2.4 |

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

### 2.4 工作区记忆（**已固定到仓库内，不再需要复制**）

> ⚠️ **2026-09-30 起**：本项目的工作区记忆**固定在仓库里** ⇒ **`F:\yuedu_PC\.workbuddy\memory\`**
> （`MEMORY.md` + 按日 `YYYY-MM-DD.md` + `topics/`），**随 git 走**
> ⇒ 换账号 / 换机器 `git clone` 之后自然就在，**不需要再手工复制**。
> 下面的做法是旧做法（记忆还在 WorkBuddy 会话目录里时用的），留着只为看懂历史提交。

`WorkBuddy` 的工作区目录名是**会话时间戳**（如 `2026-09-05-22-36-09`），新账号会新建一个目录
⇒ **旧记忆不会自动出现**。当时要把这两样复制过去（powerShell）：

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

> 注（2026-11-25）：上文 `data/baseline/*.json` 历次基线（含 `2026-09-25-r3.json`）原文件已删除，现行保留 `bn*` / `r21..r28` / `bz*`。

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

- ★ **不新建分支**（用户 2026-09-28 定）：全部工作在 `main` 上，本仓也只有 `main`。
  用户 Add 的支线任务（源实测 / Web 体验修正）**不产生分支**。
- **支线完成即归档**：① `project-status.md`「已完成」留一行（含提交号）② `backlog.md` 把该条移到 §9
  只留「编号 + 一行结论 + 提交号」③ `logs/` 追加一条 ⇒ ④ **写明回到主线的哪一条编号**。
  规则全文见 `backlog.md` §0.3。**「支线做完就自然漂到下一个支线」是不允许的**。
- 提交：`git add <显式路径> && git commit`（**仓库无远端**，不需要 push）；信息三段式
  ——① 症状与判据（含实测数字）② 真因与上游出处 ③ 修法与回归测试。**别提交 `data/sources` 的批量产物**。
- 文档：**每次改动都要在 `docs/logs/agent-changelog-YYYYMM.md` 追加一条**（倒序，最新在上）；
  live 单文件 > 4500 字 ⇒ 先快照 `docs/archive/` 再精简；大段原始数据进 `docs/ref/`。
  ★ **待办清单只允许存在一份**（`live/backlog.md`），其它 live 文档只放指针。
- 批量任务：不得占满带宽（≤ 线路 30%）、静默后台跑、**跑批量期间禁止并发其它网络请求**。

### 4.5 环境限制（本机特有，别误判成代码问题）

- **沙箱禁止 spawn curl** ⇒ `java.ajax` 恒空、9 条测试恒失败（**环境非代码**）。
- **本机代理陷阱**：`curl localhost` 会被拦成 502；且某些外站响应会被网络层替换成占位短文案
  （实测 `route snapshot 不存在`）⇒ 见到不像站点的短文本先怀疑网络层。
- **后台进程会在工具调用结束时被回收** ⇒ 启动 + 探活/探针要放在**同一次调用**里。
- **探针在 `tmp/`（不入库）**；跨机器先打包 `tmp/probe-*`。

### 4.6 ★ 模型用量 429：规避 + 被打断后如何快速恢复

**429 长什么样**（原样出现过一次，2026-09-29）：
```
429 您的使用量已超出频率限制，将在 2026-09-30 18:34:43 UTC+8 重置，您也可以切换其他模型继续使用。
```
**它不是代码/环境问题，是模型侧的用量配额**；重置时间写在提示里，且**可以换模型继续**。
真正的风险不是「不能用」，而是——**它会在任意时刻把一个「改到一半/没提交」的工作区留给你**。

#### 规避（按性价比排序，前两条最重要）

1. ★★ **小步提交，把「未提交」窗口压到最小。** 本仓**无远端**，`git commit` 零成本 ⇒
   **一个可独立验收的单元做完就提交**（改代码 → 跑回归锁/探针 → `git add <显式路径>` → commit）。
   2026-09-29 那次损失 = 一个完整实现（代码 + bundle）卡在提交前被吞。
2. ★★ **文档锚点即时更新，别攒着。** 交付后立刻写 `logs/agent-changelog-YYYYMM.md` 一条 +
   `backlog.md` 的状态。**文档是唯一跨账号的锚点**；攒着写＝中断后没人知道进度。
3. **少读、精读**：定位用 `grep -n` / `sed -n 'a,bp'` 取片段，**不要整文件读**；
   长输出（构建日志、批量探针）**重定向到 `tmp/*.log`**，再 `grep` 取需要的几行 —— 别把整份日志灌进上下文。
4. **长任务后台 + 落盘**：`run_in_background: true`，证据一律写 `tmp/`。这样即使本轮被打断，
   产物还在（2026-09-30 的 A/B 证据 `tmp/r161/ab-*.log` 就是这么留下的）。
5. **换模型**：429 提示里明说了可以换模型继续 —— 换模型能立刻接着干（上下文里已有本次进展）。
   换账号则走 §2 清单（**注意 §2.0 先查残留**）。

#### 已经被 429 打断了，怎么 5 分钟恢复

```bash
export PATH="/usr/bin:/bin:$PATH"; cd /f/yuedu_PC
git log --oneline -5                      # ① 上次提交
git status --short                        # ② 未提交残留（见 §2.0 的处置表）
git stash list                            # ③ 有没有被收起的改动
ls -lt tmp/ | head -15                    # ④ ★ 中断点：tmp/ 里 mtime 最新的文件＝被打断的那一步
grep -n "^\[2026-" docs/logs/agent-changelog-202609.md | head -5   # ⑤ 文档锚点到哪一条
```

判「做到哪一步」的两个硬信号：
- **`git status` 里有源码改动** ⇒ 上一个账号正在改它；对照 `git diff` 与 `backlog.md` 里对应编号的
  「做法」，能看出是「差提交」还是「差一半」。
- **`tmp/` 最新文件的时间戳** ⇒ 与 `git log -1 --format=%ci`（上次提交时间）比对，
  两者之间的时间窗就是**未落盘的那一段工作**（2026-09-29：提交 22:13 → 代码 23:29 → bundle 23:35 → 断）。

> 处置原则与 §2.0 一致：**先补齐验证再提交，不要覆盖别人的半成品**。
> 若改到一半，`git diff > tmp/resume-<日期>.patch` **先存档**再动。

### 4.7 ★★ 工具回显完整性（2026-09-30 复现并定位机制）

**背景**：2026-09-30 第七轮真实发生过一次「工具回显事故」——Bash/Grep 的输出出现**命令与输出拼贴**、
**不存在的路径**、**互相矛盾的数字**，一度让人误判工作区状态；也正是它催生了 §2.0「先查残留」
与 §4.6「小步提交」。当时只留下了「回显不可信」的心得，**没找到机制**。2026-09-30 晚已复现并定位。

**机制（可复现，不是玄学）**：输出**过大**时回显被**头尾剪接**，而且**截断点落在行中间**。
复现（20000 行 / 317,779 字节，`seq` + `awk` 生成后 `cat` 直出）：

```text
ROW-00368-14453
RO                            ← 在这里**行中间**被掐断
... [truncated 287930 bytes] ...
486                           ← 从**另一行的中间**续上
ROW-18491-43405
```

⇒ 残片 `RO` / `486` 看起来就像「输出被拼贴」。更要命的是**同一个命令的头段与尾段来自不同行**，
所以「先 `head` 再看 `tail`」会得到两个**看似矛盾**的结论。

**决定性对照（同一份数据，两条通道）**：

| 通道 | 结果 |
|---|---|
| ① Bash stdout 直出 20000 行 | ❌ 被剪接（上例） |
| ② 落盘后用 `Read` 工具按**行号分页**读 | ✅ 连续正确：第 368 行 `ROW-00368-14453` · 第 369 行 `ROW-00369-22372` · 第 18490 行 `ROW-18490-35486` · 第 18491 行 `ROW-18491-43405` |

也可以反向确认：`sha256sum` 在 **shell 内**对真文件算出的摘要，与 `Read` 读回的内容一致 ⇒
**被破坏的只有「回显」，落盘的文件本身是好的**。所以「落盘 + Read」**不是安慰剂**，
它走的是**另一条通道**（行号分页，无剪接）。

**协议（照做即可）**：

1. ★ **判据先看有没有 `... [truncated N bytes] ...`** —— 出现它 ⇒ 这条回显**不得用于任何断言**，
   落盘重来：`cmd > tmp/x.txt 2>&1`，再用 `Read` 读。
2. ★ **绝不从被截断的回显里「补全」内容** —— 「编造路径 / 编造数字」就是这么来的。
   宁可说「这条没读全，我重取」，也不要猜。
3. 小输出可以直出（`git status --porcelain` · `git log --oneline -20` · `wc -l` · `ls` 数条）；
   **只要可能超一屏就落盘**。定位用 `grep -n` / `sed -n 'a,bp'` 取片段，别整文件灌进上下文。
4. **复核要走「另一个独立通道」**，不要同一命令再跑一次（同一通道会重复同一个错误）：
   `Read` 文件 / `git diff --stat` / **跑一次 build**（模板错、引用缺失都会红 ⇒ 最强的代码状态判据）/
   `git status --porcelain`。
5. ⚠️ **非 ASCII 在落盘日志里可能变乱码**（本次实测：vite 的 `✓` 变成 `鉁�`、分隔竖线 `│` 变成 `鈹�`
   —— UTF-8 字节被按 GBK 解读的典型形态）⇒ **要当判据的部分用 ASCII 标记**（`RC=0` / `BUILD_OK`），
   别把 emoji、制表符、框线字符放在判据位置上。
6. 多条命令**并行**时输出相邻、更容易串读 ⇒ **要用来断言的那条命令单独发一次**。
7. ★★ **正在被别的进程写入的文件，别用 shell 判断它「有没有内容」**（2026-09-30 实测）：
   后台探针在写 `tmp/e2e-164-probe3.log` 时，`wc -c` 报 **0 字节**、
   而 `Read` 工具读出来**已有 13 行**。⇒ 结论：**判「后台任务跑到哪」一律用 `Read`**，
   不要用 `wc -c` / `ls -l` 的大小，也不要因为它「是空的」就下「任务没启动」的结论。
   （同一条也适用于「日志里没有错误」这类否定判断：先确认你读到的**确实是那一份内容**。）

### 4.8 后台探针的「孤儿 chrome」陷阱（2026-09-30 踩过）

CDP 探针（`.mjs`）被 `timeout` 杀掉时，**SIGTERM 不会执行 `finally` 里的 `chrome.kill()`**
⇒ 留下孤儿 `chrome-headless-shell` **继续占着调试端口**。下一次跑：
`/json/list` 拿到的是**那个孤儿实例的陈旧页面** ⇒ 所有 `evaluate` 都对着一个没有应用的空白页，
表现为**挂死 + 日志空白**（看起来像产品坏了，其实只是连错了对象）。

处置（探针里已内置，见 `scripts/probe-164-read-style.mjs` 的 `CDP_PORT` 与「前置闸门」）：
1. **端口可配**（`CDP_PORT=9272`），别把端口号写死；
2. 起 chrome **之前**先探一次 `http://127.0.0.1:<port>/json/version`，**被占就直接退出并说明**；
3. 真遇到孤儿：`netstat -ano | findstr :<port>` 拿 PID → `taskkill /PID <PID> /F`
   —— ⚠️ **只杀 `chrome-headless-shell.exe`，别碰用户的 `chrome.exe`**（阅读器的登录窗走的是后者）。

---

## 5. 当前状态与下一步（**待办与编号见 [`backlog.md`](backlog.md)**）

- **引擎主干可用**；最近全量基线 `2026-09-25-r3.json`（622 源）；测试 629（620 通过 + 9 环境失败）。（原文件已于 2026-11-25 删除，现行保留 `bn*` / `r21..r28` / `bz*`）
- ★ **「下一步做什么」只看 [`backlog.md`](backlog.md)**（任务 `#141` 起 / 待拍板 `D1` 起）。
  `project-status.md` 从此只管目标 / 阻塞 / 已完成 / 里程碑，**不再维护待办清单** —— 两份必然漂移。
- **阶段 1.4（用户数据上服务端）主体已完成**（2026-09-28）：书架分组 · 书架 · 书签。
  策略唯一实现在 `apps/web/src/utils/server-sync.ts`；字段映射在 `apps/web/src/utils/user-map.ts`。
  **剩余 `#141`（观看记录）/ `#142`（目录）都卡在决断 `D1`/`D2`**（都是改数据模型 / 架构，不是换存储层）
  ⇒ **主线下一项 = `#143` 阶段 1.5 断网可用**。
- 接手要知道的几条硬事实（都踩过）：
  · `apps/web` 现在**有**类型检查了（`vue-tsc`，`pnpm -r typecheck` 覆盖 6 个包）。
    它首跑一次就抓出 5 个真 bug ⇒ **别省这一步**。
  · **类BU**：`node:sqlite` 读回时在第一个 NUL 处截断（实测写 52 读回 22）⇒
    **已在 `packages/core/src/user-store/sqlite.ts` 读取层统一防护**（`CAST(... AS BLOB)` 读回再还原；
    只 CAST TEXT 列；列名重复时不改写并留痕）。回归锁 `user-store-nul.test.ts`。
  · **类BS + 类BT**：`#111` 咪咕阅读目录 0 → 2069 章 —— **同一症状的两个独立缺陷，只修一条都没用**。
  · **探针纪律**：`probe-chain` 是「搜索 + 详情同进程、同一个 `variables`」⇒ **验不到跨阶段变量链**；
    凡涉及 `@put` / `@get` / `java.get` / `cache` 的源，必须用**两次独立 `/api/run`** 或重启过的实例验。
  · `[ajax:L1] ← 0 len=0` **一律先当环境**，别当结论。★ 2026-09-29 把这句落成了**前置判据**：
    **本机 Node 起不了任何子进程**（`execFileSync('curl')`/`spawnSync`/连 `cmd.exe` 都 `EBUSY`，
    而 bash 里 `curl` 是好的）⇒ L1 的 `java.ajax` 恒空。⇒ **凡 L1 层异常，先证「本机能否 spawn
    子进程」，再谈归因**（我据此把 Linpx 误判成引擎缺陷一次）。绕开办法＝让该源走 **worker 池**
    （`#158`）。另：**临时数据目录不带用户源变量** ⇒ 依赖源变量的源在新目录里**连搜索都挂**，
    探针要 `YUEDU_KV_FILE=<kv.json 副本>` 做种。
- **已定性「不做」的别重复发起**：类BR（量级已测 ⇒ 不划算）· 本地字典（有意不做）·
  站点侧（`#94` 七猫 / `#96` 晋江 / 网阅小说 / 蛋文库）—— 证据都在 `backlog.md` §7。
- **协议与源**：上游 Legado = **GPL-3.0**；本仓是**语义移植 / 逐条对齐**（不随包摘录上游源码）
  ⇒ 以 **GPL-3.0** 发布（`LICENSE` + `NOTICE.md`）。
  ★ **源**：**开发期继续入库**（便于回归），**发布正式版时才清** —— `YUEDU_RELEASE=1` 打包开关已做，
  自检脚本见 `#153`；**源只由用户自己导入 / 新建**，发布出去的 server / web / PC 端都不带源。
- **已关闭的历史工单**（别再当待办）：`#66`（契约类型来源，`aa934ba`）·
  `#131`（单本书改分组；入口＝书架 → 书卡标题栏「✕ 管理」→ 封面中间「▣ 分组」）·
  `#129`（类BP，`63d1c9a`）· `#95` · `#69`（腾讯漫画已修，另两个归源侧）· `#140`（机制已落地）。


---

## 6. 交接自检（新账号做完这几条才算接手成功）

- [ ] ★ **做过 §2.0「查残留」**：`git status --short` / `git stash list` / `ls -lt tmp/ | head` 都跑过，
      能说出「上一个账号有没有留下未提交 / 未验证的半成品」（**这一条比下面任何一条都重要**）
- [ ] `git log --oneline -3` 能看到历史；`node -v` ≥ 22
- [ ] 健康检查返回 `HTTP 200`（否则请用户起 `start-server.bat`）
- [ ] `pnpm -r typecheck` 无输出
- [ ] 读完了 `docs/README.md` + `docs/live/handover-manual.md` + `docs/live/backlog.md` + `docs/live/project-status.md`
- [ ] 能说出「四个铁律」与「改了服务端代码要做的四步」
- [ ] 至少跑通一个探针（如 `APP=http://127.0.0.1:3000 node tmp/probe-dict-html-unit.mts`）
- [ ] **能说清编号规则**：任务 `#141` 起、待拍板 `D1` 起，唯一源是 `docs/live/backlog.md`
- [ ] 知道当前**没有**「必须先问用户才能动手」的事项：需要拍板的只有 `D1`/`D2`/`D3`/`D4`
      （**报编号即可**），其余任务可直接开工

---

## 7. 本账号日后接手回来（往返交接）

0. ★ **先查残留**（§2.0）：`git status --short` · `git stash list` · `ls -lt tmp/ | head -15` ·
   `grep -n "^\[2026-" docs/logs/agent-changelog-202609.md | head -5`
   —— 先判「新账号是收尾干净，还是被 429 打断在提交前」。**有半成品就先补齐验证再提交，别覆盖。**
1. `cd /f/yuedu_PC && git log --oneline -20` —— 看新账号做了什么。
2. 读 `docs/logs/agent-changelog-YYYYMM.md`（**只追加**，倒序）—— 每次改动都有条目。
3. 读 `docs/live/backlog.md`（**编号唯一源**：`#141`+ 的完成/新增都能对上）+
   `docs/live/project-status.md`（已完成与阻塞）—— 判断主线是否被推进、支线是否都归档了。
4. 若新账号留下了 `docs/archive/*-snapshot-*.md`，说明它做过结构整理，以 live 为准、archive 备查。
5. 环境复查：§2.2 的三条命令 + `pnpm --filter web build`（确认 3000 上跑的是最新产物）。
6. 与用户确认「上次停在哪」，再按 `project-status.md` 的待办继续。

> **别丢的东西**：`tmp/` 探针（不入库）、`C:\Users\SATAN\.workbuddy\skills\` 技能、旧工作区记忆。
> 若新账号把 `docs/live/*` 精简过，本文档提到的路径仍应存在（旧路径会保留为指针文件）。
