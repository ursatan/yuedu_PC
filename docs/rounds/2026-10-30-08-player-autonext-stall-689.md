# #689 播放器：自动连播开关（选集标题栏）+ 卡顿不再「从头重播」

日期：2026-10-30 · 上一轮：`2026-10-30-07-js-result-type-688.md`

## ① 自动连播开关（用户要求：滑块放「选集列表」标题栏）

- **状态**：`stores/player.ts` 新增 `autoNext` + `setAutoNext()`，落 `localStorage['yuedu-player-autonext']`
  （与 `stores/audio.ts` 的 `yuedu-audio-*` 同命名法）。**默认开** —— 短剧连看是主场景。
- **读值只认明确的「关」**（`0` / `false`），其余一律按开。写成 `v === '1'` 会把 `''` / `'true'`
  这种脏值当「关」，用户会觉得「我明明开着怎么不连播」——`localStorage` 是外部输入，宁可偏向默认。
  存储不可用（隐私模式）时读/写都吞掉异常，只影响持久化，不影响本次会话。
- **事件链**：`MediaPlayer` 在 `video:ended` 时 `emit('ended')` → `PlayerOverlay.onEnded()`
  → `autoNext && hasNext` 时 `p.next()`（重新解析下一集直链，这活是 store 的）。
  关掉开关时**什么都不做**（停在最后一帧），不弹提示。
- **UI**：放在「选集（N/M）」标题栏右侧，复用现成的 `.pl-switch`（与「正序/倒序」同款，避免两种开关长相）。

## ② 卡到一半不再加载、十几二十秒后「从头开始」

症状拆开看是**两件事**：

1. **为什么会卡**：hls.js 分片请求超时 → 它按默认重试链（默认 `fragLoadingMaxRetry: 6`、
   退避到 64s 上限）走十几秒；期间 `waiting`，用户看不到进展；
2. **为什么「从头开始」**：重试耗尽后 hls.js 把它标成 `fatal`，旧实现 `fail()` 直接
   `destroy()` + 重建播放器 ⇒ **播放位置归零**。这才是最刺眼的那个现象。

三处修（都在 `components/MediaPlayer.vue`）：

| 改动 | 作用 |
|-|-|
| **软恢复** `softRecover()` | `NETWORK_ERROR` → `hls.startLoad()`；`MEDIA_ERROR` → `hls.recoverMediaError()`。**不重建播放器**，保住位置与已缓冲。最多 2 次，`FRAG_LOADED` 一次就清零（否则一次抖动后再不给自救机会）；其它类型或连续失手才升级到重建/换线路 |
| **续播** `lastPos` / `pendingResume` | 每次 `timeupdate` 记位置；重建前存下，`loadedmetadata` 之后跳回（>5s 才跳，避免片头也跳）。为什么必须等 `loadedmetadata`：hls.js 没解析出 `duration` 时给 `currentTime` 赋值会被丢弃，表现仍是「从头」 |
| **hls 配置** | 缓冲 `maxBufferLength 30 / maxMaxBufferLength 120`、回看 30；重试更密：`fragLoadingMaxRetry 6`、`fragLoadingRetryDelay 500`、`fragLoadingMaxRetryTimeout 8000`、`manifest/level MaxRetry 4`、`nudgeMaxRetry 5`（hls.js 自带的「卡缓冲」自救次数） |

**不是靠「把超时调长」解决**：卡 20s 的真因是「重试耗尽 → 重建」，不是超时太短；重建才是丢进度的元凶。

## ③ 验证

- 新增 `apps/web/tests/player-autonext-689.test.ts` **4 条**（默认开 / 关掉落盘并重进仍关 /
  脏值回落默认 / 存储抛错不影响本次会话）；
- 前端全量 **571/571** —— ⚠️ 必须 `cd apps/web` 再跑：从仓库根跑会有 4 个 **cwd 相关假失败**
  （`html-shell-image-fit` 等按 `src/components/...` 读文件），与本次改动无关，已在 `apps/web` 下复核通过；
- `vue-tsc` 干净；`dist` 重建（14:31），产物内含 `自动连播` 与 `yuedu-player-autonext`。

> 卡顿恢复**没有自动化断言**（要真弱网 + 真 HLS 源）⇒ 需要你实机确认：播到中途断网/限速，
> 应看到「网络抖动，正在续传（1/2）…」并**接着播**，而不是回到 0:00。
