# 2026-11-02-03 · #706 #543 应用 35 条 lint 补丁：33 条入库 / 2 条源已删 / L001 27→3、L002 9→1

**日期**：2026-11-02
**编号**：`#706`（对应 `docs/live/backlog.md` §5 的 `#543`）
**授权**：用户本轮**明确授权直接改源**（平时「源文件由用户手动改」的临时例外）
**补丁来源**：[`../ref/rule-lint-fix-plan-2026-10-20.json`](../ref/rule-lint-fix-plan-2026-10-20.json)（`#542` 产物，35 条）
**判据来源**：`packages/core/src/diag/rule-lint.ts` 的 `lintSource()`（未另写判据）

## 1. 先确认源存在哪：`data/yuedu.db`，不是文件

| 检查 | 结果 |
|---|---|
| `data/yuedu.db` 表 `sources` | **763 行**（`parseFail 0`） |
| `data/sources/`（`#651` 前的 1 源 1 文件目录） | **不存在** |
| `data/imported-sources.json`（`#651` 前的导入快照） | **不存在** |
| `apps/server/src/index.ts` 的 `SOURCE_DB_FILE` | `data/yuedu.db`；**仅当库为空**才从 `data/seed/bookSource.json` 导入 ⇒ 直接改库不会被 seed 覆盖 |
| `scripts/rule-lint.mts` 的语料 | 仍读上面两个**已退役**路径 ⇒ `pnpm check:lint` 现在跑出来是 **0 源**（本轮因此另写 DB 版 lint，见 §4） |

⇒ 补丁写进 SQLite（`data/yuedu.db` 的 `sources.raw`），**不碰任何文件源**。

## 2. 备份（改前）

- `data/yuedu.db.bak706-20261102-153946`（**12,423,168 字节**，`VACUUM INTO` 一致性快照，含 WAL 内容；被 `.gitignore` 的 `data/yuedu.db.*` 覆盖）
- 回滚：停服务后 `Copy-Item data/yuedu.db.bak706-20261102-153946 data/yuedu.db -Force`，删掉 `yuedu.db-wal`/`yuedu.db-shm`，再启服务。
- 说明：先拷过一份 `.db/-wal/-shm` 三件套到 `data/backup-706/`，但该目录**不在 `.gitignore` 里**（`data/backup-651/` 是逐目录列出的），会污染 `git status`；VACUUM 快照已是完整一致副本，故删掉三件套只留快照。

## 3. 应用明细（35 条；`--write` 实跑，22 个源行被更新）

| # | 类型 | 源名称 | 源 id | 字段路径 | 旧值 → 新值 | 结果 |
|---|---|---|---|---|---|---|
| 1 | L001 | 🍅木里书屋🍅 | `-` | `exploreUrl` | `.map([title,id]=>` → `.map(([title,id])=>` | SKIPPED（库中无该源，trash 也无） |
| 2 | L001 | 🍅木里书屋🍅 | `-` | `exploreUrl` | `.map([title,uri]=>` → `.map(([title,uri])=>` | SKIPPED（同上） |
| 3 | L002 | 🎨禁漫天堂 | `https___jmcomicqa.cc` | `exploreUrl` | `ZWJ(U+200D) ×2` → `⟨删除⟩` | APPLIED（**可见变化**，见 §5） |
| 4 | L002 | 🌈pixiv小说（免梯小说漫画） | `https___pixiv__.luoyacheng.ip-ddns.com_____` | `ruleContent.content` | `ZWSP(U+200B) ×1` → `⟨删除⟩` | APPLIED |
| 5 | L001 | 纵横中文网api[搜书专用] | `https___www.zongheng.com___zhbyjm7783` | `exploreUrl` | `.map([title, Id] =>` → `.map(([title, Id])=>` | APPLIED |
| 6 | L002 | 听友FM | `https___www.tingyou.fm_` | `ruleContent` | `ZWJ(U+200D) ×1` → `⟨删除⟩` | APPLIED（**可见变化**） |
| 7 | L001 | 📂宜搜小说（优） | `https___api.ieasou.com` | `exploreUrl` | `.map([tit,list]=>` → `.map(([tit,list])=>` | APPLIED |
| 8 | L001 | ⚡📂点众阅读 | `https___asgportal.kkyd.cn` | `exploreUrl` | `.forEach([rankName, rankId] =>` → `.forEach(([rankName, rankId])=>` | APPLIED |
| 9 | L001 | ⚡📂点众阅读 | `https___asgportal.kkyd.cn` | `exploreUrl` | `.forEach([subName, subId] =>` → `.forEach(([subName, subId])=>` | APPLIED |
| 10 | L001 | ⚡📂繁星小说 | `https___fapi.fanxxs.com` | `exploreUrl` | `.map([title,list]=>` → `.map(([title,list])=>` | APPLIED |
| 11 | L001 | ⚡📂繁星小说 | `https___fapi.fanxxs.com` | `exploreUrl` | `.map([title,cid]=>` → `.map(([title,cid])=>` | APPLIED |
| 12 | L002 | 🔞兽人小说站 | `https___furrynovel.com` | `ruleContent.content` | `ZWSP(U+200B) ×2` → `⟨删除⟩` | APPLIED |
| 13 | L002 | 🔞 Linpx | `https___furrynovel.ink` | `ruleContent.content` | `ZWSP(U+200B) ×2` → `⟨删除⟩` | APPLIED |
| 14 | L002 | 🎨🔞禁漫天堂 | `https___jmcomicui.net` | `exploreUrl` | `ZWJ(U+200D) ×2` → `⟨删除⟩` | APPLIED（**可见变化**） |
| 15 | L001 | 📘轻小说 | `https___lnovel.tw_` | `exploreUrl` | `.map([title,uri]=>` → `.map(([title,uri])=>` | APPLIED |
| 16 | L002 | 🏷晋江文学【阅读版本请用3.6版本及以上】 | `https___m.jjwxc.net_channel_` | `ruleBookInfo.intro` | `ZWSP(U+200B) ×4` → `⟨删除⟩` | APPLIED |
| 17 | L001 | 🏷书旗小说 | `https___ocean.shuqireader.com_1` | `exploreUrl` | `.map([title,list]=>` → `.map(([title,list])=>` | APPLIED |
| 18 | L001 | 📂小米阅读 | `https___reader.browser.miui.com_v2` | `exploreUrl` | `.map([title,b]=>` → `.map(([title,b])=>` | APPLIED |
| 19 | L001 | 📂小米阅读 | `https___reader.browser.miui.com_v2` | `exploreUrl` | `.map([title2,c]=>` → `.map(([title2,c])=>` | APPLIED |
| 20 | L001 | 📂小米阅读 | `https___reader.browser.miui.com_v2` | `exploreUrl` | `.map([title,categoryId]=>` → `.map(([title,categoryId])=>` | APPLIED |
| 21 | L002 | 🔞月色书屋 | `https___www.yuesewen.com` | `exploreUrl` | `ZWNJ(U+200C) ×25` → `⟨删除⟩` | APPLIED（**清单漏了同类 40 个**，见 §5） |
| 22 | L001 | ⚡📂西瓜小说 | `https___xgmf.zuanqianyi.com` | `exploreUrl` | `.map([title,list]=>` → `.map(([title,list])=>` | APPLIED |
| 23 | L001 | ⚡📂西瓜小说 | `https___xgmf.zuanqianyi.com` | `exploreUrl` | `.map([title,tid]=>` → `.map(([title,tid])=>` | APPLIED |
| 24 | L001 | ⚡📂全本小说 | `http___119.45.176.116_5006` | `exploreUrl` | `.map([title,b]=>` → `.map(([title,b])=>` | APPLIED |
| 25 | L001 | 📂顶点小说#6 | `http___api.anwaben.com___` | `exploreUrl` | `.map([title,id]=>` → `.map(([title,id])=>` | APPLIED |
| 26 | L001 | 📂顶点小说#6 | `http___api.anwaben.com___` | `exploreUrl` | `.map([tit1,category]=>` → `.map(([tit1,category])=>` | APPLIED |
| 27 | L001 | 📂顶点小说#6 | `http___api.anwaben.com___` | `exploreUrl` | `.map([tit2,id]=>` → `.map(([tit2,id])=>` | APPLIED |
| 28 | L001 | 📂顶点小说#6 | `http___api.anwaben.com___` | `exploreUrl` | `.map([title,cid]=>` → `.map(([title,cid])=>` | APPLIED |
| 29 | L001 | ⚡📂顶点小说 | `http___api.basusan.com_` | `exploreUrl` | `.map([title,id]=>` → `.map(([title,id])=>` | APPLIED |
| 30 | L001 | ⚡📂顶点小说 | `http___api.basusan.com_` | `exploreUrl` | `.map([tit1,category]=>` → `.map(([tit1,category])=>` | APPLIED |
| 31 | L001 | ⚡📂顶点小说 | `http___api.basusan.com_` | `exploreUrl` | `.map([tit2,id]=>` → `.map(([tit2,id])=>` | APPLIED |
| 32 | L001 | ⚡📂顶点小说 | `http___api.basusan.com_` | `exploreUrl` | `.map([title,cid]=>` → `.map(([title,cid])=>` | APPLIED |
| 33 | L001 | ⚡📂猫眼看书 | `http___download.biqugexsapp.com` | `exploreUrl` | `.map([title,B]=>` → `.map(([title,B])=>` | APPLIED |
| 34 | L001 | 📂传奇中文 | `http___www.cqzww.com___` | `exploreUrl` | `.map([title,list]=>` → `.map(([title,list])=>` | APPLIED |
| 35 | L002 | 📚书山聚合 | `____-1sodyoa1avng5a` | `ruleBookInfo.intro` | `ZWSP(U+200B) ×6` → `⟨删除⟩` | APPLIED（清单里的 `sourceId: ____` 现属**明月书阁**，按 name 解析纠正） |

解析口径：`id → identity → name`，但**必须 `name` 与清单一致**才采用。这条规则当场拦住了 `#640` 的折叠残留：
清单第 35 条的 `____` 在现在的库里是**明月书阁**（`ruleBookInfo` 为 `null`，按 id 改会直接报「字段缺失」）。

## 4. 核验（对 DB 跑 `lintSource()`，前后各一次）

`npx tsx tmp/probe706-lint-db.mts <out.json>`（763 源，同一份 `lintSource`，不新写判据）：

| 规则 | 改前 | 改后 | 说明 |
|---|---|---|---|
| L001 | **27** | **3** | 余 3 = 清单外新增源（见下） |
| L002 | **9** | **1** | 余 1 = 月色书屋（清单只覆盖 25/65） |
| L008 | 37 | 27 | −10 条是 L001 语法错连带（同一字段编译失败的次生结论） |
| L007 / L009 / L011 / L006 / L010 | 11 / 67 / 3 / 2 / 11 | 不变 | 本轮不动 |
| 有 finding 的源数 | 92 | **76** | |

**清单外残留（未改，等你拍板）**

| 源 | 字段 | 现象 | 原因 |
|---|---|---|---|
| 书旗小说（知秋）`https___ocean.shuqireader.com` | `exploreUrl` | L001 ×1 | 清单生成（10-20）之后才导入的源 |
| 🌙 番茄酱 `______-1en24rzesibkp` | `exploreUrl` | L001 ×2 | 同上 |
| ⚡📂点众阅读 | `exploreUrl` L16 | L008：`list.forEach([title, id, rankList, cateList] =>` | L001 的正则只认 2 参数形态，**3~4 参数解构**漏了 |
| ⚡📂西瓜小说 | `exploreUrl` L101 | L008：`list.map([title,cid,list]=>{` | 同上 |
| 纵横中文网api | `exploreUrl` L85/L126 | L008：`].map([title, Id, id] =>` ×2 | 同上 |
| ⚡📂繁星小说 | `exploreUrl` | L008 仍报 `Invalid or unexpected token` | 直接 `vm.Script` 编译**通过** ⇒ 疑似 lint 的片段切分/包装口径差异，未定位 |
| 🔞月色书屋 | `exploreUrl` | L002「40 个不可见字符」 | 清单只给了 ZWNJ(25)，还留 ZWSP×17 + ZWJ×23 |

## 5. 风险标注（已应用，**请实测**）

1. **emoji 合成序列被拆（#3 禁漫天堂 / #6 听友FM / #14 禁漫UI）**：删的 ZWJ 在 `👁‍🗨`、`👨‍💻` 里，删后变成两个独立 emoji。
   影响面：只影响**发现页标题文字/正文里的 emoji 显示**，不影响 JS 执行；属预期修法（L002 的定义就是删不可见字符）。
2. **#21 月色书屋只删了一类字符**：分类标题里原本塞了 65 个不可见字符做混淆，清单只覆盖 ZWNJ(25)；
   删后**可见汉字不变**、L002 仍会报 1 条。建议追加 `\u200B`/`\u200D` 的删除（同一字段，仍是字节级替换）。
3. **L002 是全局删除**：若某天有源把零宽字符当**分隔符**写进正则/字符串，删除会改语义。本轮 9 条逐条看过上下文，均为误入（emoji 合成、空行残留、`'\\n'+'​'` 拼接）。

## 6. 复现 & 证据文件

- `tmp/probe706-apply.mjs`（应用器，默认 dry-run，`--write` 落库；解析+命中+上下文全记录）
- `tmp/probe706-lint-db.mts`（对 DB 跑 lint，补 `pnpm check:lint` 的语料缺口）
- `tmp/706-lint-baseline.json` / `tmp/706-lint-after.json` / `tmp/706-apply-report.json`
- `tmp/probe706-l008.mjs`（4 源残余语法错定位）

## 7. backlog 变更建议（**不要直接改 backlog**，交总控合并）

```
#543 → 结案（应用侧）：35 条已应用 33 条（2 条源已删无法应用）；
        校验 L001 27→3、L002 9→1；余项拆出：
        · 追加补丁：月色书屋 ZWSP/ZWJ 40 个；点众/西瓜/纵横 3~4 参数解构 4 处；
          书旗（知秋）/番茄酱 3 处 L001（清单外新增源）
        · 繁星 L008 未定位（直接编译通过）→ 观察项
        完成证据：docs/rounds/2026-11-02-03-lint-patch-apply-706.md
#706 → 已用（本轮）
新增观察项：`scripts/rule-lint.mts` 的语料路径已退役（读 imported-sources.json + data/sources），
        对当前 SQLite 存储恒 0 源 ⇒ 需要改成读 DB 或明确废弃（建议单独立项）
```

## 8. ⚠️ 生效方式

源改动**无热更新**：必须**重启服务**（当前 3000 端口进程 PID 28100 是用户进程，未动）后才会重新装载这些 `raw`。
重启后建议实测：点众/西瓜/纵横/小米/顶点/传奇等的**发现页分类是否正常出条目**（L001 那批原本是 JS 语法错 ⇒ 发现页恒空）。
