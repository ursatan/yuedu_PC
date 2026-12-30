/**
 * `#1009` `/api/proxy` 的**封面专用调度器**。
 *
 * ## 缺陷现场（用户 2026-12-10 日志）
 * `image.jinyingimage.com` / `image.jinyingimg.com` 这类慢图床「连得上、响应头迟迟不来」：
 * ```
 * [proxy-fail] host=image.jinyingimage.com status=- timeout=0 cover=1 breaker=exempt ms≈1500~1900
 * [stall] slow（循环仍活）req GET /api/proxy?u=… 已 9~10s
 * ```
 * 旧实现里封面与业务请求共用 v2 闸门（域名 10 / 池 8 / 全局 180），并且封面**豁免熔断计数**，
 * 于是一批封面能同时挂满 10s；浏览器同源 6 条连接被占满后，心跳 `/api/engines` 连失 3 次
 * ⇒ 侧栏「服务离线」，而服务端进程与巡检都在正常运行。
 *
 * ## 本模块只做三件事
 * 1. **独立并发**：封面不占业务请求的槽位（全局 8 / 单主机 3，均可 env 覆盖）；
 * 2. **排队有界**：拿不到槽位最多等 `queueMs`（默认 250ms），超时立刻失败 ⇒ 不再出现
 *    「请求在队列里排 10s、stall 日志却把整条路由算成慢」；
 * 3. **可观测**：`/api/diag.coverLane` 暴露在飞/排队/峰值/快速失败数。
 *
 * 熔断不在这里 —— 由 `proxy-guard.ts` 的 `FailureGate`（连续失败 3 次 ⇒ 主机短路 2 分钟）
 * 在路由入口与**拿到槽位之后**各判一次，后者专门用于「同一批几十张封面同时进来」的场景。
 */

export interface CoverLaneConfig {
  /** 全局封面在飞上限 */
  maxGlobal: number;
  /** 单主机封面在飞上限 */
  maxPerHost: number;
  /** 拿不到槽位时最多排队多久（毫秒）；超时直接失败 */
  queueMs: number;
}

function envInt(name: string, def: number): number {
  const raw = process.env[name];
  if (raw == null || raw === '') return def;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : def;
}

export function defaultCoverLaneConfig(): CoverLaneConfig {
  return {
    maxGlobal: envInt('YUEDU_COVER_MAX_CONCURRENT', 8),
    maxPerHost: envInt('YUEDU_COVER_MAX_PER_HOST', 3),
    queueMs: envInt('YUEDU_COVER_QUEUE_MS', 250),
  };
}

/** 封面槽位排队超时（可读原因，路由据此快速返回 503/504） */
export class CoverLaneBusyError extends Error {
  readonly code = 'COVER_LANE_BUSY';
  constructor(host: string, waitedMs: number) {
    super(`封面通道繁忙（${host || '-'} 排队 ${waitedMs}ms 未拿到槽位）`);
  }
}

export interface CoverLaneLease {
  release(): void;
}

interface Waiter {
  host: string;
  seq: number;
  settled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  onAbort: (() => void) | null;
  signal?: AbortSignal;
  resolve: (lease: CoverLaneLease) => void;
  reject: (e: unknown) => void;
}

export class CoverLane {
  private readonly cfg: CoverLaneConfig;
  private globalActive = 0;
  private readonly hostActive = new Map<string, number>();
  private waiters: Waiter[] = [];
  private seq = 0;
  private peak = 0;
  private granted = 0;
  private fastFails = 0;

  constructor(cfg: Partial<CoverLaneConfig> = {}) {
    this.cfg = { ...defaultCoverLaneConfig(), ...cfg };
  }

  private canGrant(host: string): boolean {
    return (
      this.globalActive < this.cfg.maxGlobal &&
      (this.hostActive.get(host) ?? 0) < this.cfg.maxPerHost
    );
  }

  private take(host: string): CoverLaneLease {
    this.globalActive++;
    this.hostActive.set(host, (this.hostActive.get(host) ?? 0) + 1);
    this.granted++;
    this.peak = Math.max(this.peak, this.globalActive);
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.globalActive = Math.max(0, this.globalActive - 1);
        const left = (this.hostActive.get(host) ?? 1) - 1;
        if (left > 0) this.hostActive.set(host, left);
        else this.hostActive.delete(host);
        this.drain();
      },
    };
  }

  /** 从队列里找**第一个本主机有容量**的等待者（避免慢主机阻塞其它主机的封面） */
  private drain(): void {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (let i = 0; i < this.waiters.length; i++) {
        const w = this.waiters[i]!;
        if (w.settled) {
          this.waiters.splice(i, 1);
          i--;
          continue;
        }
        if (!this.canGrant(w.host)) continue;
        this.waiters.splice(i, 1);
        this.settle(w, null, this.take(w.host));
        progressed = true;
        break;
      }
    }
  }

  private settle(w: Waiter, err: unknown, lease?: CoverLaneLease): void {
    if (w.settled) return;
    w.settled = true;
    if (w.timer) clearTimeout(w.timer);
    if (w.onAbort && w.signal) w.signal.removeEventListener('abort', w.onAbort);
    if (err) w.reject(err);
    else w.resolve(lease!);
  }

  /** 申请一个封面槽位；`queueMs` 内拿不到即抛 `CoverLaneBusyError` */
  async acquire(
    host: string,
    opts: { queueMs?: number; signal?: AbortSignal } = {},
  ): Promise<CoverLaneLease> {
    const h = host || '-';
    if (opts.signal?.aborted) throw new CoverLaneBusyError(h, 0);
    if (this.canGrant(h)) return this.take(h);

    const queueMs = Math.max(0, opts.queueMs ?? this.cfg.queueMs);
    return await new Promise<CoverLaneLease>((resolve, reject) => {
      const w: Waiter = {
        host: h,
        seq: ++this.seq,
        settled: false,
        timer: null,
        onAbort: null,
        ...(opts.signal ? { signal: opts.signal } : {}),
        resolve,
        reject,
      };
      w.timer = setTimeout(() => {
        if (w.settled) return;
        this.fastFails++;
        this.settle(w, new CoverLaneBusyError(h, queueMs));
      }, queueMs);
      // 不用 unref：等待中的请求必须撑住事件循环（同 semaphore.ts）
      if (opts.signal) {
        w.onAbort = () => {
          if (w.settled) return;
          this.fastFails++;
          this.settle(w, new CoverLaneBusyError(h, 0));
        };
        opts.signal.addEventListener('abort', w.onAbort, { once: true });
      }
      this.waiters.push(w);
    });
  }

  /** 只清累计读数（保留在飞/排队现场）—— `/api/diag?reset=1` 用 */
  resetStats(): void {
    this.peak = this.globalActive;
    this.granted = 0;
    this.fastFails = 0;
  }

  stats(): {
    inFlight: number;
    limit: number;
    perHostLimit: number;
    queued: number;
    peak: number;
    granted: number;
    fastFails: number;
    hosts: Array<{ host: string; inFlight: number }>;
  } {
    return {
      inFlight: this.globalActive,
      limit: this.cfg.maxGlobal,
      perHostLimit: this.cfg.maxPerHost,
      queued: this.waiters.filter((w) => !w.settled).length,
      peak: this.peak,
      granted: this.granted,
      fastFails: this.fastFails,
      hosts: [...this.hostActive.entries()]
        .map(([host2, inFlight]) => ({ host: host2, inFlight }))
        .sort((a, b) => b.inFlight - a.inFlight)
        .slice(0, 10),
    };
  }
}

/** 进程级单例（`/api/proxy` 用）；测试可 `resetCoverLane` 换配置 */
let lane = new CoverLane();

export function coverLane(): CoverLane {
  return lane;
}

export function configureCoverLane(cfg: Partial<CoverLaneConfig> | null): CoverLane {
  lane = new CoverLane(cfg === null ? {} : cfg);
  return lane;
}

/** 仅测试：把单例恢复默认 */
export function resetCoverLane(): void {
  lane = new CoverLane();
}
