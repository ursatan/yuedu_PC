# 2026-10-16 卷 2（卷 1 满 8000 字符轮转，承接卷 1）

### ① `#472` 全量基线交付（700 源：书源 600 / RSS 48 / CMS 52）
- **怎么跑**（用户口径：分段 + 提高并发 + 30 分钟内）：`.tmp-472/run-segments.mjs`
  100 源/实例换新端口（3230~3235）· 并发 20 · 独立 `YUEDU_DATA_DIR` 副本（不动 :3000 数据）
  ⇒ 700 源 **38 分钟**，进度增量落盘（`results.jsonl`）可续跑。
- **★ 三轮口径修正（不修，数字全是反的）**
  1. **CMS 终段 = `play` 不是 `content`**：maccms 引擎只有 home/category/search/detail/**play**
     （`packages/engine-maccms/src/engine.ts`）—— 首轮一律发 `content` ⇒ 52 个 CMS **100% 撞
     `UNSUPPORTED_ACTION@validate: content`**，看着像「CMS 全灭」，实为**量具错**。
     修：终段发 `play`（`extra.playRaw = chapters[0].payload.raw`），判据 = 返回 `url` 非空
     ⇒ 整批重跑后 CMS **0 通 → 23/52**。
  2. **订阅源正文 = `UnifiedContent.html`**：契约里 `html` 与 `paragraphs` **互斥**
     （`packages/core/src/contract/types.ts:309`）—— 只数段落数 ⇒ 真有正文的 RSS 全被判
     「正文空（0 段且无媒体）」。修：判据加 `html` 非空 ⇒ RSS **5 通 → 10/48**。
     （legado 的 `content` 只回 `paragraphs`、不产 `html` ⇒ 口径不受影响，600 个书源不用重跑。）
  3. **能力缺失 ≠ 故障**：`SOURCE_DISABLED@validate: exploreEnabled`（**用户自己关的发现开关**
     **130 个**）与 `发现规则为空`（源本来没有 `exploreUrl`，38 个）共 **168 段次**，
     与「RSS 无 `searchUrl`」同族记 **n/a**：不进站点侧 CSV、不算规则侧缺陷、不拉低通率。
  4. ★ **中文网络错误此前一条都认不出**：引擎报的是 `NETWORK@request ("Error: 连接被重置 …")`、
     `… TLS 证书已过期 …`、`… DNS 解析失败 …`、`正文页 HTTP 403/404` —— 分类正则只认 errno
     （ECONNRESET/ENOTFOUND…）⇒ **90 条真·站点侧**被当成规则侧，站点清单凭空少一大块。
     修：判据按中文描述逐条补齐（先 404/403，后 TLS/DNS/重置/超时）⇒ 站点侧 344 → **388 条**。
- **★ 并发 20 是不是把源压超时了？**（不然清单会误导用户删源）
  抽样 30 个「首轮含超时段」的源，用**并发 6 + 顺序打散 + 独立实例 3240** 复跑
  （`.tmp-472/recheck.mjs`）：**仍超时 20 · 通过 2 · 换成非超时失败 8**
  ⇒ 超时主要是**站点真慢/被墙**，不是我们压出来的，**清单可以照删**。
- **结果**（[汇总](../../live/baseline-472-summary.md) · [站点侧 CSV 263 行](../../live/baseline-472-site-side.csv) · [并发复检](../../live/baseline-472-recheck.md)）
  | 类型 | 源数 | 两链全通 | 通率 | 含站点侧 | 含规则侧 |
  | --- | ---: | ---: | ---: | ---: | ---: |
  | 书源 legado | 600 | 202 | 33.7% | 197 | 233 |
  | RSS 订阅 | 48 | 10 | 20.8% | 34 | 8 |
  | CMS 影视 | 52 | 23 | 44.2% | 24 | 8 |
  规则侧 TOP：**搜索 0 结果 96**（关键词是上游默认词「我的」，需换真实书名复测）·
  **分类 0 卡片 57** · **目录 0 章 47** · RULE_PARSE 34 · 正文空 25 · JS 运行期异常 17。
- **`sourceUrl` 曾全员空 / 剩 23 行**：`/api/sources` 对 maccms 既不下发顶层 `url` 也不下发 `raw`，
  而 id 是 `safeSourceId` **有损**压出来的（`[^\w.-]`→`_`，`:` 与 `/` 同形 ⇒ 不可逆）
  ⇒ 直接读数据副本 `imported-sources.json` 的 `raw.apiUrl` 补齐（现 **0 行缺失**）。
