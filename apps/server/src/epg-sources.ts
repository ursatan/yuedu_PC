/**
 * `#921`/`#924` 自定义 EPG 节目单源（`DATA_DIR/epg-sources.json`）。
 *
 * ## 为什么不内置任何 EPG
 * 旧实现（`#914`）在「没有显式 EPG 地址 / 抓到坏地址」时会静默查询一个内置第三方
 * 节目单服务。那是一条**内置第三方服务**的隐式依赖，和本仓「不内置、不预置服务」的立场
 * 冲突；节目单抓不到时用户也看不出到底是谁在供货。本轮把它彻底删掉：
 * 只用用户自己添加并启用的地址，抓不到就如实提示。
 *
 * ## 可启用多条 + 明确优先级（`#924`）
 * `#921` 只允许单选启用，用户添加了多条却只有第一条生效，容易误判成「没配 EPG」。
 * 现在每条都能独立启用；列表顺序就是**优先级**（靠前先查）。查询时按优先级依次尝试，
 * 第一个真正匹配到频道的源胜出——**仍然不合并**两份节目单，避免同频道以谁为准的歧义。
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
  /** 是否参与查询；可同时启用多条，列表顺序 = 优先级 */
  enabled: boolean;
  addedAt: number;
  updatedAt: number;
}

export interface EpgSourcesView {
  items: EpgSourceRecord[];
  /** 已启用的 id，按优先级从高到低 */
  enabledIds: string[];
  /** 兼容旧前端：第一条启用项 id；空串 = 没有启用任何源 */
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

export type EpgPriorityDirection = 'up' | 'down';

export interface EpgSourcesStore {
  file: string;
  view(): EpgSourcesView;
  /** 已启用源，按优先级从高到低 */
  actives(): EpgSourceRecord[];
  /** 兼容旧调用：优先级最高的启用项 */
  active(): EpgSourceRecord | undefined;
  add(input: EpgSourceInput, now?: number): EpgSourceRecord;
  update(id: string, patch: EpgSourcePatch, now?: number): EpgSourceRecord;
  copy(id: string, now?: number): EpgSourceRecord;
  remove(id: string): boolean;
  /** 启用 / 停用；可同时启用多条 */
  setEnabled(id: string, enabled: boolean): EpgSourceRecord;
  /** 兼容旧调用：等价于 setEnabled(id, true) */
  activate(id: string): EpgSourceRecord;
  /** 在已启用项之间调整优先级（列表顺序） */
  move(id: string, direction: EpgPriorityDirection): EpgSourceRecord;
}

interface EpgSourcesFile {
  version: 2;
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

function normalizeRecord(raw: unknown, legacyActiveId = ''): EpgSourceRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const id = str(o['id']);
  const url = str(o['url']);
  const check = normalizeEpgSourceUrl(url);
  if (!id || !check.ok) return undefined;
  // 旧 schema（v1）只有 activeId：迁移成该条 enabled=true，其余保持未启用
  const enabled = typeof o['enabled'] === 'boolean' ? o['enabled'] : !!legacyActiveId && id === legacyActiveId;
  return {
    id,
    name: str(o['name']) || defaultEpgSourceName(check.value),
    url: check.value,
    enabled,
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
    const legacyActiveId = str(o['activeId']);
    const rawItems = Array.isArray(o['items']) ? o['items'] : [];
    for (const item of rawItems) {
      const rec = normalizeRecord(item, legacyActiveId);
      // 损坏/重复 id 的条目直接丢弃：列表是纯展示数据，不能因为一条坏记录整份读不出
      if (!rec || seen.has(rec.id)) continue;
      seen.add(rec.id);
      items.push(rec);
    }
    return { version: 2, items };
  } catch {
    return { version: 2, items: [] };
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
    const enabled = data.items.filter((x) => x.enabled);
    const active = enabled[0] ?? null;
    return {
      items: data.items,
      enabledIds: enabled.map((x) => x.id),
      activeId: active?.id ?? '',
      active,
    };
  };

  const actives = (): EpgSourceRecord[] => view().items.filter((x) => x.enabled);

  const active = (): EpgSourceRecord | undefined => actives()[0];

  const find = (data: EpgSourcesFile, id: string): EpgSourceRecord | undefined =>
    data.items.find((x) => x.id === id);

  const setEnabledRec = (id: string, enabled: boolean): EpgSourceRecord => {
    const data = readFile(file);
    const rec = find(data, id);
    if (!rec) throw new Error('EPG 源不存在');
    data.items = data.items.map((x) => (x.id === id ? { ...x, enabled } : x));
    writeFile(file, data);
    return { ...rec, enabled };
  };

  return {
    file,
    view,
    actives,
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
        // 第一条且当前没有任何启用项时自动启用；之后添加保持未启用，由用户显式选择
        enabled: !data.items.some((x) => x.enabled),
        addedAt: now,
        updatedAt: now,
      };
      data.items.push(rec);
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
        // 副本默认不启用：避免同地址重复参与查询
        enabled: false,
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
      data.items = next;
      writeFile(file, data);
      return true;
    },
    setEnabled: setEnabledRec,
    activate(id) {
      return setEnabledRec(id, true);
    },
    move(id, direction) {
      const data = readFile(file);
      const idx = data.items.findIndex((x) => x.id === id);
      if (idx < 0) throw new Error('EPG 源不存在');
      const rec = data.items[idx]!;
      if (!rec.enabled) return rec;
      let target = -1;
      if (direction === 'up') {
        for (let i = idx - 1; i >= 0; i -= 1) {
          if (data.items[i]?.enabled) { target = i; break; }
        }
      } else {
        for (let i = idx + 1; i < data.items.length; i += 1) {
          if (data.items[i]?.enabled) { target = i; break; }
        }
      }
      if (target < 0) return rec;
      const other = data.items[target]!;
      data.items[target] = rec;
      data.items[idx] = other;
      writeFile(file, data);
      return rec;
    },
  };
}
