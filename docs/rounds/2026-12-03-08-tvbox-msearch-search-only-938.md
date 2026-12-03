# 2026-12-03-08 · `#938` TVBox `msearch:` 只搜源 + 封面连续多段 `@` 头

> 症状：TVBox 豆瓣推荐卡（`csp_Douban`）点开详情为空，提示像「源没数据」；卡片封面全部不显示。
> 真因：① `msearch:<id>` 是 TVBox 的「只搜」占位 id，spider 的 `detailContent` 返回 `null`，
> App 端行为是拿**片名**去搜同仓站点；② 豆瓣封面把 `@Referer=…@User-Agent=…` 串成**两段**，
> 旧解析只摘一段，剩余 `@Referer=…` 留在路径里 ⇒ 图片必然失败。

## 1. 引擎（`packages/engine-tvbox`）

- `engine.ts` 的 `detail`：`msearch:` 前缀直接返回 `chapters: []` +
  `tocError: '该源不支持详情，已跳转搜索'`，标题取 `payload.title`（不是 hash），
  不再落到 spider 的「返回空结果（详情未实现或站点无数据）」。
- `jar/response.ts` 的 `toUnifiedItems`：`msearch:` 卡片 `payload` 补 `searchOnly: true` 与
  `title`，前端不必重复猜前缀；正常 id 的 payload 保持原样。

## 2. 前端（`apps/web`）

- `utils/list-item.ts` 新增 `itemSearchOnlyKeyword()`：同时认引擎新写入的 `payload.searchOnly`
  与旧数据/旧服务端的 `msearch:` 前缀（3000 未重启也能工作）；非视频/脏数据返回空串，详情路径不变。
- `views/DiscoverView.vue`：仅视频卡判断；命中只搜卡先 toast「该源不支持详情，已跳转搜索」，
  再跳 `/search?q=<片名>&engine=<同引擎>&run=1`，不再进入详情。
- `views/SearchView.vue`：新增 `applyQueryEngine()`（锁定同引擎来源，清掉上次的类型/分组/单源收窄）
  与 `maybeSearchFromQuery()`（`run=1` 时即使同词/已有结果也重搜）；`watch` 同时监听 `q/engine/run`。
- `utils/search-scope.ts`：补 `tvbox: 'TVBox 影视'` 引擎标签。
- `utils/img.ts`：新增 `splitAtHeaderTail()`，按「`@` 后面是 `K=V`」逐段切**连续多段**请求头；
  值里的 `@`（用户名等）不误切，Legado 的 `,{...}` 选项尾巴原样保留。

## 3. 验证

- `pnpm --filter @yuedu/engine-tvbox test`：**223 通过 / 0 失败**（新增 msearch 详情与 payload 用例）。
- `pnpm --filter @yuedu/web test`：**782 通过 / 0 失败**（新增豆瓣双段头 + 只搜卡判据用例；
  首跑 1 条已知环境抖动，复跑全绿）。
- `pnpm -r typecheck`：exit 0。
- 未重启 3000、未单独重建 dist；产物与出包见 `2026-12-03-09-release-r4`。
