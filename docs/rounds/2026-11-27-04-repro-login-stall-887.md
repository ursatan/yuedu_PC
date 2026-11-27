# `#887` 复现并修复：登录期间主线程 5s 级 stall（`makeEnv` 早于 `primeJsLibCached`）

> 用户 2026-11-27：「能复现再修」。本轮先复现（`rounds/2026-11-27-03` 里那 14 条 stall 的 login 那一类），
> 定位到真因后**只改一行顺序**，并用同一套触发器复测。
>
> 背景：`#477` 72h 窗口内 14 条 `[stall]`，12 条 `inflight = POST /api/sources/:id/login`。

## 1. 复现（改之前）

隔离实例（3418、独立 `YUEDU_DATA_DIR`、只拷 `yuedu.db`/`session-ua.json`、`YUEDU_DOCTOR_PATROL=0`），
逐个调 `POST /api/sources/:id/login`（照日志里那 4 个源），观测**该实例自己**的 `stall-report.log`：

```
23:10:37  8kyingku56111786.buzz    311ms  stall +0
23:10:51  www.copymanga.site     13969ms  stall +1   ← 复现
23:10:56  mapi.hotmangasd.com     4956ms  stall +1
23:10:56  blind.nxnmihyk.cc         21ms  stall +0

stall 行：ms=5087 inflight=req POST /api/sources/https___www.copymanga.site/login@0s
          blocks=[{"k":"sandbox-eval","n":1,"t":301},{"k":"worker-spawn","n":4,"t":17},{"k":"fast-expr","n":1,"t":1.4}]
          main={cpuU=2.66s cpuS=0.41s}
```

再开 `YUEDU_FREEZE_PROBE=1` 复跑（3419），拿到**两条** stall 与 freeze 标记：

```
ms=5103  copymanga   blocks=[worker-spawn, fast-expr]  freeze={d=1 open=expr:fast|last=sandbox:post topAge=0ms idle=81ms}
ms=5034  hotmangasd  blocks=[jsLib-curl n=2 t=8404 m=5141, sandbox-eval n=1 t=194, …]  freeze={d=0 open=|last=kv:snap}
```

⇒ 确定热点是 **`jsLib-curl`**（同步 `execFileSync curl` 取远程 jsLib，最长 8s/库；
`m=5141` 就是单个库 5.1s）。

## 2. 真因

`packages/engine-legado/src/engine.ts` 的 `login()` 里，顺序是：

```ts
const env = makeEnv(ctx, rule.bookSourceUrl, rule.jsLib, r, toasts); // ← 这里就 resolveLib → jsLib
…
await primeSourceState(ctx);
await primeJsLibCached(ctx, rule.jsLib); // 已经晚了：缓存冷，同步 curl 已经阻塞过主线程
```

而 `search`/`home`/`category`/`detail`/`content` **全是 prime 在前、`makeEnv` 在后**（`2607`/`3873`/`5391`/`5773`）。
只有登录这条路径顺序反了 ⇒ 首次登录必然吃一次（最多两次）同步 curl，正好 5s 级，与历史 14 条吻合。

## 3. 改法（一处顺序，不动语义）

```ts
await primeSourceState(ctx);
await primeJsLibCached(ctx, rule.jsLib);   // 先异步落盘/下载
const env = makeEnv(ctx, rule.bookSourceUrl, rule.jsLib, r, toasts);
env.bookData = …; env.fromBookInfo = true;
```

`makeEnv` 之后的 `env.bookData` / `env.fromBookInfo` 依赖关系未变；`primeSourceState` 本来就在它前面用不上 `env`。

## 4. 复测（同一套触发器，3420 新实例、新 bundle）

```
23:21:59  8kyingku56111786.buzz    649ms  stall +0
23:22:02  www.copymanga.site      2290ms  stall +0   ← 13969ms 且 stall 1 → 2290ms 且 stall 0
23:22:22  mapi.hotmangasd.com    20687ms  stall +0   ← 仍慢（远程 jsLib 站点慢），但**不再阻塞主线程**
23:22:22  blind.nxnmihyk.cc         12ms  stall +0

=== 结束：stall=0（基线 0）===
```

- **stall：2 → 0**（同样 8 次登录调用）。
- 慢源 `hotmangasd` 仍然 20.7s：那是**异步 prime 在等远端**，事件循环照常跑（`[stall]` 就是这个判据），
  属「这个源慢」，不是「卡界面」。
- 回归：`packages/engine-legado` **302/302**（含 `js-lib-cache-607` 那组）；`tsc` 干净。

## 5. 产物与重启

- `node apps/desktop/build-server.mjs` ⇒ `server-bundle.mjs` 21,022,315 B（23:21）。
- **3000 已重启**（PID `15624`，`startedAt=2026-11-27T15:26:01Z` ⇒ 本地 23:26:01），`/api/sources` 848 条、200。
- 台账（`ref/stall-477-restart-observation-2026-11-24.md` §5）追加一行。**T0 不变**，`#477` 已结案不受影响。

## 6. 未验证 / 边界

- 只复现并覆盖了 **login 路径**；`#477` 那 14 条里还有 1 条 `verify/stream`+run、1 条纯 run，
  **未单独复现**（那两条只出现一次，且当时正跑 89 源批量体检）。
- 同一形态的「`makeEnv` 早于 prime」在 `engine.ts:5213`（图片解密 `runDecode` 的 per-attempt env）
  也存在可能，但那处的 prime 在调用链更外层且解码路径不在本次症状里，**本轮不动**，如需再查单独开号。
- 「jsLib 同步 curl 兜底 8s」本身仍在（`#607` 的设计：prime 没跑到时的最后兜底）。本轮只是让登录走 prime。
