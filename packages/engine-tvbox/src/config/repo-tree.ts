/**
 * 多仓**递归**展开（`#891`）
 *
 * ## 为什么不能只展开一层
 * 在线 86 条线路实测：`我的` 有 **100 个子仓**、`拾光多仓` 54、`多个多仓` 48；
 * 而且**子仓本身可能还是多仓清单**（二级清单真实存在）。
 * 只展开一层会把这两类都截断 —— 表现为「导进来只有几十条源」。
 *
 * ## 策略
 * - **广度优先**（BFS）：先铺满一层再下钻，同样的抓取预算能覆盖更多线路；
 * - `maxRepos` 全局预算（含所有层级），`maxDepth` 控制下钻层数；
 * - **按绝对 URL 去重**：多仓清单互相引用很常见，不去重会成倍抓；
 * - 子仓地址按**它自己的地址**解析（`absolutizeSite` 同理），不能用根清单的 base。
 *
 * ## 与 server 的分工
 * 这里只做「结构 + 预算 + 递归」，网络由注入的 `fetchText` 提供；
 * server 负责 HTTP、缓存与错误文案。这样递归逻辑可以被单测直接喂假数据。
 */
import { absolutizeSite } from './paths';
import { detectRepoScope, listRepoEntries } from './repo';
import { unwrapConfigShell } from './shell';
import type { TvBoxSite } from './model';

export interface RepoChild {
  name: string;
  /** 展开后的配置对象（站点路径已按子仓地址补全） */
  config?: unknown;
  error?: string;
  /** 该子仓来源地址（诊断用） */
  url?: string;
  /** 下钻层数：1 = 根清单的直接子仓 */
  depth?: number;
}

export interface ExpandTreeOptions {
  /** 抓取文本（失败返回 undefined 或抛错都行，统一收敛成 error 文案） */
  fetchText: (url: string) => Promise<string | undefined>;
  /** 全局抓取预算（含各层级），缺省 20 */
  maxRepos?: number;
  /** 下钻层数上限，缺省 2（根清单 → 子仓 → 孙仓） */
  maxDepth?: number;
  /** 并发度，缺省 4 */
  concurrency?: number;
  /**
   * 进度回调（每批抓取后触发一次）。
   *
   * 为什么必须有：一条多仓全展开实测 **97.6 秒**（拾光多仓 16/54 子仓、2252 站），
   * 前端只转圈无法区分「在跑」和「卡死」。`declared` 是**已知**的子仓总数，
   * 会随递归发现而增长，所以 UI 要按「已完成/已知」显示而不是死盯百分比。
   */
  onProgress?: (p: { fetched: number; declared: number; depth: number }) => void;
  /**
   * **总时间预算**（毫秒）。超了就带着已抓到的子仓返回，并在 notes 说明。
   *
   * 实测教训：拾光多仓 54 个子仓，前 42 个 50 秒抓完，剩下 12 个里有几个是死地址，
   * 每个都要等满超时 ⇒ 尾部拖了 70 秒以上，用户看到进度「停在 42/54」以为卡死。
   * 与其无限等，不如**给一个上限并如实说明还剩几个没抓**。
   */
  budgetMs?: number;
}

export interface ExpandTreeResult {
  children: RepoChild[];
  stats: {
    repos: number;
    ok: number;
    failed: number;
    /** 因预算/去重/深度被跳过的地址数 */
    skipped: number;
    /** 实际下钻到的最大层数 */
    depth: number;
    /** 清单里声称的子仓总数（各层相加） */
    declared: number;
    /** 进度回调触发次数（诊断用） */
    progressFired: number;
  };
  notes: string[];
}

function absolutizeConfigJson(json: unknown, baseUrl: string): unknown {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return json;
  const o = json as Record<string, unknown>;
  const sites = o['sites'];
  if (!Array.isArray(sites)) return json;
  return {
    ...o,
    sites: sites.map((s) =>
      s && typeof s === 'object' && !Array.isArray(s) ? absolutizeSite(s as TvBoxSite, baseUrl) : s,
    ),
  };
}

/** 解析子仓地址：相对/协议相对都按 base 补；clan:// 返回 undefined（服务端读不到） */
export function resolveRepoUrl(raw: string, baseUrl: string): string | undefined {
  const s = String(raw ?? '').trim();
  if (!s || /^clan:\/\//i.test(s)) return undefined;
  try {
    return new URL(s, baseUrl || undefined).toString();
  } catch {
    return /^https?:\/\//i.test(s) ? s : undefined;
  }
}

/**
 * 递归展开一份多仓清单。
 *
 * 入参是**已经解析好的根清单 JSON**（调用方先 `unwrapConfigShell`）。
 * 返回的 `children` 供 `mergeRepoConfigs` 合并；`notes` 是给用户看的人话。
 */
export async function expandRepoTree(
  rootJson: unknown,
  baseUrl: string,
  opts: ExpandTreeOptions,
): Promise<ExpandTreeResult> {
  const maxRepos = Math.max(1, opts.maxRepos ?? 20);
  const maxDepth = Math.max(1, opts.maxDepth ?? 2);
  const concurrency = Math.max(1, opts.concurrency ?? 4);

  const startedAt = Date.now();
  const budgetMs = opts.budgetMs ?? 0;
  const children: RepoChild[] = [];
  const notes: string[] = [];
  const seen = new Set<string>();
  const stats = { repos: 0, ok: 0, failed: 0, skipped: 0, depth: 0, declared: 0, progressFired: 0 };

  type Node = { name: string; url: string; depth: number };
  const level: Node[] = [];
  for (const e of listRepoEntries(rootJson)) {
    stats.declared += 1;
    const abs = resolveRepoUrl(e.url, baseUrl);
    if (!abs) {
      stats.skipped += 1;
      children.push({ name: e.name, error: '本地包地址，服务端读不到（请用「本地包」导入）' });
      continue;
    }
    level.push({ name: e.name, url: abs, depth: 1 });
  }

  let queue = level;
  while (queue.length && stats.repos < maxRepos) {
    const batch: Node[] = [];
    for (const node of queue) {
      if (stats.repos + batch.length >= maxRepos) break;
      if (seen.has(node.url)) {
        stats.skipped += 1;
        continue;
      }
      seen.add(node.url);
      batch.push(node);
    }
    if (!batch.length) break;
    // ★ 预算截断时，本层**没被选中的**子仓必须留到下一轮，不能直接丢
    const rest = queue.slice(batch.length);

    const next: Node[] = [];
    for (let i = 0; i < batch.length; i += concurrency) {
      if (budgetMs > 0 && Date.now() - startedAt > budgetMs) {
        const left = batch.length - i + queue.length - batch.length;
        notes.push(`时间预算 ${Math.round(budgetMs / 1000)}s 用尽，仍有 ${Math.max(0, left)} 个子仓未抓`);
        queue = [];
        break;
      }
      const slice = batch.slice(i, i + concurrency);
      const results = await Promise.all(
        slice.map(async (node): Promise<{ node: Node; nested?: Node[]; child?: RepoChild }> => {
          stats.repos += 1;
          let text: string | undefined;
          // 每个子仓**完成即回报**（不是等整批）：尾部有死地址时用户仍能看到进度在动
          const tick = (): void => opts.onProgress?.({ fetched: stats.repos, declared: stats.declared, depth: stats.depth });
          try {
            text = await opts.fetchText(node.url);
          } catch (e) {
            tick();
            return { node, child: { name: node.name, url: node.url, depth: node.depth, error: e instanceof Error ? e.message : String(e) } };
          }
          if (!text) { tick(); return { node, child: { name: node.name, url: node.url, depth: node.depth, error: '抓取失败' } }; }

          const shell = unwrapConfigShell(text);
          if (!shell.ok || shell.json === undefined) {
            tick();
            return { node, child: { name: node.name, url: node.url, depth: node.depth, error: shell.reason ?? '不是配置 JSON' } };
          }
          // 子仓还是多仓 ⇒ 继续下钻（受 maxDepth 约束）
          if (detectRepoScope(shell.json) === 'multi' && node.depth < maxDepth) {
            const nestedList: Node[] = [];
            for (const e of listRepoEntries(shell.json)) {
              stats.declared += 1;
              const abs = resolveRepoUrl(e.url, node.url);
              if (!abs) {
                stats.skipped += 1;
                continue;
              }
              nestedList.push({ name: e.name, url: abs, depth: node.depth + 1 });
            }
            tick();
            return { node, nested: nestedList };
          }
          tick();
          return { node, child: { name: node.name, url: node.url, depth: node.depth, config: absolutizeConfigJson(shell.json, node.url) } };
        }),
      );
      stats.progressFired += 1;
      opts.onProgress?.({ fetched: stats.repos, declared: stats.declared, depth: stats.depth });
      for (const r of results) {
        if (r.child) {
          children.push(r.child);
          if (r.child.config) stats.ok += 1;
          else stats.failed += 1;
        }
        if (r.nested?.length) next.push(...r.nested);
        stats.depth = Math.max(stats.depth, r.node.depth);
      }
    }
    queue = rest.length ? [...rest, ...next] : next;
  }

  if (stats.repos >= maxRepos && queue.length) {
    notes.push(`抓取预算 ${maxRepos} 已用尽，仍有 ${queue.length} 个子仓未展开`);
  }
  if (stats.skipped) notes.push(`跳过 ${stats.skipped} 个（重复或本地包地址）`);
  if (stats.depth > 1) notes.push(`含 ${stats.depth - 1} 层嵌套多仓`);

  return { children, stats, notes };
}
