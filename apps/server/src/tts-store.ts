/**
 * `#820` **TTS 引擎配置存储**（`data/tts-engines.json`）。
 *
 * 为什么独立文件（不塞 `kv.json` / 不塞源定义 / 不塞用户快照）：
 *  · 引擎配置里**可能有 API Key**（`header: "Authorization: Bearer …"`）——
 *    用户 2026-11-06 明确「引擎 Key 不得进备份 ZIP」；本仓备份走**用户快照**（`user-snapshot.ts`），
 *    独立数据文件天然不进快照，不会被打包外发；
 *  · 与源定义分离：导入别人的源不该把「我的 TTS Key」带过来，反之亦然（同 `#568` 的纪律）。
 *
 * 写入纪律：**先写临时文件再 rename**（进程被杀不会留下半截 JSON 把整表读空）。
 */
import fs from 'node:fs';
import path from 'node:path';

import {
  normalizeTtsConfigFile,
  normalizeTtsEngine,
  normalizeTtsSettings,
  type TtsConfigFile,
  type TtsEngineConfig,
} from '@yuedu/core';

export interface TtsStore {
  /** 当前全量（只读副本；调用方改不动内部缓存） */
  read(): TtsConfigFile;
  /** 按 id（或 name+url 推出的稳定 id）取一条 */
  findEngine(id: string): TtsEngineConfig | null;
  /** 新增/覆盖一条；校验在 core 的唯一入口做，路由不重复判 */
  upsertEngine(input: unknown): { ok: true; engine: TtsEngineConfig } | { ok: false; error: string; message: string };
  /** 删除一条（不存在 ⇒ false）；若它是默认引擎，默认一并清空 */
  removeEngine(id: unknown): boolean;
  /** 全局开关 / 默认引擎（两者都可单独更新） */
  setSettings(patch: unknown): { ok: true; config: TtsConfigFile } | { ok: false; error: string };
}

/**
 * R23 `SRV-03` **凭据文件权限**（POSIX `0600`）。
 *
 * 为什么：文件里可能有 `Authorization: Bearer <KEY>`（第三方 TTS 的 `SECRET_TOKEN`）。
 * 默认 `writeFileSync` 落盘是 `0644` ⇒ 同机其他用户可读。
 * Windows 上 `chmod` 基本是无效操作（Node 只映射只读位），所以**失败只 warn 不抛** ——
 * 收紧权限是加固，不是功能前置条件。
 */
const FILE_MODE = 0o600;

function tightenFileMode(file: string): void {
  try {
    fs.chmodSync(file, FILE_MODE);
  } catch (e) {
    console.warn(`[tts] 收紧引擎配置权限失败（不影响功能）：${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * 旧文件自愈：`R23` 之前落盘的文件是 `0644`。
 *
 * 首次读该文件时若权限**宽于** `0600`，就地收紧一次并留一行日志（只记权限与路径，
 * 绝不记内容 —— 内容里有 Key）。只比「多出来的位」：比 `0600` 更窄的（如 `0400`）不动，
 * 否则会把只读文件改成可写。
 */
function healWideMode(file: string): void {
  try {
    const mode = fs.statSync(file).mode & 0o777;
    if ((mode & ~FILE_MODE & 0o777) === 0) return;
    fs.chmodSync(file, FILE_MODE);
    console.warn(`[tts] 引擎配置权限过宽（${mode.toString(8)} → ${FILE_MODE.toString(8)}），已就地收紧：${file}`);
  } catch {
    // 文件不存在 / 无权限：读路径自己会按「什么都没配」处理，这里不额外吵
  }
}

function readJson(file: string): TtsConfigFile {
  try {
    return normalizeTtsConfigFile(JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown);
  } catch {
    // 文件不存在/损坏：都按「什么都没配」起（= 默认关；损坏文件保留给人工修复，下次保存会覆盖）
    return normalizeTtsConfigFile(null);
  }
}

export function createTtsStore(file: string): TtsStore {
  let cache: TtsConfigFile | null = null;
  const load = (): TtsConfigFile => {
    if (!cache) {
      // R23 SRV-03：首次读之前先自愈旧文件的宽权限（内容一个字节都不动）
      healWideMode(file);
      cache = readJson(file);
    }
    return cache;
  };
  const persist = (next: TtsConfigFile): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
    fs.renameSync(tmp, file);
    // R23 SRV-03：`rename` 会把临时文件的 `0644` 一起带过来 ⇒ 落盘后必须显式收紧
    tightenFileMode(file);
    cache = next;
  };

  return {
    read() {
      const cur = load();
      return {
        enabled: cur.enabled,
        dualVoice: cur.dualVoice,
        activeVoice: cur.activeVoice,
        defaultEngineId: cur.defaultEngineId,
        engines: cur.engines.map((e) => ({
          ...e,
          ...(e.secondary ? { secondary: { ...e.secondary } } : {}),
        })),
      };
    },
    findEngine(id) {
      const key = String(id ?? '').trim();
      if (!key) return null;
      const found = load().engines.find((e) => e.id === key);
      return found
        ? { ...found, ...(found.secondary ? { secondary: { ...found.secondary } } : {}) }
        : null;
    },
    upsertEngine(input) {
      const cur = load();
      // 允许「只给 name+url 更新已有条目」：先按 id 找，找不到再按稳定 id 找
      const idRaw = (input && typeof input === 'object' && !Array.isArray(input))
        ? String((input as TtsEngineConfig).id ?? '').trim()
        : '';
      const existing = idRaw ? cur.engines.find((e) => e.id === idRaw) ?? null : null;
      const r = normalizeTtsEngine(input, existing);
      if (!r.ok) return { ok: false, error: r.error, message: r.message };
      const engine: TtsEngineConfig = { ...r.engine, updatedAt: Date.now() };
      const rest = cur.engines.filter((e) => e.id !== engine.id);
      persist({ ...cur, engines: [...rest, engine] });
      return { ok: true, engine };
    },
    removeEngine(id) {
      const key = String(id ?? '').trim();
      if (!key) return false;
      const cur = load();
      const next = cur.engines.filter((e) => e.id !== key);
      if (next.length === cur.engines.length) return false;
      persist({
        ...cur,
        engines: next,
        defaultEngineId: cur.defaultEngineId === key ? '' : cur.defaultEngineId,
      });
      return true;
    },
    setSettings(patch) {
      const cur = load();
      const r = normalizeTtsSettings(patch, cur);
      if (!r.ok) return { ok: false, error: r.error };
      persist(r.config);
      return { ok: true, config: r.config };
    },
  };
}
