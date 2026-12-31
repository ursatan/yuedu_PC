/**
 * `#914` 直播 / IPTV 路由簇（批4 C4-3：从 `app.ts` **原样搬移**，判据与文案一字未改）。
 *
 * 为什么这一簇先拆：它只依赖 `liveStore` / `liveEpg` / `epgSourcesStore` 三个独立存储，
 * 不碰源库、不碰批处理子进程、不碰 hub 的运行时状态 —— 拆出来对行为面最小。
 *
 * 边界（重要）：
 *  · 注册函数直接挂在**同一个 Fastify 实例**上（不用 `app.register` 造封装，否则钩子继承语义会变）；
 *  · `liveSourceName` 与 `livePreviewOf` 仍留在 `app.ts`（导入/预览路径共用），这里按依赖注入取用；
 *  · 缓存 `livePlaylistCache` 随路由簇走：它就是「清单 → 频道」的读缓存，没有第二个读者。
 */
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type {
  EpgSourceWrap,
  EpgSourcesResult,
  LiveEpgResult,
  LivePlaylistResult,
  LiveSourceImportResult,
  LiveSourceItem,
  LiveSourceWrap,
  OkResult,
} from '@yuedu/core/contract';
import { isShortLivedUrl } from '../hls';
import { detectLivePlaylistKind, mergeLivePlaylist, parseLivePlaylist, type LivePlaylist } from '../live-playlist';
import { decodeLivePayload, decodeLivePayloadBase64 } from '../live-payload';
import { createEpgService, resolveEpgLookup } from '../live-epg';
import { createLiveStore } from '../live-store';
import { createEpgSourcesStore } from '../epg-sources';
import { shouldRetryUpstream5xx } from '../proxy-status';
import { createHttpClient, type HttpClient, type HttpResponse } from '@yuedu/core';

/** R39：直播清单出口统一走 core `HttpClient`（测试注入 client） */
const liveHttp = createHttpClient();

/** 路由簇要用到的外部依赖（全部由 `createApp()` 传入，模块自身不持有全局态） */
export interface LiveRoutesDeps {
  liveStore: ReturnType<typeof createLiveStore>;
  liveEpg: ReturnType<typeof createEpgService>;
  epgSourcesStore: ReturnType<typeof createEpgSourcesStore>;
  /** 源名推导（导入路径共用同一实现，见 `app.ts`） */
  liveSourceName(label: string | undefined, url?: string): string;
}

/** 单份清单字节上限（txt 通常几十 KB；超限视为异常，不把内存拖死） */
const LIVE_PLAYLIST_MAX_BYTES = 8 * 1024 * 1024;

/**
 * `#920` 抓取在线清单（15s 超时、8MB 上限、GBK 兼容）。
 *
 * `#928` 对上游 **5xx 做一次有限重试**：清单是整页数据、重放成本低，
 * 单机瞬时 5xx 很常见；旧实现直接把可恢复错误判死。只重试一次、250ms 退避。
 *
 * R39：出口走 core `HttpClient`（`client` 可注入，供本地假服务器用例断言 wire 语义）。
 */
export async function fetchLivePlaylistText(
  url: string,
  ua?: string,
  client: HttpClient = liveHttp,
): Promise<{ text: string; finalUrl: string }> {
  const attempt = async (): Promise<HttpResponse> => {
    try {
      return await client.request(url, {
        headers: {
          // TVBox 客户端默认 okhttp；源配置里写了 ua 就用源的
          'user-agent': ua || 'okhttp/3.12.0',
          accept: '*/*',
        },
        timeout: 15_000,
        responseType: 'arraybuffer',
        // 多读 1 字节：与改前「byteLength > 8MB 才拒」同口径（readStreamLimited 到界即截断）
        maxBodyBytes: LIVE_PLAYLIST_MAX_BYTES + 1,
      });
    } catch (e) {
      // 改前是 AbortError → '抓取超时（15s）'；HttpClient 把超时包成可读文案，这里按同一文案归一
      if (/超时|abort/i.test(String((e as Error)?.message ?? ''))) throw new Error('抓取超时（15s）');
      throw e;
    }
  };
  let res = await attempt();
  if (shouldRetryUpstream5xx(res.status)) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    res = await attempt();
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  const len = Number(res.headers['content-length'] ?? 0);
  if (len > LIVE_PLAYLIST_MAX_BYTES) throw new Error(`清单过大（${(len / 1024 / 1024).toFixed(1)} MB）`);
  const buf = new Uint8Array(res.body as ArrayBuffer);
  if (res.truncated || buf.byteLength > LIVE_PLAYLIST_MAX_BYTES) throw new Error('清单过大（超过 8MB）');
  // `#931` `.m3u.gz` 魔数解压；中文老清单（GBK 无 charset 头）严格 UTF-8 失败时按 GBK 解
  return { text: decodeLivePayload(buf, res.headers['content-type'] ?? ''), finalUrl: res.url || url };
}

export function registerLiveRoutes(app: FastifyInstance, deps: LiveRoutesDeps): void {
  const { liveStore, liveEpg, epgSourcesStore, liveSourceName } = deps;

/* ---------------------------------------------------------------------------
 * `#914` 直播 / IPTV（第一个切片）
 *
 * 数据来源：TVBox 配置的 `lives` 段（导入时由 `parseImportText.lives` 带出并落盘）。
 * 播放列表在服务端抓取 + 解析成「分组 → 频道」：跨域与 UA 都由服务端控制，
 * 前端只拿结构化数据；用户地址里的 UA 随源存储（`lives[].ua`）。
 * ------------------------------------------------------------------------- */
/**
 * `#931` 非直播清单的导入拒绝文案。
 *
 * 用户实测把 EPG 地址（`t.xml.gz`）填进「在线链接」后，XMLTV 被 txt 解析器
 * 硬凑成一批乱码频道 —— 必须在**写入任何频道之前**按内容类型拒绝，并告诉用户正确入口。
 */
function liveImportRejectMessage(kind: ReturnType<typeof detectLivePlaylistKind>): string | undefined {
  if (kind === 'xmltv') {
    return '这是一份 EPG 节目单（XMLTV），不是直播频道清单：请到「设置 → EPG」添加；直播源只接受 txt / m3u / JSON 频道清单。未写入任何频道。';
  }
  if (kind === 'html') {
    return '该地址返回的是网页而不是直播清单：请确认填入的是 txt / m3u / m3u8 的直链（需要登录或 UA 的请先在源里配置）。未写入任何频道。';
  }
  if (kind === 'json') return '这是一份 JSON，但里面没有直播频道（groups / lives / channel）。未写入任何频道。';
  if (kind === 'unknown') {
    return '内容不是直播清单：没有 #EXTM3U / #EXTINF，也没有「频道名,http(s)地址」行。未写入任何频道。';
  }
  return undefined;
}

/** 播放列表缓存：同一源 5 分钟内复用（换台/切回不必反复抓清单） */
const LIVE_PLAYLIST_TTL_MS = 5 * 60 * 1000;
const livePlaylistCache = new Map<string, { at: number; url: string; playlist: LivePlaylist }>();

/** `#1051` 返回值类型来自契约层：`{ items: LiveSourceItem[] }` */
app.get('/api/live/sources', async (): Promise<{ items: LiveSourceItem[] }> => ({ items: liveStore.list() }));

/**
 * `#920` 直播页导入入口：在线链接（立即抓取并保存快照，之后可重新拉取）
 * 或本地 txt / m3u（整份清单落成一条源）。返回解析摘要，前端可立即切换并显示频道。
 */
app.post<{
  Body: {
    name?: string;
    url?: string;
    text?: string;
    bytes?: string;
    group?: string;
    ua?: string;
    epg?: string;
    sourceName?: string;
    /** `#940` 在线链接导入时直接存为本地副本 */
    localCopy?: boolean;
  };
}>('/api/live/sources', async (req, reply) => {
  const b = req.body ?? {};
  let text = typeof b.text === 'string' ? b.text : '';
  const bytes = typeof b.bytes === 'string' ? b.bytes : '';
  const url = typeof b.url === 'string' ? b.url.trim() : '';
  const group = typeof b.group === 'string' ? b.group.trim() : '';
  const ua = typeof b.ua === 'string' ? b.ua.trim() : '';
  const epg = typeof b.epg === 'string' ? b.epg.trim() : '';
  const nameHint = typeof b.name === 'string' ? b.name.trim() : '';
  const sourceName = typeof b.sourceName === 'string' ? path.basename(b.sourceName.trim()) : '';

  // `#935` 本地文件走原始字节：浏览器按 UTF-8 解 GBK / gzip 会得到乱码，必须在服务端解
  if (!text.trim() && bytes.trim()) {
    try {
      text = decodeLivePayloadBase64(bytes);
    } catch (e) {
      return reply.code(400).send({ error: `文件内容解码失败：${e instanceof Error ? e.message : String(e)}` });
    }
  }

  if (text.trim()) {
    const kind = detectLivePlaylistKind(text);
    // `#931` EPG / 网页 / 未知文本在解析前直接拒绝：txt 解析器对 XMLTV 会凑出乱码频道
    if (kind === 'xmltv' || kind === 'html' || kind === 'unknown') {
      return reply.code(400).send({ error: liveImportRejectMessage(kind) });
    }
    const playlist = parseLivePlaylist(text);
    if (!playlist.total) {
      return reply.code(400).send({ error: liveImportRejectMessage(kind) ?? '没有解析到频道：请确认文件是 txt / m3u 直播清单' });
    }
    const saved = liveStore.saveLocal({
      name: liveSourceName(nameHint || sourceName),
      text,
      format: playlist.format,
      ...(group ? { group } : {}),
      ...(ua ? { ua } : {}),
      ...(epg ? { epg } : {}),
      ...(sourceName ? { sourceName } : {}),
    });
    return {
      source: saved.record,
      added: saved.added,
      playlist: { format: playlist.format, total: playlist.total, groups: playlist.groups.length, skipped: playlist.skipped ?? 0 },
    } satisfies LiveSourceImportResult;
  }

  if (!/^https?:\/\//i.test(url)) return reply.code(400).send({ error: '请输入 http(s) 开头的直播清单地址' });
  try {
    const fetched = await fetchLivePlaylistText(url, ua);
    const kind = detectLivePlaylistKind(fetched.text);
    // `#931` 先识别内容类型再解析：EPG（XMLTV）/ 网页 / 未知文本一律不写频道
    if (kind === 'xmltv' || kind === 'html' || kind === 'unknown') {
      return reply.code(400).send({ error: liveImportRejectMessage(kind) });
    }
    const playlist = parseLivePlaylist(fetched.text, fetched.finalUrl);
    if (!playlist.total) {
      return reply.code(400).send({ error: liveImportRejectMessage(kind) ?? '没有解析到频道：请确认地址指向 txt / m3u 直播清单' });
    }
    const saved = liveStore.saveRemote({
      name: liveSourceName(nameHint, url),
      url,
      text: fetched.text,
      format: playlist.format,
      ...(b.localCopy === true ? { localCopy: true } : {}),
      ...(group ? { group } : {}),
      ...(ua ? { ua } : {}),
      ...(epg ? { epg } : {}),
      ...(sourceName ? { sourceName } : {}),
    });
    livePlaylistCache.set(saved.record.id, { at: saved.record.fetchedAt ?? Date.now(), url, playlist });
    return {
      source: saved.record,
      added: saved.added,
      playlist: { format: playlist.format, total: playlist.total, groups: playlist.groups.length, skipped: playlist.skipped ?? 0 },
    } satisfies LiveSourceImportResult;
  } catch (e) {
    return reply.code(502).send({ error: `直播清单抓取失败：${e instanceof Error ? e.message : String(e)}` });
  }
});

/** `#920` 编辑直播源：名称 / 地址 / 分组 / UA / EPG（本地源地址只读） */
app.put<{
  Params: { id: string };
  Body: { name?: string; url?: string; group?: string | null; ua?: string | null; epg?: string | null; logo?: string | null };
}>('/api/live/sources/:id', async (req, reply) => {
  const current = liveStore.list().find((s) => s.id === req.params.id);
  if (!current) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  const b = req.body ?? {};
  if (b.url !== undefined && current.kind !== 'local' && !/^https?:\/\//i.test(String(b.url).trim())) {
    return reply.code(400).send({ error: '在线直播源地址必须是 http(s)' });
  }
  const rec = liveStore.update(req.params.id, {
    ...(b.name !== undefined ? { name: String(b.name) } : {}),
    ...(b.url !== undefined && current.kind !== 'local' ? { url: String(b.url) } : {}),
    ...(b.group !== undefined ? { group: b.group } : {}),
    ...(b.ua !== undefined ? { ua: b.ua } : {}),
    ...(b.epg !== undefined ? { epg: b.epg } : {}),
    ...(b.logo !== undefined ? { logo: b.logo } : {}),
  });
  if (!rec) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  livePlaylistCache.delete(req.params.id);
  liveEpg.invalidate(req.params.id);
  return { source: rec } satisfies LiveSourceWrap;
});

/**
 * `#940` 存本地：把在线源的清单存成磁盘副本并标记「优先读本地」。
 * 已有快照（导入/上次在线拉取写入）就直接钉住；没有才回源抓取一次。
 */
app.post<{ Params: { id: string } }>('/api/live/sources/:id/local', async (req, reply) => {
  const source = liveStore.list().find((s) => s.id === req.params.id);
  if (!source) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  if (source.kind === 'local') return reply.code(400).send({ error: '本地文件源本身就是本地清单，无需存本地' });

  const pin = (text: string, format: LivePlaylist['format']) => {
    const rec = liveStore.saveLocalCopy(source.id, text, format);
    if (!rec) return undefined;
    livePlaylistCache.set(rec.id, { at: rec.fetchedAt ?? Date.now(), url: rec.url, playlist: parseLivePlaylist(text, rec.url) });
    liveEpg.invalidate(rec.id);
    return rec;
  };

  const cached = liveStore.readPlaylist(source);
  if (cached !== undefined) {
    try {
      const playlist = parseLivePlaylist(cached, source.url);
      const rec = pin(cached, playlist.format);
      if (rec) return { source: rec } satisfies LiveSourceWrap;
    } catch {
      // 旧快照损坏：走下面的在线抓取
    }
  }

  try {
    const fetched = await fetchLivePlaylistText(source.url, source.ua);
    const kind = detectLivePlaylistKind(fetched.text);
    if (kind === 'xmltv' || kind === 'html' || kind === 'unknown') {
      return reply.code(400).send({ error: liveImportRejectMessage(kind) ?? '该地址返回的不是直播清单' });
    }
    const playlist = parseLivePlaylist(fetched.text, fetched.finalUrl);
    if (!playlist.total) {
      return reply.code(400).send({ error: liveImportRejectMessage(kind) ?? '没有解析到频道：请确认地址指向 txt / m3u 直播清单' });
    }
    const rec = pin(fetched.text, playlist.format);
    if (!rec) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
    return { source: rec } satisfies LiveSourceWrap;
  } catch (e) {
    return reply.code(502).send({ error: `保存本地副本失败：${e instanceof Error ? e.message : String(e)}` });
  }
});

/** `#940` 删除已存的本地副本：保留直播源，回到在线拉取 */
app.delete<{ Params: { id: string } }>('/api/live/sources/:id/local', async (req, reply) => {
  const current = liveStore.list().find((s) => s.id === req.params.id);
  if (!current) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  if (current.kind === 'local') return reply.code(400).send({ error: '本地文件源没有单独的本地副本' });
  const rec = liveStore.dropLocalCopy(req.params.id);
  if (!rec) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  livePlaylistCache.delete(rec.id);
  liveEpg.invalidate(rec.id);
  return { source: rec } satisfies LiveSourceWrap;
});

/** `#920` 复制直播源（快照一并复制，id 独立） */
app.post<{ Params: { id: string } }>('/api/live/sources/:id/copy', async (req, reply) => {
  const rec = liveStore.copy(req.params.id);
  if (!rec) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  return { source: rec } satisfies LiveSourceWrap;
});

app.delete<{ Params: { id: string } }>('/api/live/sources/:id', async (req, reply) => {
  if (!liveStore.remove(req.params.id)) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
  livePlaylistCache.delete(req.params.id);
  liveEpg.invalidate(req.params.id);
  return { ok: true } satisfies OkResult;
});

/* ═══════════════ `#921`/`#924` 自定义 EPG 源地址簿 ═══════════════
 * 可同时启用多条，列表顺序 = 优先级；查询时靠前的先试，命中频道的第一个胜出。
 * 不预置任何地址、也没有推荐列表，全部由用户自行添加。节目单可以是 XMLTV `.xml` 或 gzip `.gz`。
 */
app.get('/api/live/epg-sources', async (): Promise<EpgSourcesResult> => epgSourcesStore.view());

app.post<{ Body: { name?: unknown; url?: unknown } }>('/api/live/epg-sources', async (req, reply) => {
  try {
    const source = epgSourcesStore.add({
      ...(typeof req.body?.name === 'string' ? { name: req.body.name } : {}),
      url: typeof req.body?.url === 'string' ? req.body.url : '',
    });
    return { source, ...epgSourcesStore.view() } satisfies EpgSourceWrap;
  } catch (e) {
    return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.patch<{ Params: { id: string }; Body: { name?: unknown; url?: unknown } }>(
  '/api/live/epg-sources/:id',
  async (req, reply) => {
    try {
      const source = epgSourcesStore.update(req.params.id, {
        ...(typeof req.body?.name === 'string' ? { name: req.body.name } : {}),
        ...(typeof req.body?.url === 'string' ? { url: req.body.url } : {}),
      });
      return { source, ...epgSourcesStore.view() } satisfies EpgSourceWrap;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return reply.code(msg.includes('不存在') ? 404 : 400).send({ error: msg });
    }
  },
);

app.post<{ Params: { id: string } }>('/api/live/epg-sources/:id/copy', async (req, reply) => {
  try {
    const source = epgSourcesStore.copy(req.params.id);
    return { source, ...epgSourcesStore.view() } satisfies EpgSourceWrap;
  } catch (e) {
    return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** 启用（可多条同时启用）；停用走 `deactivate` */
app.post<{ Params: { id: string } }>('/api/live/epg-sources/:id/activate', async (req, reply) => {
  try {
    const source = epgSourcesStore.activate(req.params.id);
    return { source, ...epgSourcesStore.view() } satisfies EpgSourceWrap;
  } catch (e) {
    return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

app.post<{ Params: { id: string } }>('/api/live/epg-sources/:id/deactivate', async (req, reply) => {
  try {
    const source = epgSourcesStore.setEnabled(req.params.id, false);
    return { source, ...epgSourcesStore.view() } satisfies EpgSourceWrap;
  } catch (e) {
    return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** 调整已启用源之间的优先级（列表顺序） */
app.post<{ Params: { id: string }; Body: { direction?: unknown } }>(
  '/api/live/epg-sources/:id/move',
  async (req, reply) => {
    const direction = req.body?.direction === 'down' ? 'down' : 'up';
    try {
      const source = epgSourcesStore.move(req.params.id, direction);
      return { source, ...epgSourcesStore.view() } satisfies EpgSourceWrap;
    } catch (e) {
      return reply.code(404).send({ error: e instanceof Error ? e.message : String(e) });
    }
  },
);

app.delete<{ Params: { id: string } }>('/api/live/epg-sources/:id', async (req, reply) => {
  if (!epgSourcesStore.remove(req.params.id)) return reply.code(404).send({ error: 'EPG 源不存在' });
  return epgSourcesStore.view() satisfies EpgSourcesResult;
});

app.get<{ Params: { id: string }; Querystring: { refresh?: string; merge?: string } }>(
  '/api/live/playlist/:id',
  async (req, reply) => {
    let source = liveStore.list().find((s) => s.id === req.params.id);
    if (!source) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });

    /** `#925` 同组同名频道归并默认开启；`?merge=0` 时每个条目独立返回 */
    const merge = req.query.merge !== '0';
    const view = (playlist: LivePlaylist): LivePlaylist => (merge ? mergeLivePlaylist(playlist) : playlist);

    const now = Date.now();
    const refresh = req.query.refresh === '1';
    /**
     * `#928` **短时效鉴权地址不缓存**：清单地址本身带 token/expires/sign 时，
     * 5 分钟缓存可能已跨过签名有效期；每次都回源，失败仍可退回磁盘快照。
     */
    const cacheable = !isShortLivedUrl(source.url);

    // `#940` 刷新列表：已存本地的在线源先清掉本地副本，再按在线地址重新拉取
    if (refresh && source.kind !== 'local' && source.localCopy) {
      const dropped = liveStore.dropLocalCopy(source.id, now);
      if (dropped) source = dropped;
      livePlaylistCache.delete(source.id);
      liveEpg.invalidate(source.id);
    }

    // `#940` 已存本地副本的在线源：优先读磁盘清单，不再每次回源
    if (source.kind !== 'local' && source.localCopy) {
      const text = liveStore.readPlaylist(source);
      if (text !== undefined) {
        const playlist = parseLivePlaylist(text, source.url);
        const at = source.fetchedAt ?? now;
        if (cacheable) livePlaylistCache.set(source.id, { at, url: source.url, playlist });
        return { source, ...view(playlist), fetchedAt: at, cached: true, local: true } satisfies LivePlaylistResult;
      }
      // 标记在但快照丢了：自愈回在线源，继续走下面的回源逻辑
      const healed = liveStore.dropLocalCopy(source.id, now);
      if (healed) source = healed;
    }

    const hit = livePlaylistCache.get(source.id);
    if (cacheable && hit && hit.url === source.url && !refresh && now - hit.at < LIVE_PLAYLIST_TTL_MS) {
      return { source, ...view(hit.playlist), fetchedAt: hit.at, cached: true, ...(source.kind === 'local' ? { local: true } : {}) };
    }

    // 本地文件源：永远读服务端保存的清单，不发网络请求
    if (source.kind === 'local') {
      const text = liveStore.readPlaylist(source);
      if (!text) return reply.code(410).send({ error: '本地直播清单已丢失，请重新导入', source });
      const playlist = parseLivePlaylist(text);
      livePlaylistCache.set(source.id, { at: now, url: source.url, playlist });
      return { source, ...view(playlist), fetchedAt: now, cached: true, local: true } satisfies LivePlaylistResult;
    }

    const started = Date.now();
    try {
      const fetched = await fetchLivePlaylistText(source.url, source.ua);
      // `#931` 地址被改成 EPG / 网页时不要把坏内容写进快照，直接如实报错
      const kind = detectLivePlaylistKind(fetched.text);
      if (kind === 'xmltv' || kind === 'html' || kind === 'unknown') {
        throw new Error(liveImportRejectMessage(kind) ?? '该地址返回的不是直播清单');
      }
      const playlist = parseLivePlaylist(fetched.text, fetched.finalUrl);
      // `#920` 在线清单也保存一份快照：断网/上游挂掉时还能看上次的频道
      const updated = liveStore.cachePlaylist(source.id, fetched.text, playlist.format) ?? source;
      if (cacheable) livePlaylistCache.set(source.id, { at: now, url: source.url, playlist });
      return { source: updated, ...view(playlist), fetchedAt: now, cached: false, elapsedMs: Date.now() - started } satisfies LivePlaylistResult;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // 抓取失败但有快照 ⇒ 用上次保存的频道降级（页面能看到数据，同时提示 stale）
      const text = liveStore.readPlaylist(source);
      if (text) {
        const playlist = parseLivePlaylist(text);
        if (cacheable) livePlaylistCache.set(source.id, { at: now, url: source.url, playlist });
        return { source, ...view(playlist), fetchedAt: source.fetchedAt ?? now, cached: true, stale: true, warning: msg } satisfies LivePlaylistResult;
      }
      return reply.code(502).send({ error: `直播清单抓取失败：${msg}`, source });
    }
  },
);

/**
 * `#914` 直播 EPG：按源抓取 XMLTV（含 `.xml.gz`），与传入频道按 tvg-id / 频道名匹配，
 * 返回与 `channels` **同下标**的「当前 / 下一档」；body 带 `schedule:true` 时
 * 每个槽位额外带当天完整节目（`programs`，直播页整日时间轴用）。
 *
 * 为什么用 POST：一次换台可能涉及整屏频道，GET 查询串装不下几百个名字；
 * 服务端匹配后只回节目，不必把整份节目单（动辄几千频道）推给前端。
 * 节目单缺失/超时/解析失败都回 200 + `available:false`——页面如实提示，播放不受影响。
 *
 * `#921`/`#924` 起**没有内置兜底服务**：地址优先级是「直播源/清单显式地址 > 设置页启用的
 * 自定义 EPG（可多条，按用户设定优先级依次尝试）」，第一个真正匹配到频道的源胜出；
 * 都没有或都失败时返回 mode='none' 或 'configured'/'custom' 的可读原因，并区分
 * 「未添加」「已添加但未启用」「已启用但抓取失败」。
 */
app.post<{ Params: { id: string }; Body: { channels?: unknown; epg?: unknown; schedule?: unknown } }>(
  '/api/live/epg/:id',
  async (req, reply) => {
    const source = liveStore.list().find((s) => s.id === req.params.id);
    if (!source) return reply.code(404).send({ error: 'LIVE_NOT_FOUND' });
    const raw = Array.isArray(req.body?.channels) ? req.body.channels : [];
    /** `#914` 整日时间轴：`schedule:true` 时在匹配结果里附带当天完整节目，默认仍只回当前/下一档 */
    const lookupOptions = { includePrograms: req.body?.schedule === true };
    /**
     * `#914` EPG 地址优先级：`lives[].epg`（配置显式）> 清单头 `x-tvg-url`（服务端已解析并缓存）
     * > 前端随请求带上的清单头地址（缓存被清/过期时兜底）。
     */
    const cached = livePlaylistCache.get(source.id);
    const playlistEpg = cached && cached.url === source.url ? cached.playlist.epg : undefined;
    const bodyEpg = typeof req.body?.epg === 'string' ? req.body.epg.trim() : '';
    const epgUrl = source.epg || playlistEpg || bodyEpg || '';
    const channels = raw.slice(0, 5000).map((x) => {
      const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
      const name = typeof o['name'] === 'string' ? o['name'].trim() : '';
      const tvgId = typeof o['tvgId'] === 'string' ? o['tvgId'].trim() : '';
      return { ...(name ? { name } : {}), ...(tvgId ? { tvgId } : {}) };
    });
    const view = epgSourcesStore.view();
    /**
     * `#1051` 返回值受契约约束：`resolveEpgLookup` 的形状若与 `LiveEpgResult` 走偏，
     * 这里编译期就红（以前只有前端 `as LiveEpgResult` 硬断言，改名不会报错）。
     */
    const out = await resolveEpgLookup(
      liveEpg,
      {
        sourceId: source.id,
        ...(epgUrl ? { primaryUrl: epgUrl } : {}),
        actives: view.items.filter((x) => x.enabled),
        sourceCount: view.items.length,
      },
      channels,
      undefined,
      lookupOptions,
    );
    return out satisfies LiveEpgResult;
  },
);
}
