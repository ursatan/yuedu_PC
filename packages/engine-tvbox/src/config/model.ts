/**
 * TVBox 站点/配置模型与归一化
 *
 * 字段来源：上游 `Box/app/src/main/java/com/github/tvbox/osc/api/ApiConfig.java:361-387`
 * （`sites` 逐字段读取）。这里只做「原样收下 + 类型归一」，**不解释 `ext` 的业务含义** ——
 * 历史教训（`影视规则容器技术方案.docx` §4.3）：编译器自作聪明拆 `ext`，会让一半的源在
 * 换页与搜索时失效。`ext` 只在运行期原样透传给 spider / 拼进 query。
 *
 * 两个容易踩的归一化点：
 *   - `type` 在真实配置里既可能是数字 `1` 也可能是字符串 `"1"`，还有缺省的情况；
 *   - `ext` 既可能是字符串（可能是 JSON 串、也可能是任意标记），也可能是对象 ——
 *     对象必须 `JSON.stringify` 回字符串，因为下游 spider 的签名是 `init(Context, String)`。
 */

/** 站点（`sites[i]`）。字段名与上游一致，方便对照。 */
export interface TvBoxSite {
  key: string;
  name: string;
  /** 0=XML CMS · 1=JSON CMS · 3=spider · 4=api（语义见 `docs/ref/tvbox-ecosystem-research-2026-11-28.md` §4.2） */
  type: number;
  api: string;
  /** 原样透传；对象会被序列化回字符串 */
  ext?: string;
  /** `<url>;md5;<hash>`；为空表示用内置 main jar */
  jar?: string;
  /** 播放地址再解析模板（对应本仓 maccms 的 `playUrl`） */
  playUrl?: string;
  playerType: number;
  searchable: boolean;
  quickSearch: boolean;
  filterable: boolean;
  hide: boolean;
  categories?: string[];
  click?: string;
  style?: string;
  header?: Record<string, string>;
  /** 来源仓库名（派生源的分组名；由仓库展开时填，配置里没有） */
  warehouse?: string;
}

export interface TvBoxLive {
  name: string;
  /** 直播源类型（0=txt 等，上游原样） */
  type: number | string;
  url: string;
  /** 直播源要求的 User-Agent（`#914`：随源存储，取流时透传） */
  ua?: string;
  /** 节目单地址（EPG） */
  epg?: string;
  /** 频道台标 */
  logo?: string;
  /** 来源仓库名（派生字段；多仓展开时打上，单仓导入缺省用配置名） */
  warehouse?: string;
}

export interface TvBoxParse {
  name: string;
  /** 0=WebView 嗅探 · 1=JSON 直链 · 3=JSON 聚合 · 4=超级解析 */
  type: number;
  url: string;
  ext?: unknown;
}

export interface TvBoxHeaderRule {
  host: string;
  header: Record<string, string>;
}

export interface TvBoxConfig {
  name: string;
  notice?: string;
  version?: string;
  sites: TvBoxSite[];
  /**
   * 全局 spider 包（配置顶层的 `"spider"`）。
   *
   * ★ TVBox 语义：站点自己没写 `jar` 时，**默认用这个包**。
   * 之前我们把它丢了，导致「type=3 但没写 jar」的站点一律报「该源没有 jar 字段」——
   * 而在线配置里这种写法非常普遍（33/33 个站点都这样）。
   */
  spider?: string;
  lives: TvBoxLive[];
  parses: TvBoxParse[];
  flags: string[];
  headers: TvBoxHeaderRule[];
  /** 原始对象（调试面板要「请求了什么/返回了什么」，留原文最省事） */
  raw: unknown;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

/** 上游 `DefaultConfig.safeJsonInt`：数字/数字串都能认，认不出用兜底 */
function int(v: unknown, fallback: number): number {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string') {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return fallback;
}

/** 上游把 0/1 开关当 int 存；这里统一转 boolean（缺省按传入的默认值） */
function flag(v: unknown, fallback: boolean): boolean {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v === 'boolean') return v;
  return int(v, fallback ? 1 : 0) !== 0;
}

/**
 * 是否是「一份 TVBox 站点配置」——**排他特征**，用于导入时识别格式（接入规范 §11.2）。
 *
 * 判据：有 `sites` 或 `urls` 数组；且**不含**别的方言主键
 * （`bookSourceUrl` 属 Legado、`feedUrl` 属 RSS、`apiUrl` 属 CMS）。
 */
export function isTvBoxConfig(raw: unknown): boolean {
  const o = asRecord(raw);
  if (!o) return false;
  if (o['bookSourceUrl'] !== undefined || o['feedUrl'] !== undefined) return false;
  if (o['apiUrl'] !== undefined) return false;
  // `#914` lives-only 配置（只带直播源、没有 sites）也要能被认领 ——
  // 用户从别人那里拿到的直播配置经常就是这种形态。
  return Array.isArray(o['sites']) || Array.isArray(o['urls']) || Array.isArray(o['lives']);
}

/**
 * 是否是「单条 TVBox 站点」——派生源入库后，`raw` 就是一条 site。
 *
 * ⚠️ 不能只看「有 api」：Legado 书源也可能有 `api` 字段。这里要求
 * 「有 `api` 且 有 `type`/`key`」并且**不含**其它方言主键，才算 tvbox。
 */
export function isTvBoxSite(raw: unknown): boolean {
  const o = asRecord(raw);
  if (!o) return false;
  if (o['bookSourceUrl'] !== undefined || o['feedUrl'] !== undefined || o['apiUrl'] !== undefined) return false;
  if (o['type'] === undefined) return false;
  return typeof o['api'] === 'string' && o['api'].length > 0;
}

/** 单条 site 归一化（`undefined` = 这条不成立，调用方跳过） */
export function normalizeSite(raw: unknown, warehouse?: string): TvBoxSite | undefined {
  const o = asRecord(raw);
  if (!o) return undefined;

  const api = str(o['api']);
  const key = str(o['key']);
  if (!api && !key) return undefined;

  const extRaw = o['ext'];
  const ext =
    typeof extRaw === 'string'
      ? extRaw
      : extRaw === undefined || extRaw === null
        ? undefined
        : JSON.stringify(extRaw);

  const site: TvBoxSite = {
    key: key || `tvbox_${api}`,
    name: str(o['name']) || key || api,
    type: int(o['type'], 3),
    api,
    playerType: int(o['playerType'], -1),
    searchable: flag(o['searchable'], true),
    quickSearch: flag(o['quickSearch'], true),
    filterable: flag(o['filterable'], false),
    hide: flag(o['hide'], false),
  };

  if (ext !== undefined) site.ext = ext;
  const jar = str(o['jar']);
  if (jar) site.jar = jar;
  const playUrl = str(o['playUrl']);
  if (playUrl) site.playUrl = playUrl;
  const click = str(o['click']);
  if (click) site.click = click;
  const style = str(o['style']);
  if (style) site.style = style;
  if (Array.isArray(o['categories'])) site.categories = o['categories'].map((c) => String(c));
  const header = asRecord(o['header']);
  if (header) {
    const h: Record<string, string> = {};
    for (const [k, v] of Object.entries(header)) h[k] = String(v);
    if (Object.keys(h).length) site.header = h;
  }
  // `#892` warehouse 是**派生字段**（多仓展开时打的线路名），但导入链路会对合并后的
  // 配置**再次** normalize —— 不从 raw 里读回来就会丢，按线路分组随之失效。
  const warehouseName = warehouse ?? str(o['warehouse']);
  if (warehouseName) site.warehouse = warehouseName;

  return site;
}

function normalizeLives(v: unknown): TvBoxLive[] {
  if (!Array.isArray(v)) return [];
  const out: TvBoxLive[] = [];
  for (const item of v) {
    // 上游允许 `lives: ["http://…/live.txt"]` 这种纯字符串写法
    if (typeof item === 'string') {
      const url = item.trim();
      if (url) out.push({ name: '直播源', type: 0, url });
      continue;
    }
    const o = asRecord(item);
    if (!o) continue;
    const url = str(o['url']);
    if (!url) continue;
    const live: TvBoxLive = { name: str(o['name']) || '直播源', type: int(o['type'], 0), url };
    const ua = str(o['ua']);
    if (ua) live.ua = ua;
    // 上游 EPG 字段写法不统一：`epg` 最常见，`epgUrl` / `epgurl` 也出现在真实配置里
    const epg = str(o['epg']) || str(o['epgUrl']) || str(o['epgurl']);
    if (epg) live.epg = epg;
    const logo = str(o['logo']);
    if (logo) live.logo = logo;
    // `#914` 与站点同理：合并后的配置再归一化时，warehouse 要从 raw 读回来
    const warehouse = str(o['warehouse']);
    if (warehouse) live.warehouse = warehouse;
    out.push(live);
  }
  return out;
}

function normalizeParses(v: unknown): TvBoxParse[] {
  if (!Array.isArray(v)) return [];
  const out: TvBoxParse[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o) continue;
    const url = str(o['url']);
    if (!url) continue;
    const p: TvBoxParse = { name: str(o['name']) || '未命名解析', type: int(o['type'], 1), url };
    if (o['ext'] !== undefined) p.ext = o['ext'];
    out.push(p);
  }
  return out;
}

function normalizeHeaders(v: unknown): TvBoxHeaderRule[] {
  if (!Array.isArray(v)) return [];
  const out: TvBoxHeaderRule[] = [];
  for (const item of v) {
    const o = asRecord(item);
    if (!o) continue;
    const host = str(o['host']);
    const header = asRecord(o['header']);
    if (!host || !header) continue;
    const h: Record<string, string> = {};
    for (const [k, val] of Object.entries(header)) h[k] = String(val);
    out.push({ host, header: h });
  }
  return out;
}

/**
 * 让缺 `jar` 的 spider 站点继承配置顶层的 `spider`（`#891`）。
 *
 * 只对**类名型 api** 生效：`csp_Xxx` / `com.x.Y` 这种才是 jar 里的类；
 * `./lib/drpy.min.js`、`.py` 走的是脚本运行时，塞 jar 反而会让它走错路。
 */
export function applyGlobalSpider(sites: TvBoxSite[], spider: string | undefined): void {
  const pack = String(spider ?? '').trim();
  if (!pack) return;
  for (const s of sites) {
    if (s.jar && s.jar.trim()) continue;
    if (s.type !== 3) continue;
    const api = String(s.api ?? '').trim();
    if (!api) continue;
    if (/\.(js|py)(\?|$)/i.test(api)) continue; // 脚本运行时
    s.jar = pack;
  }
}

/**
 * 归一化一份配置。`name` 缺省取 `urls` 里给的名字（多仓展开时由调用方传入）。
 * 重复 `key` 以**先出现者**为准（与上游「后者不覆盖前者」一致）。
 */
export function normalizeConfig(raw: unknown, name?: string): TvBoxConfig {
  const o = asRecord(raw) ?? {};
  const seen = new Set<string>();
  const sites: TvBoxSite[] = [];
  const rawSites = Array.isArray(o['sites']) ? o['sites'] : [];
  for (const item of rawSites) {
    const s = normalizeSite(item);
    if (!s) continue;
    if (seen.has(s.key)) continue;
    seen.add(s.key);
    sites.push(s);
  }

  applyGlobalSpider(sites, str(o['spider']) || undefined);
  const cfg: TvBoxConfig = {
    name: name || str(o['name']) || '未命名配置',
    sites,
    lives: normalizeLives(o['lives']),
    parses: normalizeParses(o['parses']),
    ...(str(o['spider']) ? { spider: str(o['spider']) } : {}),
    flags: Array.isArray(o['flags']) ? o['flags'].map((f) => String(f)) : [],
    headers: normalizeHeaders(o['headers']),
    raw,
  };
  const notice = str(o['notice']);
  if (notice) cfg.notice = notice;
  const version = str(o['version']);
  if (version) cfg.version = version;
  return cfg;
}
