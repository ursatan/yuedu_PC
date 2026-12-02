# 2026-12-02-07 · #914 直播 JSON 清单 + 同频道多线路自动换线

> 承接 `rounds/2026-12-02-06`。真实配置里已经出现 JSON 播放清单，且 JSON 源的 `type`
> 仍写 `0`（与 txt 相同），因此解析只能**按内容嗅探**；同一频道又常有 `urls[]` 多条线路。
> 约定：临时端口自查，不重启 3000、不重建 dist；不 push / 不 amend / 不用 `git add -A`。

## 1. 多线路模型（服务端）

`apps/server/src/live-playlist.ts`：

| 字段 | 口径 |
|---|---|
| `url` | 主线路，恒等于 `urls[0]`，保留旧数据/旧前端兼容 |
| `urls` | 同一频道的线路列表；只有一条时省略，消费方按 `urls ?? [url]` 兜底 |
| `tvgName` | 新增：m3u `tvg-name` / JSON `tvgName`，作为 EPG 名称匹配辅助键 |

去重仍按「分组 + 主线路」；`rtmp/rtsp` 等非 http(s) 线路在解析期丢弃。m3u/txt 行为不变。

## 2. JSON 清单解析（按内容，不看 `type`）

`parseLivePlaylist` 先做内容嗅探：`{` / `[` 起头且 `JSON.parse` 成功 ⇒ `format: 'json'`；
解析失败但看起来是 JSON ⇒ 返回空 JSON 清单，不落入 txt 解析产出假频道。

已覆盖的四种写法（单测逐条锁定）：

| 形态 | 样例 |
|---|---|
| 数组 | `[{"name":"央视","channel":[{"name":"CCTV-1","urls":["https://…"]}]}]` |
| 对象 | `{"group":"卫视","channels":[{"name":"湖南卫视","urls":["https://…"]}]}` |
| `groups` 包装 | `{"groups":[{"name":"央视","channel":[…]}]}` |
| `lives` 包装 | `{"lives":[{"name":"CCTV-5","urls":[…]}]}` / `{"lives":[{group,channels}]}` |

可选字段兼容：`logo` / `tvgLogo` / `tvg-logo`、`tvgId` / `tvg-id`、`tvgName` / `tvg-name`；
`channel` 写成单个对象也接受；相对线路地址按清单地址补全；无 `name` 时回退 `tvgName`。

## 3. Web 自动换线（`apps/web/src/views/LiveView.vue`）

- 当前频道按 `urls[]` 顺序播放，默认第 0 条；播放器 `error` 后自动 `+1`，并回报
  「线路播放失败，已自动切换（2/3）」；全部失败时回报「全部 N 条线路均无法播放」。
- 播放区底部显示「线路 1/N」与「换线」按钮（多线路时才出现），共用同一个
  `switchLine(reason)` 入口：`error` / `manual` / `timeout`。
- 预留 `lineTimeoutMs`（默认 0 = 关闭）：非 0 时按当前线路起播计时，`ready` 清除，
  超时走同一个 `switchLine('timeout')`。后续设置项只需改这个值即可启用超时换线。
- 换源/刷新清单后把线路下标夹回有效范围，避免新清单线路变少时播放空地址。

## 4. 自查（临时端口，未碰 3000 / dist）

```text
fixture: 127.0.0.1:4147（array/object/groups/lives/broken 五份 JSON）
server :  127.0.0.1:3147，tsx 源码启动，YUEDU_DATA_DIR=tmp/live-914-json-data
```

`tmp/live-914-json-check.mjs` 结果：

| 场景 | 结果 |
|---|---|
| 数组形态 | `format=json`、2 频道、`url`=首条、`urls` 两条、`logo/tvgId/tvgName` 全带出 |
| 对象形态 | `group + channels` 正确分组 |
| `groups` / `lives` 包装 | 均识别；`lives` 直挂频道落到「未分组」且保留多线路 |
| 损坏 JSON | `format=json`、`total=0`，不误判 txt |
| 所有夹具 `type=0` | 仍全部按内容识别为 JSON |

13 项断言全部通过；临时端口已释放。

## 5. 收尾

- `live-playlist.test.ts` 14 条全过（新增 6 条 JSON 用例）。
- `pnpm --filter @yuedu/server typecheck`、`pnpm --filter @yuedu/web typecheck` 通过。
- `pnpm check:docs` 通过；backlog `#914` 已更新，剩余「3000 真机长时验收」。
- 3000 未重启、dist 未重建；3000 上的旧 bundle 需下次重打后才能在真机看到本轮 UI。
