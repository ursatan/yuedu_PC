/**
 * 嗅探媒体的**纯判定 / 归一 / 优先级**（R12 G 块：从 `ReaderOverlay.vue` 逐字搬出的语义）。
 *
 * 全部函数无 DOM、无 store、不读时钟 —— 单测直接喂字符串就能锁住判据。
 * 语义来源逐条标注（行号指搬移前的 `ReaderOverlay.vue` @ `e2d2abc`）：
 *
 * · `isLikelyPlayerPageUrl`  ← `sniffIsPlayerPage`（L2815-L2820）
 * · `pickSniffUrl`           ← `sniffUrl` 三级优先（L2726-L2730）
 * · `sameOriginAlternatives` ← `#439` 的 `sameOriginAlts`（L1217-L1223）
 * · `normalizeLiveMedia`     ← `takeLiveMedia` 的入口归一（L2288-L2301）
 * · `ensureCurrentItem`      ← LIVE 分支「cur 不在 items 就补进去」（L1152-L1157）
 *
 * ⚠️ 只搬不改：`format` 仍由 core 的 `inferPlayFormat` 推断（`unknown` 一律省略字段），
 *    相对地址仍**不补 base**（LIVE 桥报的就是页面里实际挂载的绝对地址；补 base 属新语义）。
 */
import { inferPlayFormat, unwrapPlayerUrl } from '@yuedu/core/media-extract';

export interface SniffMediaItem {
  url: string;
  format?: string;
  title?: string;
}

/** 裸条目（LIVE 桥报文 / 选集列表的原貌） */
export interface SniffMediaRawItem {
  u?: unknown;
  t?: unknown;
}

/**
 * 这条地址像「源站播放器页」而不是媒体直链本身？
 *
 * 语义来源：`sniffIsPlayerPage`（L2815-L2820）—— 去掉 query 后既没有媒体扩展名，
 * 也没有 `/m3u8` `hls` `.mp4` `/video/` 这类提示串 ⇒ 当播放器页写明「仅列当前播放」。
 * 空串 / 不可判 ⇒ `false`（调用方本来就先用 `sniffUrl` 非空做门控）。
 */
export function isLikelyPlayerPageUrl(url: string): boolean {
  const u = String(url ?? '');
  if (!u) return false;
  const bare = u.replace(/\?.*$/, '');
  return !/\.(m3u8|mp4|flv|mkv|ts|webm|mov)$/i.test(bare) && !/\/m3u8|hls|\.mp4|\/video\//i.test(bare);
}

/** `pickSniffUrl` 的输入：三路候选 + 详情类型 */
export interface SniffUrlInput {
  /** `r.detail.kind`（`file` / `audio` 在正文区另有语义不同的入口，不叠嗅探条） */
  kind: string;
  /** LIVE 桥的当前播放地址（页内实时挂载，切集即变） */
  liveCur: string;
  /** NAV 页内嗅探的静态快照地址 */
  navUrl: string;
  /** 引擎下发的章级 `chapter.media.url` */
  chapterMediaUrl: string;
}

/**
 * 嗅探条该显示哪条地址：**LIVE > NAV > 章级 media**；`file` / `audio` 一律不显示。
 *
 * 语义来源：`sniffUrl`（L2726-L2730）。实时状态优先于静态快照（快照可能已是旧集）。
 */
export function pickSniffUrl(input: SniffUrlInput): string {
  if (input.kind === 'file' || input.kind === 'audio') return '';
  return input.liveCur || input.navUrl || input.chapterMediaUrl || '';
}

/**
 * 备选直链里**与主候选同源**的那些（`#439`：单篇 + 多条备选的「备选即剧集」）。
 *
 * 语义来源：`sameOriginAlts`（L1217-L1223）：`new URL(u).origin === new URL(main).origin`，
 * 任一不可解析（相对地址 `//host/x`、`/x`、`data:` 之外的怪串…）⇒ 丢弃。
 * ⚠️ 相对地址**故意**不补 base —— 补了就会把「别站的相对链接」当成本线路的剧集。
 */
export function sameOriginAlternatives(mainUrl: string, alternatives: readonly string[]): string[] {
  return (alternatives ?? []).filter((u) => {
    try {
      return new URL(u).origin === new URL(mainUrl).origin;
    } catch {
      return false;
    }
  });
}

/**
 * LIVE 桥报文 → 可播条目 + 当前项：
 *  · 入口归一化 `unwrapPlayerUrl`（`#433`：`…/t2player.html?url=https://…/x.m3u8` 解包成内层直链）；
 *  · `format` 由 core 唯一实现推断，`unknown` 不写字段；
 *  · 集名 `t` 只 trim，空串不写；
 *  · `cur` 缺失 ⇒ 落到第一条（与搬移前逐字一致）。
 *
 * 语义来源：`takeLiveMedia`（L2288-L2301）。
 */
export function normalizeLiveMedia(
  rawItems: readonly SniffMediaRawItem[],
  rawCur: unknown,
): { items: SniffMediaItem[]; cur: string } {
  const un = (v: string): string => unwrapPlayerUrl(v) ?? v;
  const items: SniffMediaItem[] = [];
  for (const x of rawItems) {
    const raw = typeof x?.u === 'string' ? x.u : '';
    if (!raw) continue;
    const u = un(raw);
    const f = inferPlayFormat(u);
    const t = typeof x?.t === 'string' ? x.t.trim() : '';
    items.push({ url: u, ...(f && f !== 'unknown' ? { format: f } : {}), ...(t ? { title: t } : {}) });
  }
  const cur0 = typeof rawCur === 'string' ? rawCur : '';
  const cur = cur0 ? un(cur0) : '';
  return { items, cur: cur || items[0]?.url || '' };
}

/**
 * 选集列表里定位当前项；`cur` 不在列表时**补到第一条**（防「选集列表没有当前集」）。
 *
 * 语义来源：`openSniffPlayer` 的 LIVE 分支（L1152-L1157）—— 桥的 `cur` 理论上总在候选里，
 * 但上限截断 / 竞态下可能不在。补入时同样按 core 推断 `format`（`unknown` 省略）。
 *
 * 纯函数：返回**新数组**（搬移前是在局部副本上 `unshift`，对外可见结果一致）。
 */
export function ensureCurrentItem(
  items: readonly SniffMediaItem[],
  cur: string,
): { items: SniffMediaItem[]; index: number } {
  const out = [...items];
  let idx = out.findIndex((it) => it.url === cur);
  if (idx < 0) {
    const f = inferPlayFormat(cur);
    out.unshift({ url: cur, ...(f && f !== 'unknown' ? { format: f } : {}) });
    idx = 0;
  }
  return { items: out, index: idx };
}
