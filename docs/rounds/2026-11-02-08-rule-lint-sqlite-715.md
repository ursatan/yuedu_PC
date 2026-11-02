# 2026-11-02-08 · #715 规则 lint 改读 SQLite：710 源 / 158 条（L001 11 · L002 26）

**日期**：2026-11-02
**编号**：`#715`
**改动面**：`scripts/rule-lint.mts`（重写语料层 + 补 L001/L002）、`scripts/__tests__/rule-lint-715.test.mts`（新增）、`package.json`（新增两个命令）
**未动**：`packages/**`（本轮无写权限，core 的 lint 表保持原样）、`data/**`（另一路正在改源数据）、`docs/live/backlog.md`

## 1. 结论（先看数字）

对当前 `data/yuedu.db` **只读**扫描（服务未停、WAL 正常读取）：

| 项 | 值 |
|---|---|
| 库内 `sources` 行数 | **763**（`raw` 坏行 0） |
| 实际扫描语料 | **710 源**（跳过 `vod`/MacCMS 53 源，与医生同口径） |
| 命中总数 | **158 条** |
| 其中 L001（解构参数缺括号） | **11 条 / 11 个源**（全部可自动修） |
| 其中 L002（不可见字符） | **26 条 / 20 个源**（全部可自动修） |
| 其余规则 | L008 27 · L009 67 · L010 11 · L011 3 · L007 11 · L006 2 |

L002 按码点汇总（同源同字段同码点合并为 1 条）：

| 码点 | 名称 | 出现个数 |
|---|---|---|
| U+200B | ZERO WIDTH SPACE | 46 |
| U+200D | ZERO WIDTH JOINER | 30 |
| U+3164 | HANGUL FILLER | 21 |
| U+200E | LEFT-TO-RIGHT MARK | 19 |
| U+00AD | SOFT HYPHEN | 16 |

典型命中（可直接定位）：

| 规则 | 源名称 | 源 id | 字段 | 命中 |
|---|---|---|---|---|
| L001 | ⚡📂点众阅读 | `https___asgportal.kkyd.cn` | `exploreUrl` | `.forEach([title, id, rankList, cateList] =>`（**4 参数**） |
| L001 | ⚡📂西瓜小说 | `https___xgmf.zuanqianyi.com` | `exploreUrl` | `.map([title,cid,list]=>`（**3 参数**） |
| L001 | 纵横中文网api[搜书专用] | `https___www.zongheng.com___zhbyjm7783` | `exploreUrl` | `.map([title, Id, id] =>`（**3 参数** ×2） |
| L002 | 🔞月色书屋 | `https___www.yuesewen.com` | `exploreUrl` | U+00AD×16 / U+200D×23 / U+200E×19 / U+200B×17（同一字段 4 条） |
| L002 | 🏷晋江文学【3.6 版本及以上】 | `https___m.jjwxc.net_channel_` | `ruleBookInfo.intro` | U+3164 ×4（模板里的「空格」） |
| L002 | 🌙 番茄酱 | `______-1en24rzesibkp` | `jsLib` | U+200D ×1（`"🤦‍♂️"` emoji 合成） |

> 说明：本轮只报告，**不改源**。L002 里的 emoji ZWJ（`👨‍💻`/`🤦‍♂️`）与 U+3164（排版用「空」字符）属于「删了可见文字会变」的形态，是否修由源侧决定；白名单只豁免「显式转义」形态，见 §3。

## 2. 迁移前 / 后差异

| 维度 | 迁移前（`#542` 实现） | 迁移后（`#715`） |
|---|---|---|
| 语料路径 | `data/imported-sources.json` + `data/sources/book-482/*.json` | `data/yuedu.db` 的 `sources` 表（`raw` 列） |
| 当前库结果 | **恒 0 源**（两个路径在 `#651` 后已删除） | **710 源 / 158 条** |
| 打开方式 | 读 JSON 文件 | `node:sqlite` `DatabaseSync(file, { readOnly: true })`；**不建表、不写 PRAGMA** |
| 源身份 | 文件名 / JSON 里的 `id` | `sources.id`（主键）；名称取 `sources.name`，空则回落 `raw.bookSourceName/sourceName/name` |
| 引擎分流 | 脚本内 `kindOf()` 自写一份 | 复用 core `sourceKindOf()`（`apiUrl`⇒vod、`sourceUrl`+文章规则⇒rss、其余⇒legado） |
| 坏数据 | JSON 解析失败静默跳过 | 计数并在 stderr 明确告警（`⚠️ N 行 raw 不是合法 JSON`） |
| 缺库 | 静默 0 源 | 明确报错 + 退出码 2（`源库不存在：…` / `没有可读的 sources 表`） |
| 输出定位 | 源名称 + 字段 | 源名称 + **源 id** + 字段 + **规则 id** + 片段（控制台 / `--json` / `--write` 三处一致） |
| `--only` 参数 | 只认逗号；Windows 下 pnpm 把逗号拆成空格 ⇒ 失效 | 逗号/分号/空格都认（`L001 L002` 也可） |

保留的原 CLI：`--write`、`--json`、`--fix-plan`、`--only`、`--limit`；新增 `--db <path>`（默认 `data/yuedu.db`，也可用环境变量 `YUEDU_SOURCE_DB`）与 `--selftest`。

## 3. 检出判据

### L001：解构参数缺括号（任意参数个数）

- **旧实现**：正则 `\.(map|forEach|…)(\s*\[(\w+\s*,\s*\w+)\]\s*=>` —— 只认 **2 个 `\w+` 参数**。
- **新实现**：`destructuringHits()` 先找 `.map(` / `.forEach(` / `…`，再对第一个实参做**方括号配对**（跳过引号内括号），
  接着要求 `]` 之后（可隔空白）紧跟 `=>`；参数个数 = 方括号内**顶层逗号数 + 1**（嵌套 `[title,{id,url}]` 按 2 个算）。
- **不命中**：`([a,b])=>`（已经正确）、`map([a,b])`（不是箭头函数）、`at([a,b]=>)`（方法名不在名单）。
- **补丁**：字节级，只在 `[` 前插 `(`、`]` 后插 `)`，空白与 `=>` 原样保留；`fix.search` 恒能在原文命中（单测锁住）。

### L002：全部零宽 / 不可见格式字符

字符集共 **39 个码点**（控制台每轮打印一行，`--write` 报告输出完整表）：

```
U+00AD SOFT HYPHEN                         U+200C ZERO WIDTH NON-JOINER
U+034F COMBINING GRAPHEME JOINER            U+200D ZERO WIDTH JOINER
U+061C ARABIC LETTER MARK                   U+200E LEFT-TO-RIGHT MARK
U+115F HANGUL CHOSEONG FILLER               U+200F RIGHT-TO-LEFT MARK
U+1160 HANGUL JUNGSEONG FILLER              U+202A..U+202E 双向嵌入/覆盖
U+17B4 KHMER VOWEL INHERENT AQ              U+2060 WORD JOINER
U+17B5 KHMER VOWEL INHERENT AA              U+2061..U+2064 不可见运算符
U+180E MONGOLIAN VOWEL SEPARATOR            U+2066..U+2069 双向隔离
U+200B ZERO WIDTH SPACE                     U+206A..U+206F 已废弃格式符
U+3164 HANGUL FILLER                        U+FEFF ZERO WIDTH NO-BREAK SPACE (BOM)
U+FFA0 HALFWIDTH HANGUL FILLER              U+FFF9..U+FFFB 注音/行间标注
```

**刻意排除**（删了会拆坏可见字符，属于真误伤）：变体选择符 `U+FE00–FE0F` / `U+E0100–E01EF`、emoji 标签字符 `U+E0000–E007F`。这与「删除所有不可见字符」的字面要求有冲突，取舍写在代码注释里：emoji 呈现优先。

**白名单判据（有意分隔符）**：同一字段文本里，若该码点存在**显式转义**
`\uXXXX` 或 `\u{XXXX}`，且转义位于**字符串字面量或正则字面量内** ⇒ 视为作者有意使用，整字段该码点不报。
- 字面量由 `literalSpans()` 扫出：跳过 `//`、`/* */` 注释；处理 `'`/`"`/`` ` `` 的反斜杠转义；`/.../` 仅在表达式起始位置（前一个有效字符是 `(` `[` `{` `,` `=` `:` `;` `!` `&` `|` `?` 或行首）才当正则。
- 判据边界（单测锁住）：转义只在**注释**里出现 ⇒ 不豁免；裸不可见字符即使在字符串里 ⇒ 仍报。
- 这是「减少误报」的启发式，不是完整 JS 解析器；拿不准就不豁免（误报比漏报更值得避免，但删错更糟）。

## 4. 复跑

```powershell
# 主命令（默认读 data/yuedu.db，只读）
pnpm check:lint

# 只看两类本轮重点
pnpm check:lint --only L001,L002

# 机器可读（stdout JSON；含 charset / scanned / skippedVod / broken / rows）
npx tsx scripts/rule-lint.mts --json

# 指定别的库
npx tsx scripts/rule-lint.mts --db <path>
$env:YUEDU_SOURCE_DB = '<path>'; pnpm check:lint

# 不碰库的自检 + 单测（CI 可跑）
pnpm check:lint:selftest
pnpm test:scripts

# 生成报告 / 补丁清单（本轮未跑：会写 docs/ref，不在本轮写权限内）
pnpm check:lint:write
```

## 5. 验证结果

| 命令 | 结果 |
|---|---|
| `pnpm check:lint` | 710 源（跳过 vod 53；库内 763 行）· 158 条；退出 0 |
| `pnpm check:lint --only L001,L002` | 37 条（L001 11 / L002 26） |
| `npx tsx scripts/rule-lint.mts --db data/no-such.db` | 明确报「源库不存在」并退出 2 |
| `pnpm check:lint:selftest` | 通过（L001 任意参数 / L002 39 码点 + 转义白名单） |
| `pnpm test:scripts` | **9/9 pass**（含临时 SQLite 夹具：装载 / 坏行计数 / 跳过 vod / 缺库缺表报错） |

`pnpm test`（根命令）现为 `pnpm -r test && pnpm test:scripts`，CI 跑根 `test` 时会连带跑本组单测；本轮未单独跑 `pnpm -r typecheck` / `pnpm -r test`（只改 `scripts/**` 与 `package.json`，不触及 workspace 源码）。

## 6. 改动文件

| 文件 | 要点 |
|---|---|
| `scripts/rule-lint.mts` | 语料改只读 SQLite；导出纯函数（`loadSourcesFromDb` / `scanSources` / `lintSourceEnhanced` / `destructuringHits` / `invisibleFindings` / `literalSpans` / `runSelftest`）；core 的 L001/L002 结果过滤后用增强版替换；`--db`/`--selftest`；输出补源 id 与规则 id |
| `scripts/__tests__/rule-lint-715.test.mts` | 9 条 `node:test`；纯函数 + 临时 SQLite 夹具，不依赖真实库 |
| `package.json` | 新增 `check:lint:selftest`、`test:scripts`；根 `test` 改为 `pnpm -r test && pnpm test:scripts`（CI 能跑到）；`check:lint` 原命令不变 |

## 7. 风险 / 观察项

1. **只读 + WAL**：`readOnly: true` 依赖 `-shm` 可读（服务运行时正常）。若服务已停且 WAL 未 checkpoint，只读打开可能失败 —— 报错会明确提示，不会静默 0 源。
2. **`--only` 的 Windows 逗号拆分**：pnpm 会传 `"L001 L002"`，已按空白兼容；直接 `npx tsx` 传 `L001,L002` 也可。
3. **L002 的 emoji/排版字符**：白名单只豁免显式转义；emoji ZWJ、U+3164 排版空格仍会报。若源侧认为这些是有意可见内容，需另行定「emoji 白名单」，本轮未做。
4. **`--write` 未执行**：产物写 `docs/ref/`，不在本轮写权限；需要报告时由有权限的一路跑。

## 8. backlog 变更建议（交总控合并，未直接改 `docs/live/backlog.md`）

```
#715 → 结案：scripts/rule-lint.mts 语料迁到 data/yuedu.db（只读），当前 763 行 / 扫 710 源 / 158 条；
        L001 支持任意参数个数（11 条），L002 覆盖 39 个零宽/不可见码点（26 条）+ 显式转义白名单；
        新增 --db / --selftest，pnpm test:scripts 9/9。
        证据：docs/rounds/2026-11-02-08-rule-lint-sqlite-715.md
        遗留观察：L002 对 emoji ZWJ / U+3164 排版空格仍报（需源侧拍板是否豁免）；
        --write 产 docs/ref 未跑。
```
