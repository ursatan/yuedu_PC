/**
 * `#891` B3：TVBox 本地包（zip）安装与管理
 *
 * 一个「本地包」就是一个 zip，里面通常长这样：
 * ```
 * TVBox/
 *   config.json
 *   lib/无忧.json
 *   js/xxx.js
 *   jar/spider.jar
 *   py/x.py
 * ```
 * 装包做三件事：解到 `data/tvbox-packages/<内容hash>/`、找出里面的**站点配置**、
 * 记录 `clan://` 的候选根（见下）。
 *
 * ## 为什么要「候选根」而不是一个固定根
 * 配置里的 `clan://localhost/TVBox/lib/a.json` 在安卓上指「内部存储根目录/TVBox/lib/a.json」；
 * 但我们解包后是 `<packages>/<hash>/TVBox/lib/a.json`。
 * 有的包把 `TVBox` 这层写进配置，有的不写 —— 两种都得认。
 * ⇒ 存一组候选根 `[解包目录, 每个顶层子目录]`，按包解析时逐个试。
 *
 * ## 只登记，不改写 api
 * 包里的 `.js` / `.jar` / `.py` **现在不复制**到资产目录，站点 api 也保持原样。
 * 原因是 C/D/E 运行时还没接；等运行时落地后再做「包内资产 → local*://」的映射，
 * 现在提前做只会得到一堆无法验证的引用。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { detectRepoScope, normalizeConfig, triageSite, unwrapConfigShell } from '@yuedu/engine-tvbox';
import { readZip } from './zip-read';

export interface PackageConfigInfo {
  /** 包内相对路径，用于 `configText()` 取回原文 */
  path: string;
  name: string;
  sites: number;
  ready: number;
  bytes: number;
}

export interface TvboxPackage {
  id: string;
  name: string;
  dir: string;
  /** `clan://` 解析的候选根（第一个是解包目录本身） */
  bases: string[];
  configs: PackageConfigInfo[];
  skipped: string[];
  createdAt: number;
}

export interface InstallResult {
  ok: boolean;
  error?: string;
  pkg?: TvboxPackage;
  /** 选出来的「主配置」原文：直接喂给现有导入预览 */
  main?: { path: string; text: string };
}

export interface TvboxPackageStore {
  root: string;
  install(name: string, zip: Buffer): InstallResult;
  list(): TvboxPackage[];
  get(id: string): TvboxPackage | undefined;
  configText(id: string, rel: string): string | undefined;
  /** `clan://localhost/<rel>` → 包内绝对路径（越界/不存在 ⇒ undefined） */
  resolveClan(id: string, rel: string): string | undefined;
}

const MAX_CONFIG_BYTES = 4 * 1024 * 1024;

function writeAtomic(file: string, data: string | Buffer): void {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function readIndex(root: string): TvboxPackage[] {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8')) as unknown;
    return Array.isArray(j) ? (j.filter((x) => x && typeof x === 'object') as TvboxPackage[]) : [];
  } catch {
    return [];
  }
}

/** 哪些文件值得当配置候选：排除脚本/资源目录，只看 json/txt */
function isConfigCandidate(name: string): boolean {
  const lower = name.toLowerCase();
  if (!/\.(json|txt)$/.test(lower)) return false;
  // 这些目录里的是规则库/缓存/接口样本，不是站点配置
  if (/(^|\/)(js|lib|cache|py|jar|spider|lives)\//i.test(lower)) return false;
  if (/(^|\/)(readme|说明|接口配置)/i.test(lower)) return false;
  return true;
}

export function createTvboxPackageStore(dataDir: string): TvboxPackageStore {
  const root = path.join(dataDir, 'tvbox-packages');
  const indexFile = path.join(root, 'index.json');
  fs.mkdirSync(root, { recursive: true });

  const saveIndex = (items: TvboxPackage[]): void => {
    writeAtomic(indexFile, JSON.stringify(items, null, 1));
  };

  return {
    root,

    install(name: string, zip: Buffer) {
      const z = readZip(zip);
      if (!z.ok) return { ok: false, error: z.reason ?? 'zip 读取失败' };

      const id = createHash('sha256').update(zip).digest('hex').slice(0, 16);
      const dir = path.join(root, id);
      fs.mkdirSync(dir, { recursive: true });

      for (const e of z.entries) {
        const target = path.join(dir, e.name);
        // 二次校验：readZip 已净化路径，这里再挡一次「目标跳出包目录」
        if (!path.resolve(target).startsWith(path.resolve(dir) + path.sep)) {
          return { ok: false, error: `条目路径越界，已中止：${e.name}` };
        }
        try {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          writeAtomic(target, e.data);
        } catch (err) {
          return { ok: false, error: `写入 ${e.name} 失败：${err instanceof Error ? err.message : String(err)}` };
        }
      }

      // 候选根：解包目录 + 每个顶层子目录（`clan://` 两种写法都认）
      const bases: string[] = [dir];
      try {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.isDirectory()) bases.push(path.join(dir, e.name));
        }
      } catch {
        /* 空包也可能，bases 至少有 dir */
      }

      const configs: PackageConfigInfo[] = [];
      const texts = new Map<string, string>();
      for (const e of z.entries) {
        if (!isConfigCandidate(e.name) || e.data.length > MAX_CONFIG_BYTES) continue;
        let text: string;
        try {
          text = e.data.toString('utf8');
        } catch {
          continue;
        }
        const shell = unwrapConfigShell(text);
        if (!shell.ok || shell.json === undefined || detectRepoScope(shell.json) !== 'single') continue;
        const cfg = normalizeConfig(shell.json);
        if (!cfg.sites.length) continue;
        const cnt = cfg.sites.map((s) => triageSite(s)).filter((t) => t.status === 'ready').length;
        configs.push({
          path: e.name,
          // 多数配置没有 name 字段；显示时用文件名比「未命名配置」有用得多
          name: cfg.name && cfg.name !== '未命名配置' ? cfg.name : path.basename(e.name),
          sites: cfg.sites.length,
          ready: cnt,
          bytes: e.data.length,
        });
        texts.set(e.name, text);
      }

      // 主配置优先级：config.json / api.json > 路径浅的 > 站点多的
      const score = (c: PackageConfigInfo): number => {
        const base = path.basename(c.path).toLowerCase();
        const nameBonus = base === 'config.json' ? 1000 : base === 'api.json' ? 900 : 0;
        const depth = c.path.split('/').length;
        return nameBonus + c.sites - depth * 100;
      };
      configs.sort((a, b) => score(b) - score(a));

      const pkg: TvboxPackage = {
        id,
        name: String(name ?? '').trim() || '本地包',
        dir,
        bases,
        configs,
        skipped: z.skipped,
        createdAt: Date.now(),
      };

      const index = readIndex(root).filter((p) => p.id !== id);
      index.push(pkg);
      saveIndex(index);

      const chosen = configs[0];
      return {
        ok: true,
        pkg,
        main: chosen ? { path: chosen.path, text: texts.get(chosen.path) ?? '' } : undefined,
      };
    },

    list() {
      return readIndex(root);
    },

    get(id: string) {
      return readIndex(root).find((p) => p.id === id);
    },

    configText(id: string, rel: string) {
      const pkg = this.get(id);
      if (!pkg) return undefined;
      const target = path.join(pkg.dir, rel);
      if (!path.resolve(target).startsWith(path.resolve(pkg.dir) + path.sep)) return undefined;
      try {
        return fs.readFileSync(target, 'utf8');
      } catch {
        return undefined;
      }
    },

    resolveClan(id: string, rel: string) {
      const pkg = this.get(id);
      if (!pkg) return undefined;
      const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!clean || clean.split('/').some((s) => s === '..')) return undefined;
      for (const base of pkg.bases) {
        const p = path.join(base, clean);
        if (path.resolve(p).startsWith(path.resolve(pkg.dir) + path.sep) && fs.existsSync(p)) return p;
      }
      return undefined;
    },
  };
}
