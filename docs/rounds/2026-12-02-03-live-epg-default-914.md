# 2026-12-02-03 · #914 纯 txt 直播源自动 EPG：AVBox 的内置 51zmt 链路

> 用户实测「平台直播」（`zb.php` 302 到 `iptv.txt`）在 App 端有完整节目单；
> 本仓此前只看 `lives[].epg` / 清单头 `x-tvg-url`，两者都没有就判「无从获取」。
> 约定：临时端口实测，不重启 3000、不重建 dist；不 push / 不 amend / 不用 `git add -A`。

## 1. AVBox 的真实来源（本地上游源码）

参考 `F:\AVBox\app\src\main\java\com\github\avbox\osc`：

| 文件 | 关键事实 |
|---|---|
| `ui/LiveEpgController.kt` | 用户没配 EPG 时用**内置地址** `http://epg.51zmt.top:8000/api/diyp/?ch={name}&date={date}`；显式地址请求失败后再回退这个内置地址 |
| `ui/LiveEpgParser.kt` | 查询名顺序：归一后的台名 → 空格前归一 → 空格前原文 → 原始名；CCTV 系列压成 `CCTV1` / `CCTV5+`；JSON 的 `HH:mm` 按 GMT+8 当天解析，`end<=start` 补一天；标题去掉 ` --免费使用`；`未提供/暂无` 视为无节目 |
| `util/EpgUtil.kt` + `assets/epg_data.json` | 频道名 → `epgid`/logo 的内置映射；仅在频道没有 logo 时作为首选查询名 |
| `util/live/TxtSubscribe.kt` | txt 清单只有「分组,#genre# + 频道,地址」，不产生 EPG 字段 |

结论：节目单不是从「影视仓配置」推导出来的，而是 App **内置的第三方节目单服务**按频道名查询。
截图里的 CCTV1 节目（00:49 人口、06:00 朝闻天下、08:36 生活早参考）与 51zmt 当天 JSON 完全一致。

## 2. 本仓实现

| 层 | 改动 |
|---|---|
| `apps/server/src/live-epg.ts` | 新增 `DEFAULT_EPG_TEMPLATE`、`normalizeDefaultEpgName`、`defaultEpgQueryNames`、`parseJsonEpg`、`buildDefaultEpgUrl`；`EpgService.lookupDefault` 按频道名逐台查询，8 并发 / 单请求 5s / 总预算 15s / 单次最多 300 频道；成功缓存 6h、失败负缓存 5min；`invalidate` 同步清默认缓存 |
| JSON 解析 | 兼容 `epg_data` / `data` / `list`；`HH:mm` 与 `yyyy-MM-dd HH:mm(:ss)` 都按 GMT+8；跨天补 24h；`channel_name=未提供` 整份丢弃（接口仍会返回 24 条占位节目） |
| 路由 `apps/server/src/index.ts` | 显式地址优先；**抓取/解析失败自动回退内置 51zmt**（Guovin 头部 `gh-proxy` 404 也走这条）；返回 `mode=configured/default`、`matched`、`fallbackFrom`；都失败时 reason 同时带上两侧原因 |
| Web `api.ts` / `LiveView.vue` | `LiveEpgResult` 增 `mode/matched/fallbackFrom`；页面记录请求结果，不再用「没有配置 EPG」笼统提示；区分「正在获取 / 请求失败：原因 / 内置节目单未匹配 / 配置节目单未匹配」 |

纯 txt 源没有 `epg` 时直接走内置；m3u 头部地址失效时先试显式、再回退内置，不再只显示「获取失败」。

## 3. 临时端口自查

```text
server: PORT=3123 YUEDU_DATA_DIR=tmp/live-epg-default-selftest-data
web:    vite --port 5196，YUEDU_API_PROXY=http://127.0.0.1:3123
```

| 源 | 结果 |
|---|---|
| 平台直播（155 频道 / txt） | playlist 820ms；EPG 1188ms，`available=true mode=default matched=73`；CCTV1综合 当前「朝闻天下」、下一档「生活早参考-特别节目(生活圈)2026-331」 |
| Guovin（1596 频道 / m3u） | 头部 EPG `gh-proxy…epg.gz` 仍 404；EPG 2276ms 自动回退，`mode=default matched=266`，`fallbackFrom=EPG 抓取失败：HTTP 404` |
| 浏览器（5196） | 「平台直播」选中 CCTV1综合 后，EPG 面板显示「正在播出 06:00 - 08:36 朝闻天下」与「下一档 生活早参考…08:36 - 09:22」，页面无「没有配置 EPG」 |

## 4. 测试与收尾

- `live-epg.test.ts` 新增 5 条：51zmt JSON（水印/跨天/`未提供`）、AVBox 频道名归一与查询顺序、默认查询当前/下一档 + 缓存 + invalidate、首个查询名无节目时换名重试、全失败时准确报「内置节目单（51zmt）请求失败」。
- `@yuedu/server test` 401 条、`@yuedu/web test` 745 条全过；`pnpm typecheck` 全工作区通过。

## 5. 边界

- 单次自动匹配最多 300 个频道（Guovin 1596 个，后 1296 个仍为 null）；超限不报错，页面按「未匹配」展示。
- 内置服务只提供当天节目，不做整日时间轴；接口仍只回当前/下一档。
- 51zmt 是第三方 HTTP 服务，失败已降级；若长期不可用，需要在源配置补显式 `epg`。
