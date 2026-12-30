/**
 * 多仓合并（`{"urls":[…]}` 展开后的收敛）
 *
 * 一个「多仓」清单里每个子仓库都是一份完整配置（各有 `sites`/`lives`/`parses`）。
 * 展开后必须合并成**一份**配置再走导入流程 —— 这样导入预览、去重、分诊计数全都复用现成实现，
 * 不需要为多仓另做一条链路。
 *
 * ## 为什么必须在这里去重（而单仓导入时不需要）
 * 实测语料：98 份配置 / 6775 条站点条目，**去重后只有 654 个**（跨仓库重复 **90.3%**）。
 * 多仓之间大量互抄同一批源，不合并的话用户导入 3 个仓库就得到 2000 条近似重复。
 * 去重键用 `type|api|key`：**同 key 同 api** 才是同一个东西；
 * 「同 api 不同 key」是两条不同线路名（合法且常见），不能合并。
 *
 * ## 失败不是错误，是信息
 * 子仓库抓不到（404 / 超时 / 加密外壳解不开 / 本地包地址）都不能让整次导入失败 ——
 * 12 个仓库挂 1 个是常态。失败的记进 `failed[]` 由上层汇总成一句 note，成功的照常合并。
 */

import { normalizeConfig, type TvBoxConfig, type TvBoxHeaderRule, type TvBoxLive, type TvBoxParse, type TvBoxSite } from '@yuedu/tvbox-config';

export interface RepoChildResult {
  /** 仓库在清单里显示的名字（`urls[].name`） */
  name: string;
  /** 已解开的子配置（`unwrapConfigShell().json` 的结果）；与 `error` 二选一 */
  config?: unknown;
  /** 抓取/解析失败原因（给人看的一句话） */
  error?: string;
}

export interface MergeStats {
  /** 清单里的子仓库数 */
  repos: number;
  /** 成功解开并合并进去的 */
  ok: number;
  /** 失败数（与 `failed.length` 一致） */
  failed: number;
  /** 合并前的站点条目数（含跨仓重复） */
  sites: number;
  /** 去重后的站点数 */
  unique: number;
  /** 被判为重复而丢弃的条目数 */
  dup: number;
}

export interface MergeResult {
  /** 合并后的单份配置（可直接 `JSON.stringify` 后走导入预览） */
  config: TvBoxConfig;
  stats: MergeStats;
  failed: Array<{ name: string; error: string }>;
}

function headerKey(h: TvBoxHeaderRule): string {
  const entries = Object.entries(h.header).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${h.host}|${JSON.stringify(entries)}`;
}

function dedupeBy<T>(items: T[], keyOf: (t: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const it of items) {
    const k = keyOf(it);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(it);
  }
  return out;
}

/**
 * 合并多份子配置。
 *
 * `opts.name` 是合并后配置的名字（缺省「多仓合并」）；每个站点会被打上 `warehouse`
 * = 它来自哪个子仓库（源管理页按仓库折叠要用，界面上「这批源是哪来的」全靠它）。
 */
export function mergeRepoConfigs(
  children: RepoChildResult[],
  opts: { name?: string } = {},
): MergeResult {
  const sites: TvBoxSite[] = [];
  const lives: TvBoxLive[] = [];
  const parses: TvBoxParse[] = [];
  const flags: string[] = [];
  const headers: TvBoxHeaderRule[] = [];
  const failed: Array<{ name: string; error: string }> = [];
  let ok = 0;

  for (const child of children) {
    if (child.error !== undefined || child.config === undefined) {
      failed.push({ name: child.name, error: child.error ?? '内容为空' });
      continue;
    }
    const cfg = normalizeConfig(child.config, child.name);
    // 子配置里一个站点都没有：通常是「这是个多仓清单」被当成子配置再传进来，或外壳没解开
    if (cfg.sites.length === 0) {
      failed.push({ name: child.name, error: '没有解析出任何站点（可能仍是多仓清单或外壳未解开）' });
      continue;
    }
    ok += 1;
    for (const s of cfg.sites) {
      sites.push(s.warehouse ? s : { ...s, warehouse: child.name });
    }
    lives.push(...cfg.lives.map((l) => (l.warehouse ? l : { ...l, warehouse: child.name })));
    parses.push(...cfg.parses);
    flags.push(...cfg.flags);
    headers.push(...cfg.headers);
  }

  const uniqueSites = dedupeBy(sites, (s) => `${s.type}|${s.api}|${s.key}`);

  const merged: TvBoxConfig = {
    name: opts.name || '多仓合并',
    sites: uniqueSites,
    lives: dedupeBy(lives, (l) => `${l.name}|${l.url}`),
    parses: dedupeBy(parses, (p) => `${p.type}|${p.url}`),
    flags: [...new Set(flags)],
    headers: dedupeBy(headers, headerKey),
    raw: undefined,
  };

  return {
    config: merged,
    stats: {
      repos: children.length,
      ok,
      failed: failed.length,
      sites: sites.length,
      unique: uniqueSites.length,
      dup: sites.length - uniqueSites.length,
    },
    failed,
  };
}
