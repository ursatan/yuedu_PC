/**
 * `#912` **网盘转存临时文件清理（PC 侧补齐）**。
 *
 * ## 为什么需要这一层
 *
 * 网盘类源（`csp_PanCms` / `csp_WoggSite`）的「分享 → 转存到自己网盘 → 取直链」
 * 全部发生在第三方 spider jar 里，本仓只负责注入 cookie、调 `playerContent`。
 * 用户实测两盘表现不一致：
 *
 * | 盘 | 现象 |
 * |---|---|
 * | 百度 | 只看到 1 个文件，之后又没了 |
 * | 夸克 | 攒了好几个文件，一直不删 |
 *
 * 反编译实际在用的 jar（`data/tvbox-assets/jars/*.jar`，来源 `tan2.php`）后确认：
 *  - 夸克播放路径 `H.r(int,String)` **完全没有调用删除**；jar 里的「清空 TV 目录」
 *    (`H.d()` / `file/delete`) 只在 `H.L(String,boolean)`（转存并分享）里被调用。
 *  - 百度播放路径 `E.z(int,String)` 会调 `E.e()`「清理上次播放目录」，但目标路径
 *    等于 `/TV` 或以 `/TV/` 开头时直接 return；而 `E.z` 转存成功后把该字段设为 `/TV`
 *    ⇒ 这个版本实际也不会删 `/TV`。
 *  - 两盘都往网盘根目录的 `/TV` 里转存（百度 `path=/TV`；夸克按名字 `TV` 找/建目录）。
 *
 * ⇒ PC 侧此前**没有任何清理动作**，两盘不一致的根源在 jar 的两套 driver，
 *   而不是本仓的路径/命名。这里补一个与平台无关的清理：播放结束/失败后调用，
 *   只碰 spider 自己的 `/TV` 工作目录。
 *
 * ## 安全边界（重要）
 *
 *  1. **只删 `/TV` 顶层、视频扩展名**的文件（与 jar 自己的判据一致），不动其它目录；
 *  2. **只删修改时间早于 `minAgeMs`（默认 30 分钟）的**——保留失败重试 / 换集续播窗口；
 *  3. **保留最新的一个文件**，哪怕它已经超过时间窗（避免刚播完就被删）；
 *  4. 任何一步失败都只回报结果，不抛异常、不影响播放。
 *
 * 不内置账号：没有登录 cookie 的平台直接跳过。
 */
import { loadTvboxCookies, type PanPlatform } from './tvbox-cookies';

/** 与 jar 内 `.*\.(mp4|mkv|flv|ts|rmvb|avi|mov|wmv|mpg|mpeg|m2ts|3gp|webm|m4v)$` 对齐 */
const VIDEO_RE = /\.(mp4|mkv|flv|ts|rmvb|avi|mov|wmv|mpg|mpeg|m2ts|3gp|webm|m4v)$/i;

/** spider 的转存工作目录（两盘同名） */
export const PAN_WORK_DIR = 'TV';

/** 默认失败重试窗口：30 分钟内的文件一律不动 */
export const DEFAULT_MIN_AGE_MS = 30 * 60 * 1000;

const PC_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export interface PanCleanupOptions {
  /** 数据目录（读 `tvbox-cookies.json`） */
  dataDir: string;
  /** 时间窗：比它新的文件不删 */
  minAgeMs?: number;
  /** 只报告不删除（排查用） */
  dryRun?: boolean;
  /** 是否保留最新一个文件（默认 true） */
  keepNewest?: boolean;
  /** 注入 fetch（单测用） */
  fetchImpl?: typeof fetch;
  /** 注入当前时间（单测用） */
  now?: number;
}

export interface PanCleanupResult {
  platform: PanPlatform;
  ok: boolean;
  /** `/TV` 里的视频文件数 */
  scanned: number;
  /** 实际删除的文件名 */
  deleted: string[];
  /** 因时间窗/保留最新而跳过的文件数 */
  skipped: number;
  /** 没有 cookie ⇒ 跳过 */
  noCookie?: boolean;
  error?: string;
}

interface PanFile {
  name: string;
  /** 毫秒时间戳；未知为 NaN */
  mtime: number;
  /** 夸克/UC 用 fid，百度用 `/TV/name` 路径 */
  id: string;
}

function toMs(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  if (n > 1e12) return n; // 已是毫秒
  if (n > 1e9) return n * 1000; // 秒
  return NaN;
}

async function readJson(f: FetchLike, url: string, init?: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const r = await f(url, init);
    const t = await r.text();
    try {
      return JSON.parse(t) as Record<string, unknown>;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

/** 从结果里挑出「该删」的文件：视频 + 超时间窗 + 不是最新那个 */
function pickTargets(
  files: PanFile[],
  minAgeMs: number,
  now: number,
  keepNewest: boolean,
): { targets: PanFile[]; skipped: number; videos: number } {
  const videos = files.filter((f) => VIDEO_RE.test(f.name));
  if (!videos.length) return { targets: [], skipped: 0, videos: 0 };
  const newest = videos.reduce((a, b) => (Number.isFinite(b.mtime) && (!Number.isFinite(a.mtime) || b.mtime > a.mtime) ? b : a));
  const targets: PanFile[] = [];
  let skipped = 0;
  for (const f of videos) {
    const old = Number.isFinite(f.mtime) && f.mtime < now - minAgeMs;
    if (!old || (keepNewest && f === newest)) {
      skipped += 1;
      continue;
    }
    targets.push(f);
  }
  return { targets, skipped, videos: videos.length };
}

interface QuarkFamilySpec {
  platform: PanPlatform;
  base: string;
  referer: string;
}

const QUARK_FAMILY: Partial<Record<PanPlatform, QuarkFamilySpec>> = {
  quark: { platform: 'quark', base: 'https://drive-pc.quark.cn/1/clouddrive', referer: 'https://pan.quark.cn/' },
  uc: { platform: 'uc', base: 'https://pc-api.uc.cn/1/clouddrive', referer: 'https://drive.uc.cn/' },
};

/** 夸克/UC 共用同一套 clouddrive 接口形态（`file/sort` 列目录、`file/delete` 删） */
async function cleanupQuarkFamily(spec: QuarkFamilySpec, cookie: string, opts: Required<Pick<PanCleanupOptions, 'minAgeMs' | 'dryRun' | 'keepNewest'>>, now: number, fetchImpl: FetchLike): Promise<PanCleanupResult> {
  const headers = { Cookie: cookie, 'User-Agent': PC_UA, Referer: spec.referer };
  const sort = (fid: string, size: number) =>
    `${spec.base}/file/sort?pr=ucpro&fr=pc&uc_param_str=&pdir_fid=${encodeURIComponent(fid)}&_page=1&_size=${size}&_fetch_sub_dirs=0&_sort=file_type:asc,updated_at:desc`;

  const root = await readJson(fetchImpl, sort('0', 100), { headers });
  const rootList = ((root?.data as Record<string, unknown>)?.list as Array<Record<string, unknown>> | undefined) ?? [];
  const tv = rootList.find((x) => String(x.file_name ?? '') === PAN_WORK_DIR && (x.dir === true || Number(x.file_type) === 0));
  if (!tv?.fid) {
    return { platform: spec.platform, ok: true, scanned: 0, deleted: [], skipped: 0 };
  }
  const dir = await readJson(fetchImpl, sort(String(tv.fid), 200), { headers });
  const list = ((dir?.data as Record<string, unknown>)?.list as Array<Record<string, unknown>> | undefined) ?? [];
  const files: PanFile[] = list
    .filter((x) => String(x.file_name ?? '') && !(x.dir === true || Number(x.file_type) === 0))
    .map((x) => ({ name: String(x.file_name), mtime: toMs(x.updated_at), id: String(x.fid ?? '') }))
    .filter((f) => f.id);

  const { targets, skipped, videos } = pickTargets(files, opts.minAgeMs, now, opts.keepNewest);
  if (!targets.length) {
    return { platform: spec.platform, ok: true, scanned: videos, deleted: [], skipped };
  }
  if (opts.dryRun) {
    return { platform: spec.platform, ok: true, scanned: videos, deleted: targets.map((t) => t.name), skipped };
  }

  const res = await readJson(fetchImpl, `${spec.base}/file/delete?pr=ucpro&fr=pc&uc_param_str=`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action_type: 2, exclude_fids: [], filelist: targets.map((t) => t.id) }),
  });
  const code = Number(res?.code ?? NaN);
  if (!res || (Number.isFinite(code) && code !== 0)) {
    return {
      platform: spec.platform,
      ok: false,
      scanned: videos,
      deleted: [],
      skipped,
      error: `file/delete code=${String(res?.code ?? 'no-response')}`,
    };
  }
  return { platform: spec.platform, ok: true, scanned: videos, deleted: targets.map((t) => t.name), skipped };
}

function baiduForm(fields: Record<string, string>): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) p.set(k, v);
  return p;
}

async function cleanupBaidu(cookie: string, opts: Required<Pick<PanCleanupOptions, 'minAgeMs' | 'dryRun' | 'keepNewest'>>, now: number, fetchImpl: FetchLike): Promise<PanCleanupResult> {
  const headers = { Cookie: cookie, 'User-Agent': PC_UA, Referer: 'https://pan.baidu.com/disk/home' };
  const tokenRes = await readJson(
    fetchImpl,
    'https://pan.baidu.com/api/gettemplatevariable?clienttype=0&app_id=250528&web=1&fields=%5B%22bdstoken%22%5D',
    { headers },
  );
  const bdstoken = String((tokenRes?.result as Record<string, unknown> | undefined)?.bdstoken ?? '');
  if (!bdstoken) {
    return { platform: 'baidu', ok: false, scanned: 0, deleted: [], skipped: 0, error: '获取 bdstoken 失败（Cookie 可能已失效）' };
  }
  const listRes = await readJson(
    fetchImpl,
    `https://pan.baidu.com/api/list?dir=%2F${PAN_WORK_DIR}&order=time&desc=1&start=0&limit=200&web=1&app_id=250528&bdstoken=${encodeURIComponent(bdstoken)}`,
    { headers },
  );
  if (!listRes || Number(listRes.errno ?? 0) !== 0) {
    return { platform: 'baidu', ok: false, scanned: 0, deleted: [], skipped: 0, error: `api/list errno=${String(listRes?.errno ?? 'no-response')}` };
  }
  const list = (listRes.list as Array<Record<string, unknown>> | undefined) ?? [];
  const files: PanFile[] = list
    .filter((x) => Number(x.isdir ?? 0) === 0 && String(x.server_filename ?? ''))
    .map((x) => ({
      name: String(x.server_filename),
      mtime: toMs(x.server_mtime),
      id: `/${PAN_WORK_DIR}/${String(x.server_filename)}`,
    }));

  const { targets, skipped, videos } = pickTargets(files, opts.minAgeMs, now, opts.keepNewest);
  if (!targets.length) {
    return { platform: 'baidu', ok: true, scanned: videos, deleted: [], skipped };
  }
  if (opts.dryRun) {
    return { platform: 'baidu', ok: true, scanned: videos, deleted: targets.map((t) => t.name), skipped };
  }

  const q = baiduForm({ opera: 'delete', async: '2', onnest: 'fail', bdstoken, clienttype: '0', app_id: '250528', web: '1', channel: 'chunlei' });
  const res = await readJson(fetchImpl, `https://pan.baidu.com/api/filemanager?${q.toString()}`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: baiduForm({ filelist: JSON.stringify(targets.map((t) => t.id)) }).toString(),
  });
  const errno = Number(res?.errno ?? NaN);
  if (!res || (Number.isFinite(errno) && errno !== 0)) {
    return {
      platform: 'baidu',
      ok: false,
      scanned: videos,
      deleted: [],
      skipped,
      error: `filemanager errno=${String(res?.errno ?? 'no-response')}`,
    };
  }
  return { platform: 'baidu', ok: true, scanned: videos, deleted: targets.map((t) => t.name), skipped };
}

/** 清理单个平台；没有 cookie 时返回 `noCookie` 跳过 */
export async function cleanupPanWorkspace(platform: PanPlatform, opts: PanCleanupOptions): Promise<PanCleanupResult> {
  const cookie = String(loadTvboxCookies(opts.dataDir).byPan?.[platform] ?? '').trim();
  if (!cookie) return { platform, ok: true, scanned: 0, deleted: [], skipped: 0, noCookie: true };

  const minAgeMs = Number.isFinite(opts.minAgeMs) ? Math.max(0, Number(opts.minAgeMs)) : DEFAULT_MIN_AGE_MS;
  const norm = { minAgeMs, dryRun: Boolean(opts.dryRun), keepNewest: opts.keepNewest !== false };
  const now = Number.isFinite(opts.now) ? Number(opts.now) : Date.now();
  const fetchImpl = (opts.fetchImpl ?? fetch) as unknown as FetchLike;

  if (platform === 'baidu') {
    return cleanupBaidu(cookie, norm, now, fetchImpl).catch((e: unknown) => ({
      platform,
      ok: false,
      scanned: 0,
      deleted: [],
      skipped: 0,
      error: String((e as Error)?.message ?? e),
    }));
  }
  const spec = QUARK_FAMILY[platform];
  if (!spec) return { platform, ok: true, scanned: 0, deleted: [], skipped: 0, noCookie: true };
  return cleanupQuarkFamily(spec, cookie, norm, now, fetchImpl).catch((e: unknown) => ({
    platform,
    ok: false,
    scanned: 0,
    deleted: [],
    skipped: 0,
    error: String((e as Error)?.message ?? e),
  }));
}

/** 清理指定平台（`all` = 三个都试；没配置 cookie 的自动跳过） */
export async function cleanupPanWorkspaces(
  platforms: PanPlatform[] | 'all',
  opts: PanCleanupOptions,
): Promise<PanCleanupResult[]> {
  const list: PanPlatform[] = platforms === 'all' ? ['quark', 'uc', 'baidu'] : platforms;
  const out: PanCleanupResult[] = [];
  for (const p of list) out.push(await cleanupPanWorkspace(p, opts));
  return out;
}
