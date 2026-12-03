# 2026-12-03-09 · `#939` TVBox 缺 jar 分派：HTTP/CMS 直连 + 缺 jar 专项文案

> 症状：桌面端 95 个未分组 TVBox 源点进去统一报
> 「该分类没有内容——换一个分类或源。该源没有 jar 字段，无法加载 spider」。
> 真因：① 分诊只按 `.js` / `.py` / 裸类名三分，`type=3/4` 的 **http(s) CMS api** 也被归成 jar；
> ② 缺 jar 与「源本身没数据」共用同一句文案，用户无法区分是配置缺运行时还是站点坏了。

## 1. 代码

- `packages/engine-tvbox/src/config/triage.ts`
  - `Triage` 新增 `needsJar`：只有真正依赖外部 jar/spider 的类名站点才置 `true`。
  - `type 0/1`，以及 `type 3/4` 但 `api` 是 http(s)、非 `.js/.py/.jar`、非裸类名 → `runtime='cms'`、
    `status='ready'`；format 按 `type=0` / `ac=videolist` / `.xml` 线索取 xml，否则 json。
  - 裸类名 / `.jar` → `runtime='jar'` + `needsJar`，文案改为
    「该源需要 jar 但未提供（…；需 JVM 侧车加载）」，不再混入「源没有数据」。
- `packages/facade/src/importer.ts`
  - 单条站点先 `normalizeSite` 再分诊（与整份配置同一口径），并把 CMS（含 `type=3` 的 HTTP api）
    **投影成 `maccms`**；只有 class/jar 站继续入 `tvbox`。配置路径原本已投影，单条路径补齐。
- `packages/engine-tvbox/src/engine.ts`
  - 新增 `missingJarHint()`，home/category/search/detail/play 统一使用；
    `compile` 的 jar info 同步为缺 jar 文案。
- 测试：`triage.test.ts` 新增 type=3/4 HTTP CMS 直连、`needsJar` 文案断言；
  `importer-tvbox.test.ts` 新增单条 / 配置内 type=3 HTTP CMS 投影断言。

## 2. 真实数据归类（未重启 3000；临时 3201，用户数据目录副本）

数据来源：`%APPDATA%\@yuedu\desktop\yuedu-data`（981 源；tvbox 128 = **95 未分组** + 33 影视仓）。

| 类别 | 数量 | 依据 |
|-|-|-|
| 能直接取到数据（HTTP/CMS） | **0** | 95 条全是 `csp_*Guard` 裸类名，没有 http(s) api |
| 需要 jar | **95** | `jar` 字段均为空；真实 home 全部返回新文案「该源需要 jar 但未提供」 |
| 地址失效 | **0** | 9 条有 ext 数据地址（8 个唯一 URL）实测全部 HTTP 200 |

结论：这 95 条不是「纯 HTTP 源」，而是 **确实缺 Guard jar**（原配置的 `spider` 未随 `sites`
一起导入；本机缓存 / 仓库语料中也没有包含这些 Guard 类的 jar）。因此没有把「需 jar」伪造成「已修好」。

直连链路回归：把真实 CMS `https://api.dyttcj.com/api.php/provide/vod/` 按 `type=3` 单条导入，
落成 `maccms`（id `https___api.dyttcj.com_api.php_provide_vod_`），home 真实返回 **20 条** ——
证明 `type=3` 的 HTTP 源已走直连，不再被 jar 判死。

## 3. 已有 jar 链路（未改）

- `sidecar-jvm` / `SpiderRunner.java` 本次未改动。
- 33 条影视仓 jar 源真实 home：**11 条有数据**、20 条空（spider 自身口径）、2 条 spider 侧提示、
  0 错误；师兄源 detail 展开 **478 章**。
- 未重建 dist、未重启 3000；临时服务使用数据副本，不动用户库。

## 4. 验证

- `pnpm -r typecheck`：exit 0。
- `pnpm --filter @yuedu/engine-tvbox test`：**226 / 226**。
- `pnpm --filter @yuedu/facade test`：**171 / 171**。
- `node scripts/docs-size.mjs`：594 个 `.md`，超标 0。

## 5. 后续

95 条要恢复可用，需要原始配置里的 `spider`（Guard jar）地址，或改为重新导入带 `spider` 的完整配置；
详见 backlog `D16`。
