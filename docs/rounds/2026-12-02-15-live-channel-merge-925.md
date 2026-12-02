# `#925` 直播频道归并：同源同组同名合并为多线路

日期：2026-12-02（第 15 轮）
关联：`#914`（直播 / IPTV）、`#923`（超时换线）、`#924`（频道名归一）

## 1. 用户问题

影视仓 / Guovin 等真实清单里，同一播放源的「央视频道」分组下 `CCTV-1` 出现多次；
左栏重复铺开，用户要的是**一条 CCTV-1 + 多条线路**，播放失败/超时仍按既有机制自动换线。

## 2. 归并口径

纯函数 `mergeLivePlaylist`（[live-playlist.ts](../../apps/server/src/live-playlist.ts)）：

| 规则 | 实现 |
|---|---|
| 归并范围 | 只在**同一份清单（同一播放源）+ 同一分组**内，跨分组不合并 |
| 同名判定 | `liveChannelNameKey`：NFKC（全半角）+ 小写 + 去掉所有空白 |
| 显示名 | 保留第一条的原始写法 |
| 线路 | `urls[]` 按清单原顺序收集，重复地址只留一条；`url` 恒为首条 |
| 台标 | 取第一条非空；`tvgId` / `tvgName` / `catchup` 同样在首条缺失时顺延补齐 |
| 顺序 | 分组顺序与组内首次出现位置不变；`total` 为归并后的频道数 |
| 单线路 | 仍只写 `url`，不生成 `urls`（与 `#914` 模型一致） |

解析层 `parseLivePlaylist` 保持原始条目输出，缓存也存原始清单；路由层按请求决定是否归并，
因此关闭开关不需要重新抓清单。

## 3. 开关

- `/api/live/playlist/:id` 默认归并；`?merge=0` 时每个频道条目独立返回。
- 前端偏好 `yuedu-live-merge-channels`（[live-prefs.ts](../../apps/web/src/utils/live-prefs.ts)），
  默认开启；直播页按偏好请求 `merge=0`。
- 设置 → 播放新增「直播同名频道归并」开关（[SettingsView.vue](../../apps/web/src/views/SettingsView.vue)）。
- 归并后左栏只列一条频道，「线路 N/M」直接取 `urls.length`，无需改播放器逻辑。

## 4. 自查（临时端口 3179 + 隔离数据目录；3000 未动、dist 未重建）

`tmp/live-925-check.mjs`：同一分组 3 条（`CCTV-1` / 全角 `ＣＣＴＶ－１` / `CCTV-2`）+ 另一分组
`CCTV-1`。

| 场景 | 结果 |
|---|---|
| 默认（归并开） | `total=3`；央视组 `CCTV-1` 一条，`urls=[1a,1b]`，台标取第二条的非空值 |
| 跨分组 | 卫视组 `CCTV-1` 仍独立，`urls` 为空 |
| 缓存命中 | 再次请求仍归并，`cached=true`、`total=3` |
| `?merge=0` | `total=4`，央视组恢复 3 个独立条目，`urls` 均为 undefined |

4 项断言全过；临时实例已停。

## 5. 测试与门禁

- `live-playlist.test.ts` 21 条全过（新增 3 条归并用例：m3u 同组归并、JSON 多线路拼接去重、名称归一）。
- `apps/web/tests/live-catchup.test.ts` 新增归并偏好用例；web 全量 753 条全过。
- `pnpm --filter @yuedu/server typecheck`、`pnpm --filter @yuedu/web typecheck` 通过。
- `pnpm check:docs` 通过。

## 6. 遗留

- 3000 真机验收仍需重打前端后才能看到设置页开关；服务端重启后默认归并即生效。
- 归并后收藏键仍按「名称 + 主线路」；此前收藏在非首条线路上的频道刷新后可能不再命中，需用户重新收藏。
