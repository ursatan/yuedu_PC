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

export interface LiveSourceRecord {
  id: string;
  name: string;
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
}

export interface LiveImportResult {
  added: number;
  updated: number;
  total: number;
}

export interface LiveStore {
  file: string;
  list(): LiveSourceRecord[];
  /** 导入时合并（按 url 去重）：同 url 更新字段，保留首次 addedAt */
  applyImported(items: readonly ImportLiveRow[], now?: number): LiveImportResult;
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
  if (!/^https?:\/\//i.test(url)) return undefined;
  const typeRaw = o['type'];
  const type = typeof typeRaw === 'number' || typeof typeRaw === 'string' ? typeRaw : 0;
  const rec: LiveSourceRecord = {
    id: str(o['id']) || liveIdOf(url),
    name: str(o['name']) || '直播源',
    url,
    type,
    addedAt: typeof o['addedAt'] === 'number' && Number.isFinite(o['addedAt']) ? o['addedAt'] : 0,
    updatedAt: typeof o['updatedAt'] === 'number' && Number.isFinite(o['updatedAt']) ? o['updatedAt'] : 0,
  };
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

  return {
    file,
    list,
    applyImported(items, now = Date.now()) {
      const current = list();
      const byUrl = new Map(current.map((s) => [s.url, s]));
      let added = 0;
      let updated = 0;
      for (const it of items) {
        const url = str(it.url);
        if (!/^https?:\/\//i.test(url)) continue;
        const old = byUrl.get(url);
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
      return { added, updated, total: items.length };
    },
    remove(id) {
      const current = list();
      const next = current.filter((s) => s.id !== id);
      if (next.length === current.length) return false;
      persist(next);
      return true;
    },
  };
}
