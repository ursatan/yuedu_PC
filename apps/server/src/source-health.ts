/**
 * `B6` **书源体检：五态 + 质量分 + `dead` 3 天跳过**（服务端唯一口径）。
 *
 * 落库 `data/source-health.json`（`tmp` + `rename`），只存「体检结果」，
 * 不进源定义（raw 会被导出/导入带走，体检结论是本机事实）。
 *
 * 五态判定（`SourceHealthState`）：域名不可达 / 连续失败 ≥3 ⇒ `dead`；
 * 搜索（核心）失败 ⇒ `broken`；搜索通过但其它环节失败 ⇒ `degraded`；
 * 全通过但慢 ⇒ `slow`；其余 ⇒ `ok`。质量分由五态 + 响应时间 + 失败环节数推导。
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  SOURCE_DEAD_FAILURE_LIMIT,
  SOURCE_DEAD_SKIP_MS,
  SOURCE_SLOW_RESPOND_MS,
  isSourceHealthDeadActive,
  type SourceHealth,
  type SourceHealthState,
  type SourceJavaGaps,
  briefJavaGaps, // `#1064` 静态能力缺口（= L131，同一份判据）
} from '@yuedu/core';
import type { VerifyOutcome } from '@yuedu/facade';

export interface SourceHealthRecord extends SourceHealth {
  id: string;
}

/**
 * `#1064` 建体检库时的外部依赖：**读源定义**（只用来算静态能力缺口）。
 *
 * 为什么要注入而不是从 outcome 里取：`VerifyOutcome` 只有链路结果，没有源规则原文；
 * 而缺口判据（L131）必须看原文。做成可选项 ⇒ 没接（如单测里）就只是不带 `javaGaps`，
 * 不影响五态/质量分。
 */
export interface SourceHealthStoreOpts {
  rawOf?: (id: string) => Record<string, unknown> | undefined;
}

export interface SourceHealthStore {
  /** 单个源的体检结果（无记录 ⇒ undefined） */
  get(id: string): SourceHealth | undefined;
  /** 全量（按 id 排序，便于稳定展示） */
  list(): SourceHealthRecord[];
  /** 该源是否仍在 `dead` 跳过期内（体检/搜索/换源据此排除） */
  isDeadActive(id: string, now?: number): boolean;
  /** 写入一条体检结果（通过一次清零连续失败；连续失败 ≥3 判 dead） */
  apply(id: string, outcome: VerifyOutcome, now?: number): SourceHealth;
  /** 删除（源被删时调用） */
  remove(id: string): void;
  /** `#1050` 换 id 时把这条记录搬到新 id 下（见实现处注释） */
  rename(from: string, to: string): void;
}

const VALID_STATES: ReadonlySet<string> = new Set(['ok', 'slow', 'degraded', 'broken', 'dead']);

/** 发现链路（深校验）失败的扣分档位；搜索失败单独走 `broken` 基线 */
function stagePenalty(key: string): number {
  if (key === 'info' || key === 'toc') return 8;
  if (key === 'content') return 6;
  if (key === 'explore') return 5;
  return 4; // exploreInfo / exploreToc / exploreContent
}

/**
 * 从一次 `hub.verifySource` 的结果推导五态 + 质量分。
 * `prev` 用于连续失败计数（`dead` 的唯一累积判据）。
 */
export function computeSourceHealth(
  outcome: VerifyOutcome,
  prev?: SourceHealth | null,
  now = Date.now(),
): SourceHealth {
  const failures = outcome.ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1;
  const stages = outcome.stages || {};
  const domainFailed = !!stages.domain && !stages.domain.ok;
  /**
   * `#1044` **核心环节 = 真正跑过的那条链**（先搜索 → 再发现 → 最后退到站点可达）。
   *
   * 旧实现固定「搜索 = 核心」：只有发现规则的源一旦发现失效也只算 `degraded`（70 分），
   * 而没配搜索规则的源连 `stages.search` 都不存在 ⇒ 靠 `!stages.search && !outcome.ok`
   * 蒙了一层。现在 `VerifyStage.skipped` 把「没配（跳过）」与「跑了但失败」分开：
   *  · 搜索配了 ⇒ 搜索是核心；
   *  · 只有发现 ⇒ 发现是核心；
   *  · 两条都没有（单 URL 订阅源）⇒ 站点可达是核心。
   */
  const coreKey = (['search', 'explore', 'domain'] as const).find((k) => {
    const st = stages[k];
    return !!st && st.skipped !== true;
  });
  const coreFailed = coreKey ? !stages[coreKey]!.ok : !outcome.ok;

  let state: SourceHealthState;
  if (domainFailed || failures >= SOURCE_DEAD_FAILURE_LIMIT) state = 'dead';
  else if (!outcome.ok) state = coreFailed ? 'broken' : 'degraded';
  else state = outcome.respondTime >= SOURCE_SLOW_RESPOND_MS ? 'slow' : 'ok';

  let quality: number;
  if (state === 'dead') {
    quality = 0;
  } else {
    quality = coreFailed ? 35 : !outcome.ok ? 70 : 100;
    for (const [key, stage] of Object.entries(stages)) {
      /**
       * `#1044` 核心段（`coreKey`）**不再扣一次**：它的失败已经体现在 35 分基线里，
       * 旧实现只跳过写死的 `domain`/`search`，只有发现规则的源一失败就被扣两次（30 分）。
       */
      if (!stage || stage.ok || key === 'domain' || key === 'search' || key === coreKey) continue;
      quality -= stagePenalty(key);
    }
    if (outcome.respondTime >= 5000) quality -= 30;
    else if (outcome.respondTime >= SOURCE_SLOW_RESPOND_MS) quality -= 15;
    else if (outcome.respondTime >= 1200) quality -= 5;
    /**
     * `#1044` **只验了站点可达的源封顶 90 分**：页面能不能解析、规则对不对全是未知，
     * 给满分等于告诉用户「这个源彻底验过了」——那是假信息。
     */
    if (coreKey === 'domain') quality = Math.min(quality, 90);
    quality = Math.max(0, Math.min(100, Math.round(quality)));
  }

  /**
   * `#1044` **结论要说清「验了什么」**：同一句「通过」在过去既可能是「搜索+发现全通」，
   * 也可能是「两条链都没配、什么都没验」。用户看体检面板时靠这句话判断可信度。
   */
  const verifiedNote =
    coreKey === 'domain'
      ? '（该源没有搜索/发现规则，仅验站点可达）'
      : coreKey === 'search' && stages.explore?.skipped
        ? '（无发现规则，跳过发现链路）'
        : coreKey === 'explore' && stages.search?.skipped
          ? '（无搜索规则，跳过搜索链路）'
          : '';
  const message =
    state === 'dead' && domainFailed
      ? `域名不可达：${stages.domain?.error || outcome.message || '请求失败'}`
      : state === 'dead'
        ? `连续 ${failures} 次失败，已跳过体检/搜索/换源 3 天：${outcome.message || '未通过'}`
        : (outcome.message || (outcome.ok ? '通过' : '未通过')) + (outcome.ok ? verifiedNote : '');

  return {
    state,
    quality,
    checkedAt: now,
    respondTime: Math.max(0, Math.round(outcome.respondTime || 0)),
    consecutiveFailures: failures,
    ...(state === 'dead' ? { deadUntil: now + SOURCE_DEAD_SKIP_MS } : {}),
    message,
  };
}

/**
 * `#1064` 落盘里的 `javaGaps` 归一化：**只认它自己的形状**（读坏了就当没有）。
 *
 * 为什么必须归一化而不是原样带过：这是**可选**字段，旧文件里没有；而新文件里的
 * 数组/数字被手改坏时，前端 `h.javaGaps.methods.join()` 会直接抛。
 */
function normalizeJavaGaps(raw: unknown): SourceJavaGaps | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const g = raw as Partial<SourceJavaGaps>;
  const findings = Number(g.findings);
  if (!Number.isFinite(findings) || findings <= 0) return undefined;
  const strList = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 40) : [];
  return { findings: Math.round(findings), methods: strList(g.methods), ruleFields: strList(g.ruleFields) };
}

function normalizeEntry(raw: unknown): SourceHealth | null {
  if (!raw || typeof raw !== 'object') return null;
  const it = raw as Partial<SourceHealth>;
  if (typeof it.state !== 'string' || !VALID_STATES.has(it.state)) return null;
  if (typeof it.checkedAt !== 'number' || !Number.isFinite(it.checkedAt)) return null;
  const q = Number(it.quality);
  const javaGaps = normalizeJavaGaps(it.javaGaps);
  return {
    state: it.state as SourceHealthState,
    quality: Number.isFinite(q) ? Math.max(0, Math.min(100, Math.round(q))) : 0,
    checkedAt: it.checkedAt,
    respondTime: typeof it.respondTime === 'number' && Number.isFinite(it.respondTime) ? it.respondTime : 0,
    ...(typeof it.consecutiveFailures === 'number' && Number.isFinite(it.consecutiveFailures)
      ? { consecutiveFailures: Math.max(0, Math.round(it.consecutiveFailures)) }
      : {}),
    ...(typeof it.deadUntil === 'number' && Number.isFinite(it.deadUntil) ? { deadUntil: it.deadUntil } : {}),
    ...(typeof it.message === 'string' && it.message ? { message: it.message.slice(0, 240) } : {}),
    ...(javaGaps ? { javaGaps } : {}),
  };
}

export function createSourceHealthStore(file: string, opts: SourceHealthStoreOpts = {}): SourceHealthStore {
  let cache: Record<string, SourceHealth> | null = null;

  const load = (): Record<string, SourceHealth> => {
    if (cache) return cache;
    cache = {};
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
      const entries = raw && typeof raw === 'object' ? (raw as { entries?: unknown }).entries : null;
      if (entries && typeof entries === 'object') {
        for (const [id, value] of Object.entries(entries as Record<string, unknown>)) {
          const entry = normalizeEntry(value);
          if (entry) cache[id] = entry;
        }
      }
    } catch {
      // 文件不存在/损坏：从空表开始（损坏文件留给人工，下一次写入才覆盖）
    }
    return cache;
  };

  const persist = (): void => {
    if (!cache) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: cache }, null, 0), 'utf-8');
      fs.renameSync(tmp, file);
    } catch {
      // 落库失败不阻断体检结果（内存里仍是最新值，下一次写入重试）
    }
  };

  return {
    get(id) {
      return load()[String(id)];
    },
    list() {
      const all = load();
      const out: SourceHealthRecord[] = [];
      for (const id of Object.keys(all).sort()) {
        const entry = all[id];
        if (entry) out.push({ id, ...entry });
      }
      return out;
    },
    isDeadActive(id, now = Date.now()) {
      return isSourceHealthDeadActive(load()[String(id)], now);
    },
    apply(id, outcome, now = Date.now()) {
      const key = String(id);
      const prev = load()[key];
      const entry = computeSourceHealth(outcome, prev, now);
      /**
       * `#1064` 静态能力缺口**随体检结果一起落库**（每次体检重算，源规则改了自然跟上）。
       * 读不到源定义（源已删/刚改 id）⇒ 沿用上一条记录里的缺口，不凭空清空。
       */
      const raw = opts.rawOf?.(key);
      const brief = raw ? briefJavaGaps(raw) : prev?.javaGaps;
      load()[key] = brief ? { ...entry, javaGaps: brief } : entry;
      persist();
      return load()[key]!;
    },
    remove(id) {
      const key = String(id);
      const all = load();
      if (!all[key]) return;
      delete all[key];
      persist();
    },
    /**
     * `#1050` 换 id 时把体检记录跟着搬（否则「改个域名」= 体检分/连续失败计数/dead 冷却全清零，
     * 用户会看到这个源突然从「死亡」变成「未体检」，与事实不符）。
     */
    rename(from, to) {
      const a = String(from);
      const b = String(to);
      if (!a || !b || a === b) return;
      const all = load();
      const entry = all[a];
      if (!entry) return;
      all[b] = entry;
      delete all[a];
      persist();
    },
  };
}
