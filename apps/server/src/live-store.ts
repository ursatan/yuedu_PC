/**
 * `#914` 直播源存储（`DATA_DIR/live-sources.json`）。
 *
 * 为什么独立文件、不进源库：
 *  · 直播源不是「引擎源」——没有规则、没有目录/正文/搜索动作，塞进 sources 表会让
 *    源管理/体检/备份都多出一种无法编译的 kind；
 *  · 但它是**随 TVBox 配置导入的用户数据**，所以必须落盘（重启不丢）。
 *
 * 写入纪律与 `source-subscriptions.json` 一致：先写临时文件再 rename。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { ImportLiveRow } from '@yuedu/facade';

export type LivePlaylistFormat = 'm3u' | 'txt' | 'json';
export type LiveSourceKind = 'remote' | 'local';

export interface LiveSourceRecord {
  id: string;
  name: string;
  /** 远程清单地址；本地文件源为 `local:<file>`（不参与网络抓取） */
  url: string;
  /** 上游 `type`（0=txt 等，原样保留） */
  type: number | string;
  /** 来源仓库/配置名（左栏分组用） */
  group?: string;
  ua?: string;
  epg?: string;
  logo?: string;
  addedAt: number;
  updatedAt: number;
  /** `#920` remote = 在线链接（可重新拉取）；local = 用户导入的本地 txt/m3u */
  kind?: LiveSourceKind;
  /**
   * `#940` 在线源的「本地副本」标记：true 时优先读磁盘快照，不再每次回源；
   * 只有 remote 源有意义（local 源本身就是本地文件）。
   */
  localCopy?: boolean;
  /** 清单快照文件名（`live-playlists/<id>.<ext>`） */
  file?: string;
  format?: LivePlaylistFormat;
  /** 导入时的原始文件名（本地源显示用） */
  sourceName?: string;
  /** 最近一次抓取/保存清单的时间 */
  fetchedAt?: number;
}

export interface LiveImportResult {
  added: number;
  updated: number;
  /** `skipExisting` 口径下「同地址已存在、按忽略处理」的条数 */
  skipped?: number;
  total: number;
}

/** `#920` 直接新建/更新直播源（直播页导入入口） */
export interface LiveSourceInput {
  name: string;
  /** 远程地址；本地文件源不传 */
  url?: string;
  /** 清单原文；本地文件源必填，在线链接由路由抓取后传入 */
  text?: string;
  format?: LivePlaylistFormat;
  group?: string;
  ua?: string;
  epg?: string;
  logo?: string;
  type?: number | string;
  sourceName?: string;
  /** `local` = 本地文件；缺省按 url 判断 */
  kind?: LiveSourceKind;
  /** `#940` 导入在线链接时直接存为本地副本（之后优先读本地） */
  localCopy?: boolean;
}

export interface LiveSourcePatch {
  name?: string;
  url?: string;
  group?: string | null;
  ua?: string | null;
  epg?: string | null;
  logo?: string | null;
}

export interface LiveSourceSaveResult {
  record: LiveSourceRecord;
  added: boolean;
}

export interface LiveStore {
  file: string;
  list(): LiveSourceRecord[];
  /** 导入时合并（按 url 去重）：同 url 更新字段，保留首次 addedAt */
  /**
   * 按来源导入（TVBox `lives` 段）：`skipExisting` = **同地址已存在就忽略**（保留用户改过的名称/分组），
   * 用户 2026-12-06 的切仓口径（「同地址/同文件直播源忽略，没有就正常导入」）。
   */
  applyImported(items: readonly ImportLiveRow[], now?: number, opts?: { skipExisting?: boolean }): LiveImportResult;
  /** `#920` 新建/覆盖本地文件直播源（按名称去重，重复导入不新增） */
  saveLocal(input: LiveSourceInput, now?: number): LiveSourceSaveResult;
  /** `#920` 新建/覆盖在线直播源，并保存清单快照 */
  saveRemote(input: LiveSourceInput, now?: number): LiveSourceSaveResult;
  /** 把已抓取的清单写入快照（TVBox 导入的远程源 / 刷新复用） */
  cachePlaylist(id: string, text: string, format: LivePlaylistFormat, now?: number): LiveSourceRecord | undefined;
  /** `#940` 把在线源的清单存为本地副本，之后优先读本地、不再每次回源 */
  saveLocalCopy(
    id: string,
    text: string,
    format: LivePlaylistFormat,
    now?: number,
  ): LiveSourceRecord | undefined;
  /** `#940` 删除在线源的本地副本（保留源，回到在线拉取） */
  dropLocalCopy(id: string, now?: number): LiveSourceRecord | undefined;
  /** 读取快照原文；没有快照返回 undefined */
  readPlaylist(record: Pick<LiveSourceRecord, 'id' | 'file'>): string | undefined;
  /** `#920` 编辑名称/地址/分组/UA/EPG */
  update(id: string, patch: LiveSourcePatch, now?: number): LiveSourceRecord | undefined;
  /** `#920` 复制一份直播源（内容/快照一并复制，id 独立） */
  copy(id: string, now?: number): LiveSourceRecord | undefined;
  remove(id: string): boolean;
}

/** 稳定 id：同一份直播清单重复导入必须落到同一条（否则每次多一条） */
export function liveIdOf(url: string): string {
  return `live-${createHash('sha1').update(String(url ?? '').trim()).digest('hex').slice(0, 16)}`;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function normalizeRecord(raw: unknown): LiveSourceRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const url = str(o['url']);
  const file = str(o['file']);
  // `#920` 本地文件源没有 http(s) 地址；远程源也可能有清单快照（file），不能据此判本地
  const local = str(o['kind']) === 'local' || (!/^https?:\/\//i.test(url) && !!file);
  if (local ? !file : !/^https?:\/\//i.test(url)) return undefined;
  const typeRaw = o['type'];
  const type = typeof typeRaw === 'number' || typeof typeRaw === 'string' ? typeRaw : 0;
  const rec: LiveSourceRecord = {
    id: str(o['id']) || liveIdOf(url || file),
    name: str(o['name']) || '直播源',
    url: local ? (url || `local:${file}`) : url,
    type,
    addedAt: typeof o['addedAt'] === 'number' && Number.isFinite(o['addedAt']) ? o['addedAt'] : 0,
    updatedAt: typeof o['updatedAt'] === 'number' && Number.isFinite(o['updatedAt']) ? o['updatedAt'] : 0,
  };
  if (local) rec.kind = 'local';
  else if (str(o['kind']) === 'remote') rec.kind = 'remote';
  // `#940` 本地副本只对在线源有意义；旧数据没有该键时按在线拉取处理
  if (!local && o['localCopy'] === true) rec.localCopy = true;
  if (file) rec.file = file;
  const format = str(o['format']);
  if (format === 'm3u' || format === 'txt' || format === 'json') rec.format = format;
  const sourceName = str(o['sourceName']);
  if (sourceName) rec.sourceName = sourceName;
  if (typeof o['fetchedAt'] === 'number' && Number.isFinite(o['fetchedAt'])) rec.fetchedAt = o['fetchedAt'];
  // `#914` 旧数据里 group 可能是归一化默认名「未命名配置」——它对用户没有信息量，
  // 读回时直接当空处理；重新导入时会写入来源标签（URL 主机名 / 文件名）。
  const group = str(o['group']);
  if (group && group !== '未命名配置') rec.group = group;
  const ua = str(o['ua']);
  if (ua) rec.ua = ua;
  // 旧数据/手工编辑可能写 `epgUrl` / `epgurl`，读回时统一落到 `epg`
  const epg = str(o['epg']) || str(o['epgUrl']) || str(o['epgurl']);
  if (epg) rec.epg = epg;
  const logo = str(o['logo']);
  if (logo) rec.logo = logo;
  return rec;
}

export function createLiveStore(dir: string): LiveStore {
  const file = path.join(dir, 'live-sources.json');
  /** `#920` 清单快照目录：本地文件源与在线源的频道列表都落在这里 */
  const playlistsDir = path.join(dir, 'live-playlists');

  const list = (): LiveSourceRecord[] => {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
      if (!Array.isArray(raw)) return [];
      return raw.map(normalizeRecord).filter((x): x is LiveSourceRecord => !!x);
    } catch {
      // 文件不存在/损坏：空列表（损坏时保留原文件供人工修复，下次保存覆盖）
      return [];
    }
  };

  const persist = (items: LiveSourceRecord[]): void => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
  };

  const extOf = (format: LivePlaylistFormat): string =>
    format === 'm3u' ? 'm3u' : format === 'json' ? 'json' : 'txt';

  const playlistPath = (fileName: string): string =>
    path.join(playlistsDir, path.basename(fileName));

  const writePlaylist = (id: string, text: string, format: LivePlaylistFormat): string => {
    fs.mkdirSync(playlistsDir, { recursive: true });
    const fileName = `${id}.${extOf(format)}`;
    const target = playlistPath(fileName);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, target);
    // 换格式/重复导入时清掉同 id 的旧扩展名，避免目录里留孤儿文件
    for (const ext of ['m3u', 'txt', 'json']) {
      if (ext === extOf(format)) continue;
      try { fs.rmSync(playlistPath(`${id}.${ext}`), { force: true }); } catch { /* 忽略 */ }
    }
    return fileName;
  };

  const removePlaylist = (fileName?: string): void => {
    if (!fileName) return;
    try { fs.rmSync(playlistPath(fileName), { force: true }); } catch { /* 忽略 */ }
  };

  /** `#940` 连快照带同 id 的其它扩展名一起清掉（drop 后 readPlaylist 才能确实读不到） */
  const removePlaylistsOf = (id: string, fileName?: string): void => {
    removePlaylist(fileName);
    for (const ext of ['m3u', 'txt', 'json']) removePlaylist(`${id}.${ext}`);
  };

  const readPlaylist = (record: Pick<LiveSourceRecord, 'id' | 'file'>): string | undefined => {
    const candidates = record.file
      ? [record.file]
      : ['m3u', 'txt', 'json'].map((ext) => `${record.id}.${ext}`);
    for (const name of candidates) {
      try {
        return fs.readFileSync(playlistPath(name), 'utf8');
      } catch {
        // 继续尝试下一个扩展名
      }
    }
    return undefined;
  };

  const upsert = (
    next: LiveSourceRecord,
    current: LiveSourceRecord[],
  ): LiveSourceSaveResult => {
    const idx = current.findIndex((s) => s.id === next.id);
    const added = idx < 0;
    if (added) current.push(next);
    else current[idx] = next;
    persist(current);
    return { record: next, added };
  };

  return {
    file,
    list,
    applyImported(items, now = Date.now(), opts) {
      const current = list();
      const byUrl = new Map(current.map((s) => [s.url, s]));
      let added = 0;
      let updated = 0;
      let skipped = 0;
      for (const it of items) {
        const url = str(it.url);
        if (!/^https?:\/\//i.test(url)) continue;
        const old = byUrl.get(url);
        if (old && opts?.skipExisting) { skipped += 1; continue; }
        const base: LiveSourceRecord = old ?? {
          id: liveIdOf(url),
          name: str(it.name) || '直播源',
          url,
          type: it.type ?? 0,
          addedAt: now,
          updatedAt: now,
        };
        const rec: LiveSourceRecord = {
          ...base,
          name: str(it.name) || base.name,
          type: it.type ?? base.type,
          updatedAt: now,
        };
        // 导入值优先；源配置里没写就保留旧值（避免二次导入把 ua/epg/logo 清掉）
        const group = str(it.group);
        if (group && group !== '未命名配置') rec.group = group;
        const ua = str(it.ua);
        if (ua) rec.ua = ua;
        const epg = str(it.epg);
        if (epg) rec.epg = epg;
        const logo = str(it.logo);
        if (logo) rec.logo = logo;
        if (old) {
          byUrl.set(url, rec);
          updated += 1;
        } else {
          byUrl.set(url, rec);
          added += 1;
        }
      }
      const next = [...byUrl.values()];
      persist(next);
      return { added, updated, skipped, total: items.length };
    },
    saveLocal(input, now = Date.now()) {
      const name = str(input.name) || str(input.sourceName) || '本地直播源';
      // 同一文件名重复导入 → 同一条（名称是本地源唯一身份）；内容/格式照常刷新
      const id = liveIdOf(`local:${name}`);
      const format: LivePlaylistFormat = input.format ?? 'txt';
      const text = String(input.text ?? '');
      if (!text.trim()) throw new Error('本地直播清单内容为空');
      const fileName = writePlaylist(id, text, format);
      const current = list();
      const old = current.find((s) => s.id === id);
      const rec: LiveSourceRecord = {
        ...(old ?? { id, type: 0, addedAt: now }),
        name,
        url: `local:${fileName}`,
        type: input.type ?? old?.type ?? 0,
        kind: 'local',
        file: fileName,
        format,
        fetchedAt: now,
        updatedAt: now,
      };
      if (input.sourceName) rec.sourceName = input.sourceName;
      if (input.group) rec.group = input.group;
      if (input.ua) rec.ua = input.ua;
      if (input.epg) rec.epg = input.epg;
      if (input.logo) rec.logo = input.logo;
      return upsert(rec, current);
    },
    saveRemote(input, now = Date.now()) {
      const url = str(input.url);
      if (!/^https?:\/\//i.test(url)) throw new Error('在线直播源地址必须是 http(s)');
      const id = liveIdOf(url);
      const format: LivePlaylistFormat = input.format ?? 'txt';
      const fileName = writePlaylist(id, String(input.text ?? ''), format);
      const current = list();
      const old = current.find((s) => s.id === id);
      // `#940` 显式勾选存本地 → 钉住；未勾选时保留已有状态（取消由「删除本地」负责）
      const pinned = input.localCopy === true || (old?.localCopy === true && input.localCopy !== false);
      const rec: LiveSourceRecord = {
        ...(old ?? { type: 0, addedAt: now }),
        id,
        name: str(input.name) || old?.name || url,
        url,
        type: input.type ?? old?.type ?? 0,
        kind: 'remote',
        file: fileName,
        format,
        fetchedAt: now,
        updatedAt: now,
      };
      if (pinned) rec.localCopy = true;
      else delete rec.localCopy;
      if (input.sourceName) rec.sourceName = input.sourceName;
      if (input.group) rec.group = input.group;
      if (input.ua) rec.ua = input.ua;
      if (input.epg) rec.epg = input.epg;
      if (input.logo) rec.logo = input.logo;
      return upsert(rec, current);
    },
    cachePlaylist(id, text, format, now = Date.now()) {
      const current = list();
      const idx = current.findIndex((s) => s.id === id);
      if (idx < 0) return undefined;
      const old = current[idx]!;
      const fileName = writePlaylist(id, text, format);
      const rec: LiveSourceRecord = {
        ...old,
        kind: old.kind === 'local' ? 'local' : 'remote',
        file: fileName,
        format,
        fetchedAt: now,
      };
      current[idx] = rec;
      persist(current);
      return rec;
    },
    saveLocalCopy(id, text, format, now = Date.now()) {
      const current = list();
      const idx = current.findIndex((s) => s.id === id);
      if (idx < 0) return undefined;
      const old = current[idx]!;
      // 本地文件源本身就是本地清单，不需要「副本」概念
      if (old.kind === 'local') return old;
      const fileName = writePlaylist(id, text, format);
      const rec: LiveSourceRecord = {
        ...old,
        kind: 'remote',
        localCopy: true,
        file: fileName,
        format,
        fetchedAt: now,
        updatedAt: now,
      };
      current[idx] = rec;
      persist(current);
      return rec;
    },
    dropLocalCopy(id, now = Date.now()) {
      const current = list();
      const idx = current.findIndex((s) => s.id === id);
      if (idx < 0) return undefined;
      const old = current[idx]!;
      if (old.kind === 'local') return old;
      removePlaylistsOf(id, old.file);
      const rec: LiveSourceRecord = { ...old, updatedAt: now };
      delete rec.localCopy;
      delete rec.file;
      delete rec.fetchedAt;
      current[idx] = rec;
      persist(current);
      return rec;
    },
    readPlaylist,
    update(id, patch, now = Date.now()) {
      const current = list();
      const idx = current.findIndex((s) => s.id === id);
      if (idx < 0) return undefined;
      const old = current[idx]!;
      const rec: LiveSourceRecord = { ...old, updatedAt: now };
      if (patch.name !== undefined) rec.name = str(patch.name) || old.name;
      if (patch.url !== undefined) {
        const url = str(patch.url);
        if (url && url !== old.url) {
          rec.url = url;
          // 地址变了，旧快照/本地副本不再代表这个源；等下次刷新重新拉取
          removePlaylistsOf(id, rec.file);
          delete rec.localCopy;
          delete rec.file;
          delete rec.fetchedAt;
        }
      }
      for (const key of ['group', 'ua', 'epg', 'logo'] as const) {
        if (!(key in patch)) continue;
        const v = str(patch[key]);
        if (v) rec[key] = v;
        else delete rec[key];
      }
      current[idx] = rec;
      persist(current);
      return rec;
    },
    copy(id, now = Date.now()) {
      const current = list();
      const src = current.find((s) => s.id === id);
      if (!src) return undefined;
      let newId = `live-copy-${now.toString(36)}`;
      for (let n = 1; current.some((s) => s.id === newId); n += 1) {
        newId = `live-copy-${now.toString(36)}-${n}`;
      }
      let file: string | undefined;
      if (src.file) {
        const text = readPlaylist(src);
        if (text !== undefined) file = writePlaylist(newId, text, src.format ?? 'txt');
      }
      const rec: LiveSourceRecord = {
        ...src,
        id: newId,
        name: `${src.name}（副本）`,
        addedAt: now,
        updatedAt: now,
      };
      if (file) rec.file = file;
      else {
        delete rec.file;
        delete rec.localCopy;
      }
      current.push(rec);
      persist(current);
      return rec;
    },
    remove(id) {
      const current = list();
      const target = current.find((s) => s.id === id);
      const next = current.filter((s) => s.id !== id);
      if (next.length === current.length) return false;
      removePlaylist(target?.file);
      persist(next);
      return true;
    },
  };
}
