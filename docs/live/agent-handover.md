# Agent-Handover 跨账号交接（WorkBuddy / 豆包 / Trae / Cursor 通用）

> ★ **文档总入口**：[`docs/README.md`](../README.md)（分区职责 · 各文档管什么 · 阈值护栏）。
>
> 让**任何账号/任何平台**在不依赖对话上下文的前提下接手 `yuedu_PC`；换账号/换平台后把
> [`takeover-prompts.md`](takeover-prompts.md) §1（首接）或 §2（再接手）**整段粘给新账号**。
> ⚠️ 2026-10-06（`#263`）瘦身：全文快照 → `../archive/agent-handover-full-20261006.md`（**内容一条未丢**）。

---

## 1. 接手台词 → 见 [`takeover-prompts.md`](takeover-prompts.md)

> **场景 A（首接）** = 项目对你是**全新的**（新账号 / 新平台 / 刚建的仓库）⇒ 粘 §1 提示词，走本文 §2 启动清单。
> **场景 B（再接手）** = 你**接手过**、中断了一段时间，期间别的账号/会话推进了项目（仓库还是那个，**进度已变**）
> ⇒ 粘 §2 提示词，走本文 §5 往返交接。
> 两段提示词都不依赖对话历史，且都要求先做「异常中断盘点」（429 / 积分 / 排队 / 断电后的四态判定，
> 见该文件 §3）；细节在 §2/§5，**这里不再复制第二份**（防漂移）。

---

## 2. 新账号启动清单（每步都有可验证的产出）

### 2.1 ★★ 第一步永远是「先查残留」，不是「先开工」

上一个账号可能是**被 429 用量限制打断**的（2026-09-29 发生过：`#161` 写完、bundle 也重打了，
却在「端到端复核 + 提交」之前断了 ⇒ 工作区躺着**未提交、未验证**的半成品）。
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
|-|-|-|
| 无未提交改动 | 收尾干净 | 直接按 `backlog.md` §8 的顺序开工 |
| 有改动、且**该任务的回归锁/探针能过** | 「**做完没来得及提交**」（2026-09-30 `#161`） | **先补齐验证 → 提交 → 归档**，再开新任务 |
| 有改动、但**测试/探针过不了**、或只改了半个文件 | 「**改到一半**」 | 先 `git diff > tmp/resume-<日期>.patch` 存档，再决定继续改还是 `git checkout -- <路径>` 回退 |
| `git stash list` 非空 | 临时收起的改动 | `git stash show -p` 看清内容再 `git stash pop`（**别直接 drop**） |

> ★ **异常中断（429 / 积分不足 / 排队 / 断电）** 在仓库里留下的就是上表的形态；四态速查与证据清单见
> [`takeover-prompts.md`](takeover-prompts.md) §3。判据优先级：**实测 > 工作区/产物事实 > 文档 > 记忆**。

**还要查「产物新鲜度」**（代码改完了 ≠ 用户跑的是新行为）：比较 `apps/desktop/server-bundle.mjs`、
`apps/web/dist/index.html` 的 mtime 是否**新于**对应源码；**最硬的判据**是拿本次改动新加的字符串去
grep 产物（0 ⇒ 产物是旧的）。

### 2.2 环境检查（三条命令）

```bash
export PATH="/usr/bin:/bin:$PATH"        # 本机 PATH 会周期性丢 /usr/bin，每条 bash 都要前置
cd /f/yuedu_PC && git log --oneline -3 && node -v          # 需要 Node ≥ 22
node -e "fetch('http://127.0.0.1:3000/api/sources').then(r=>console.log('HTTP',r.status)).catch(e=>console.log('DOWN',e.message))"
# ★ 别用 curl localhost（本机代理会拦成 502）。DOWN ⇒ 请用户启动 YueDu.exe --server-only（或开发兜底 start-server.bat）
cd /f/yuedu_PC && pnpm -r typecheck      # 期望：无输出
```

> 想跑测试：`pnpm -r --no-bail test`。★ `--no-bail` 必须在命令**前**：写成 `pnpm -r test --no-bail`
> 会被 pnpm 原样转交给脚本（日志里变成 `tsx --test … "--no-bail"`），pnpm 自己照样在第一个失败包处
> 停跑、后面的包直接不跑（10-22 实测两种写法都中过招）。10-22 实测 core **913** 条；
> 已知抖动两条，**单跑必过、都不是回归**：`#554`（server 真 Chromium）· core 全量偶发 1 条
> （`#557` 起：沙箱拒读 undici 常量）。分包口径见 manual §2.2。

### 2.3 先确认「东西都在」

| 必须存在 | 路径 | 缺失怎么办 |
|-|-|-|
| 代码仓库 | `F:\yuedu_PC`（本地 git；公开远端 `origin` = <https://github.com/ursatan/yuedu_PC>，只推 `public` 快照） | 从备份/上一账号所在磁盘复制整个目录 |
| 参考源码（只读） | `F:\legado`（Kotlin 上游，**语义以它为准**） | 克隆 `LegadoTeam/legado`。⚠️ 上游源码**不入库** |
| 语料 · 文档 · 记忆 | `docs/{live,rounds,archive,ref}` · 外部记忆（Trae 项目/用户记忆） | 文档在仓库内 ✓；**记忆不再随 git 走**（旧 `memory/` 已归档 `docs/archive/memory/`）；⚠️ 源语料（`data/seed/bookSource.json` 等）**不入库**，本地自备 |
| **待办与编号** | ★ [`docs/live/backlog.md`](backlog.md)（**编号唯一源**：任务 `#141` 起 / 待拍板 `D1` 起） | **「下一步做什么」只看它** |
| **引擎字段缺口** | [`docs/live/capability-inventory.md`](capability-inventory.md)（`#317` 起；`pnpm check:caps` 对不上 exit 1） | 改引擎字段/能力位前先跑一遍 |
| 探针 | `tmp/probe-*`（**不是全部不入库**：`.gitignore` 先 `tmp/*` 忽略，再用 `!tmp/*.mjs` / `!tmp/*.mts` / `!tmp/*.py` 白名单放行脚本 ⇒ 可复用脚本照常提交，`011a5f5`/`b184710`/`764569b` 都有 `tmp/probe*`；日志与一次性产物不入库） | 换机器时仍建议打包拷走未入库的（清单 `ref/probe-inventory-20260928.md`） |
| 技能（Skill） | `F:\yuedu_PC\skills` | 换 Windows 用户就把整个 `skills` 目录拷过去（见 §2.4） |

#### 发布到公开仓库（`public` 快照分支）

- **日常开发只在本地 `main` 提交**：1166 条历史（含早期源语料 blob）不对外、不改写。
- 公开侧不是整棵树的副本，而是**白名单**：用 `scripts/build-public-tree.mjs` 在临时索引里剔除
  `docs/`（只补回对外版 `docs/README.md`）、`.agent-memory.md`、`PROJECT_STATUS.md`、
  `memory/`、`skills/`、`tmp/`，再重建无父 `public` 并 force push：

```bash
# 1) 生成过滤后的 tree（默认取 HEAD；也可传 ref）
TREE=$(node scripts/build-public-tree.mjs main)
# 2) 用该 tree 造无父提交，让 public 指向它
git branch -f public $(git commit-tree "$TREE" -m "chore: 公开快照（不含源语料/构建产物/内部文档）")
# 3) 推公开仓库的 main
git push --force origin public:main
```

- 对外文档只有三份：根 `README.md`、`NOTICE.md`、`docs/README.md`（由 `docs/README.public.md` 顶替）；
  改对外说明就改 `docs/README.public.md`，不要新建 `docs/ref` 之类目录。
- 公开树必须干净：`data/seed/`、`data/jslib-mirror/`、`*.db`、`release-*` 等由 `.gitignore` 拦住；
  推前用 `git ls-tree -r public --name-only -- docs` 确认只剩 `docs/README.md`，作者应是 `ursatan <yoursatan@live.com>`。
- 本机曾出现过「account suspended」假 403：根因是 Windows 凭据管理器里的旧 token；
  `cmdkey /delete:LegacyGeneric:target=git:https://github.com` 后重新登录即恢复（网络与仓库本身正常）。

### 2.4 技能清单

`legado-source-triage`（修一批源报错的流程）· `yuedu-ui-probe`（CDP 探针套路）· `yuedu-batch-baseline`
（批量基线纪律）· `legado-entity-contract` · `numbered-backlog-workflow` · `pnpm-symlink-doctor` ·
`tool-echo-integrity`。换 Windows 用户就把整个 `skills` 目录拷过去；不装也能干活，但会丢掉沉淀。

---

## 3. 交接协议（**必须遵守**；全文已分册，这里只留摘要与指针）

- ★ **四条铁律 + 交付四步 + 批量任务纪律** → [`memory.md`](memory.md)。
- ★ **Git / 文档纪律** → [`notes-collab.md`](notes-collab.md)：**不新建开发分支**（全部工作在 `main`；
  `public` 仅作公开快照）·
  **每轮小步提交** · **收尾同步五处** · 长度阈值与 `pnpm check:docs` 护栏。
- ★ **环境限制（本机特有，别误判成代码问题）** → [`notes-env.md`](notes-env.md) 全文：沙箱禁 spawn curl
  （`java.ajax` 恒空）· 代理把 `curl localhost` 拦成 502 · 后台进程在工具调用结束时被回收 ·
  探针在 `tmp/` 不入库 · 沙箱批量删除保护拦 web build。
- ★ **汇报口径（用户明确要求）**：**症状 → 真因 → 实测数字 → 提交号** 四件事；结论先行、干练直接、
  不铺垫。把用户当 0 基础：概念打比方、命令可直接复制、每步有可验证产出。
  **安装类任务重试 2 次仍失败 ⇒ 停手，交给用户本地安装**（给命令或国内镜像链接）。
- ★ **支线完成即归档（三步 + 回归主线）**：① `project-status.md` 留一行 ② `backlog.md` 移到已归档索引
  ③ **本轮 `rounds/` 文件**（含回到主线的哪一条编号）。全文见 `backlog.md` §0。
- ★ **取号必须串行或先占位**（11-06 实测：`#816`/`#818` 各被两个并行任务用过）：动工前用
  `node scripts/rounds-index.mjs --next` 取号，并**立刻把号写进 `docs/rounds/` 文件标题占位**；
  并行会话以「标题行先落盘」为占号成功判据，后写者改号。改号只修文档（文件名/标题/索引），
  **不 amend 已提交历史**（commit message/源码注释里的旧号按历史事实保留）。
  ★ 11-07 再实测：`#846` 被「动画三项」与「音色筛选」同日争用，`#840`/`#849`/`#853`/`#854`/`#855`
  连环顺延；**先占位再动工**是唯一有效解。★ 11-08 一次取 `#869`~`#871`（release-816 / 书架发现页 / 日终），
  无并行争用；`#859` 无独立 rounds（并入 `11-07-21` 追加）。

### 3.1 接手要知道的几条硬事实

- **类BS + 类BT**：`#111` 咪咕阅读目录 0 → 2069 章 —— **同一症状的两个独立缺陷，只修一条都没用**。
- **`apps/web` 有类型检查**（`vue-tsc`，`pnpm -r typecheck` 覆盖 7 包）—— 首跑就抓出 5 个真 bug，别省。
- **协议与源**：上游 Legado = **GPL-3.0**，本仓**语义移植**（不随包摘录上游源码）⇒ 以 GPL-3.0 发布；
  **源语料一律不入库**（书/漫画/影视/RSS 的规则文件与 jsLib 镜像都不进公开仓库，本地自备）；
  发布正式版前再跑 `YUEDU_RELEASE=1` + `pnpm check:release` 自检（判据见 `dev-plan.md` §7）。
- **已关闭的历史工单别再当待办**（`#66`/`#131`/`#129`/`#95`/`#69`/`#140`）→ `backlog.md` §9。
- **Document PiP 平台限制**：不能窗口透明 / 去浏览器标题栏 / 点击穿透；桌面 WCO 无运行时移除按钮 API
  （只能 0 高）—— 别再当 bug 排（`rounds/2026-11-08-10`）。

### 3.2 四条工具侧陷阱

- ★ **模型用量 429**：它是**模型侧配额**（有重置时间、**可换模型继续**），真正的风险是**在任意时刻留下一个
  「改到一半 / 没提交」的工作区**。规避（小步提交 · 文档锚点即时更新 · 长任务后台落盘）见
  [`notes-collab.md`](notes-collab.md) 「模型用量 429」+ 本文 §2.1 处置表。
- ★ **工具回显完整性**：输出过大时被**头尾剪接**且**截断点落在行中间** ⇒ 残片看着像「命令与输出拼贴 / 假路径 /
  矛盾数字」。**判据**：出现 `... [truncated N bytes] ...` ⇒ 该回显**不得用于任何断言**，落盘重来
  （`cmd > tmp/x.txt 2>&1` 再 Read）；**绝不从被截断的回显里「补全」内容** → 技能 `tool-echo-integrity`。
- ★ **后台探针的孤儿 chrome**：探针被 `timeout` 杀掉时 `finally` 的 `chrome.kill()` 不执行 ⇒ 孤儿
  `chrome-headless-shell` 占调试端口 ⇒ 下次连到**陈旧页面**（挂死 + 日志空白）→ [`notes-probe-ui.md`](notes-probe-ui.md) §六。
- ★ **工具改写造成的 BOM 倍增 / 整文件假 diff**（10-22 实测 7 个文件中招）：编辑器保存时给已有 BOM 的文件
  **再补一个 BOM**（`ef bb bf ef bb bf`），或把 CRLF 文件**整文件转成 LF** ⇒ `git diff` 像「整文件改了」
  实际内容零变化，**真改动被噪声埋掉**。判据：`git ls-files --eol` 看行尾属性；`git diff --stat` 出现
  「1 个文件 88 行」先疑 EOL。处置：**只还原不硬扛**（`git checkout -- <路径>`）；改文档前先探行尾，
  本仓部分 changelog 是 CRLF/mixed，按原样续写（技能 `numbered-backlog-workflow` 同训）。

---

## 4. 交接自检（做完这几条才算接手成功）

- [ ] ★ **做过 §2.1「查残留」**，能说出「上一个账号有没有留下未提交 / 未验证的半成品」（**最重要**）
- [ ] `git log --oneline -3` 有历史 · `node -v` ≥ 22 · 健康检查 `HTTP 200` · `pnpm -r typecheck` 无输出
- [ ] 读完 `README.md` + `handover-manual.md` + `backlog.md` §1 + `project-status.md` + **`../ref/roadmap-2026-10-18.md`**
- [ ] 能说出「四条铁律」与「改了服务端代码要做的四步」；能说清编号规则（`#141` 起 / `D1` 起，源 = `backlog.md`）
- [ ] ★ 能说出**当前主线是路线图的 P0~P4**（不是 `Phase 1~8` —— 那是历史阶段，10-06 就走完了）
- [ ] 至少跑通一个探针（如 `APP=http://127.0.0.1:3000 node tmp/probe-dict-html-unit.mts`）

---

## 5. 本账号日后接手回来（往返交接 = §1 场景 B 的详细步骤）

0. ★ 先查残留（§2.1）—— 先判「新账号是收尾干净，还是被打断在提交前」；**有半成品先补齐验证再提交，别覆盖**。
1. `git log --oneline -20` 看新账号做了什么；读 `docs/rounds/` 最新几个文件（**只追加、按日期序**）。
2. 读 `backlog.md`（编号唯一源）+ `project-status.md` —— 判主线是否推进、支线是否都归档了。
3. 环境复查：§2.2 三条命令 + `pnpm --filter web build`（确认 3000 上跑的是最新产物）；与用户确认「上次停在哪」，
   再按 `backlog.md` §8 的原则继续。

> **别丢的东西**：`tmp/` 探针（不入库）、`F:\yuedu_PC\skills\` 技能。
> 若新账号把 `docs/live/*` 精简过，本文档提到的路径仍应存在（旧路径会保留为指针文件）。
