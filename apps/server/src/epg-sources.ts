/**
 * `#921` 自定义 EPG 节目单源（`DATA_DIR/epg-sources.json`）。
 *
 * ## 为什么不内置任何 EPG
 * 旧实现（`#914`）在「没有显式 EPG 地址 / 抓到坏地址」时会静默查询一个内置第三方
 * 节目单服务。那是一条**内置第三方服务**的隐式依赖，和本仓「不内置、不预置服务」的立场
 * 冲突；节目单抓不到时用户也看不出到底是谁在供货。本轮把它彻底删掉：
 * 只用用户自己添加并启用的地址，抓不到就如实提示。
 *
 * ## 同一时刻只启用一个
 * 多个节目单合并会带来「同频道两份节目以谁为准」的歧义（不同站点的 tvg-id 与
 * 频道名还可能互相冲突），所以这里只支持**单选启用**：列表可以留多条备用，
 * 但只有 `activeId` 指向的那条参与 `/api/live/epg/:id` 查询。
 *
 * ## 支持的格式
 * 标准 XMLTV `.xml` 与 gzip 压缩的 `.gz` 都由 `live-epg.ts` 的抓取层处理
 * （按 gzip 魔数自动解压，不依赖扩展名或 Content-Encoding）。
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface EpgSourceRecord {
  id: string;
  name: string;
  /** XMLTV 地址（http(s)，`.xml` 或 `.gz`） */
  url: string;
  addedAt: number;
  updatedAt: number;
}

export interface EpgSourcesView {
  items: EpgSourceRecord[];
  /** 空串 = 没有启用任何源 */
  activeId: string;
  active: EpgSourceRecord | null;
}

export interface EpgSourceInput {
  name?: string;
  url: string;
}

export interface EpgSourcePatch {
  name?: string;
  url?: string;
}

export interface EpgSourcesStore {
  file: string;
  view(): EpgSourcesView;
  active(): EpgSourceRecord | undefined;
  add(input: EpgSourceInput, now?: number): EpgSourceRecord;
  update(id: string, patch: EpgSourcePatch, now?: number): EpgSourceRecord;
  copy(id: string, now?: number): EpgSourceRecord;
  remove(id: string): boolean;
  activate(id: string): EpgSourceRecord;
}

interface EpgSourcesFile {
  version: 1;
  activeId: string;
  items: EpgSourceRecord[];
}

export interface EpgUrlCheck {
  ok: boolean;
  value: string;
  error?: string;
}

/** 与解析接口不同：EPG 可能就是用户内网的自建服务，不拒绝本机/内网地址 */
export function normalizeEpgSourceUrl(raw: string): EpgUrlCheck {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, value: '', error: '请填写 EPG 地址' };
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return { ok: false, value, error: '地址格式不对（需要 http(s):// 开头）' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, value, error: '只支持 http(s) 地址' };
  }
  return { ok: true, value };
}

/** 没填名称时用「主机名/文件名」做默认名，避免列表里全是一长串 URL */
export function defaultEpgSourceName(url: string): string {
  try {
    const u = new URL(url);
    const file = u.pathname.split('/').filter(Boolean).pop() ?? '';
    return file ? `${u.hostname}/${file}` : u.hostname;
  } catch {
    return String(url ?? '').slice(0, 80);
  }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function normalizeRecord(raw: unknown): EpgSourceRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const id = str(o['id']);
  const url = str(o['url']);
  const check = normalizeEpgSourceUrl(url);
  if (!id || !check.ok) return undefined;
  return {
    id,
    name: str(o['name']) || defaultEpgSourceName(check.value),
    url: check.value,
    addedAt: typeof o['addedAt'] === 'number' && Number.isFinite(o['addedAt']) ? o['addedAt'] : 0,
    updatedAt: typeof o['updatedAt'] === 'number' && Number.isFinite(o['updatedAt']) ? o['updatedAt'] : 0,
  };
}

function readFile(file: string): EpgSourcesFile {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown;
    const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const items: EpgSourceRecord[] = [];
    const seen = new Set<string>();
    const rawItems = Array.isArray(o['items']) ? o['items'] : [];
    for (const item of rawItems) {
      const rec = normalizeRecord(item);
      // 损坏/重复 id 的条目直接丢弃：列表是纯展示数据，不能因为一条坏记录整份读不出
      if (!rec || seen.has(rec.id)) continue;
      seen.add(rec.id);
      items.push(rec);
    }
    const activeId = str(o['activeId']);
    return { version: 1, activeId: items.some((x) => x.id === activeId) ? activeId : '', items };
  } catch {
    return { version: 1, activeId: '', items: [] };
  }
}

function writeFile(file: string, data: EpgSourcesFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

export function createEpgSourcesStore(dir: string): EpgSourcesStore {
  const file = path.join(dir, 'epg-sources.json');

  const view = (): EpgSourcesView => {
    const data = readFile(file);
    const active = data.items.find((x) => x.id === data.activeId) ?? null;
    return {
      items: data.items,
      activeId: active?.id ?? '',
      active,
    };
  };

  const active = (): EpgSourceRecord | undefined => view().active ?? undefined;

  const find = (data: EpgSourcesFile, id: string): EpgSourceRecord | undefined =>
    data.items.find((x) => x.id === id);

  return {
    file,
    view,
    active,
    add(input, now = Date.now()) {
      const check = normalizeEpgSourceUrl(input.url);
      if (!check.ok) throw new Error(check.error ?? 'EPG 地址不合法');
      const data = readFile(file);
      if (data.items.some((x) => x.url === check.value)) throw new Error('该 EPG 地址已在列表中');
      const rec: EpgSourceRecord = {
        id: `epg-${randomUUID()}`,
        name: str(input.name) || defaultEpgSourceName(check.value),
        url: check.value,
        addedAt: now,
        updatedAt: now,
      };
      data.items.push(rec);
      // 第一条自动启用；后续添加保持未启用，由用户显式选择
      if (!data.activeId) data.activeId = rec.id;
      writeFile(file, data);
      return rec;
    },
    update(id, patch, now = Date.now()) {
      const data = readFile(file);
      const old = find(data, id);
      if (!old) throw new Error('EPG 源不存在');
      const nextUrl = patch.url !== undefined ? normalizeEpgSourceUrl(patch.url) : { ok: true, value: old.url };
      if (!nextUrl.ok) throw new Error(nextUrl.error ?? 'EPG 地址不合法');
      if (nextUrl.value !== old.url && data.items.some((x) => x.id !== id && x.url === nextUrl.value)) {
        throw new Error('该 EPG 地址已在列表中');
      }
      const rec: EpgSourceRecord = {
        ...old,
        url: nextUrl.value,
        name: patch.name !== undefined
          ? str(patch.name) || defaultEpgSourceName(nextUrl.value)
          : old.name,
        updatedAt: now,
      };
      data.items = data.items.map((x) => (x.id === id ? rec : x));
      writeFile(file, data);
      return rec;
    },
    copy(id, now = Date.now()) {
      const data = readFile(file);
      const old = find(data, id);
      if (!old) throw new Error('EPG 源不存在');
      const rec: EpgSourceRecord = {
        ...old,
        id: `epg-${randomUUID()}`,
        name: `${old.name} 副本`,
        addedAt: now,
        updatedAt: now,
      };
      data.items.push(rec);
      writeFile(file, data);
      return rec;
    },
    remove(id) {
      const data = readFile(file);
      const next = data.items.filter((x) => x.id !== id);
      if (next.length === data.items.length) return false;
      if (data.activeId === id) data.activeId = '';
      data.items = next;
      writeFile(file, data);
      return true;
    },
    activate(id) {
      const data = readFile(file);
      const rec = find(data, id);
      if (!rec) throw new Error('EPG 源不存在');
      data.activeId = rec.id;
      writeFile(file, data);
      return rec;
    },
  };
}
