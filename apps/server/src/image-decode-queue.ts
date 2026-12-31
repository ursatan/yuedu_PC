/**
 * `#747` **图片解密的串行闸**（同一时刻只跑一张，且每张之前让出一拍事件循环）——
 * R45 从 `app.ts` 原样搬出（只把闭包改成 `createImageDecodeQueue(deps)`）。
 *
 * 证据（`data/stall-report.log`，2026-11-03 19:58）：
 *   `cover-decode n=87 t=9371ms max=3268ms`、`l1-eval n=53 t=13649ms max=3454ms`，
 *   并伴随 `[stall] recover ms=21351`（事件循环被占死）。
 * 受控实验（本地 1612 章目录 + 本地图床，无公网噪声）：detail 基线 3338ms →
 *   并发 8 张「300ms 同步解密」图 5398ms → 24 张 7595ms → 40 张 7038ms。
 * 对照项：40 张**真实封面**并发时七猫 detail 只从 3477ms 涨到 3530ms（+53ms）⇒
 *   排队不是连接池/调度问题（`/api/proxy` 按 `#424` 收响应头即释放槽，且图片域名与
 *   API 域名不同 origin，undici 池不共享），而是**主线程同步 JS**。
 *
 * 为什么串行 + `setImmediate`：解密脚本在 L1 主线程同步求值，8 张并发就是 8 个
 * 同步块连续占满一拍；串行化把「同时 8 个块」变成「一个块 + 一次让出」。
 * 但**实测只串行还不够**（受控实验：8 张 300ms 解密图时 detail 仍从 1600ms 涨到 3883ms）——
 * 因为队列会在每个块之间立刻接上下一个，只留一个宏任务 tick，目录解析需要很多 tick
 * 才能推进。所以再加一层**前台优先级**：交互请求（`/api/run`、`/api/run/stream`、
 * `/api/aggregate/search`）在飞时解密整体**暂停**（最长 5s，避免图片被彻底饿死），
 * 交互跑完再继续 ⇒ 图片变慢、API 不受拖。
 * 代价是图片更慢（可接受：慢图走占位图），换 API 不再被拖住。失败不阻断后续（`catch` 保证链继续）。
 */
import type { ForegroundGate } from './foreground-gate';

export interface ImageDecodeQueueDeps {
  /** `#756` C 交互优先级闸（前台在飞计数） */
  gate: ForegroundGate;
  /** `hub.decodeImage`（源声明的 `imageDecode` / `coverDecodeJs`） */
  decodeImage(sid: string, opts: { url: string; bytes: Uint8Array; isCover?: boolean }): Promise<Uint8Array | null>;
}

export type QueuedDecodeImage = (
  sid: string,
  opts: { url: string; bytes: Uint8Array; isCover?: boolean },
) => Promise<Uint8Array | null>;

export function createImageDecodeQueue(deps: ImageDecodeQueueDeps): QueuedDecodeImage {
  const { gate } = deps;
  let chain: Promise<unknown> = Promise.resolve();
  return function queuedDecodeImage(
    sid: string,
    opts: { url: string; bytes: Uint8Array; isCover?: boolean },
  ): Promise<Uint8Array | null> {
    gate.noteDecodeQueued();
    const run = chain
      .then(() =>
        gate.waitIdle().then((waitedMs) => {
          gate.noteDecodeDeferred(waitedMs);
        }),
      )
      .then(() => new Promise<void>((resolve) => setImmediate(resolve)))
      .then(() => {
        gate.noteDecodeRun();
        return deps.decodeImage(sid, opts);
      })
      .finally(() => gate.noteDecodeDone());
    chain = run.catch(() => {});
    return run;
  };
}
