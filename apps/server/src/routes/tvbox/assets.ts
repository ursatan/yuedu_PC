/**
 * TVBox 资产 / 本地包路由（`#891` B3 / C1 / C2；Task5 二次拆分：
 * `routes/tvbox.ts` → `routes/tvbox/{subscriptions,cookies,parse,jar-proxy,assets}.ts`）。
 *
 * 覆盖（`printRoutes()` 顺序，5 段）：`GET /api/tvbox/assets`、`GET /api/tvbox/packages`、
 * `POST /api/tvbox/package`、`POST /api/tvbox/package/config`、`POST /api/tvbox/assets`。
 *
 * `tvboxAssets` / `tvboxPackages` 仍是 `app.ts` 注入的同一实例（包根与清单只有一份）。
 */
import fs from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { unwrapConfigShell } from '@yuedu/engine-tvbox';
import type {
  TvboxAssetUploadResult,
  TvboxAssetsPayload,
  TvboxPackageConfigResult,
  TvboxPackageInstallResult,
  TvboxPackagesPayload,
} from '@yuedu/core/contract';
import { createTvboxAssetsStore } from '../../tvbox-assets';
import { createTvboxPackageStore } from '../../tvbox-package';

export interface TvboxAssetRoutesDeps {
  hub: EngineHub;
  assets: ReturnType<typeof createTvboxAssetsStore>;
  packages: ReturnType<typeof createTvboxPackageStore>;
  /**
   * `#1101`（R107）：导入本地蜘蛛后**必须落盘**。
   *
   * 用户 2026-12-25 实测：`源管理 → 导入源 → 📺 TVBox 站点源 → 导入本地蜘蛛(.py/.js)` 选三个 `.py`，
   * 当轮可用、能播；**重启服务后影院里就找不到这三个源**。根因就是这里 —— `hub.importSource` 只写内存，
   * 而本簇（TVBox 资产）当时没有 `persistSource`，于是源从来没进 `sources` 表：
   * `.py` 文件还在 `<DATA_DIR>/tvbox-assets/<sha>/`（内容寻址，重启不丢），但**引用它的源行不存在**。
   * 同簇其它入口（订阅激活 / 手动导入配置）都走 `sourceLayer.remember + persist`，唯独这里漏了。
   */
  persistSource(id: string): void;
  /** `#753` B2：源库变更后通知批量子进程丢快照（只影响派生进程，不影响落盘） */
  markSourcesChanged(reason: string): void;
}

export function registerTvboxAssetRoutes(app: FastifyInstance, deps: TvboxAssetRoutesDeps): void {
  const { hub, assets: tvboxAssets, packages: tvboxPackages, persistSource, markSourcesChanged } = deps;

app.get('/api/tvbox/assets', async (): Promise<TvboxAssetsPayload> => ({ items: tvboxAssets.list(), root: tvboxAssets.root }));

/**
 * `#891` B3：本地包（zip）导入。
 *
 * 流程刻意分两段：**先解包并返回配置原文，再让用户走既有导入预览**。
 * 为什么不在这一段直接入库：一个包里常有好几份配置（不同线路），
 * 让用户在预览页勾选比服务端猜「哪份是主配置」可靠 —— 服务端只按 config.json > 浅层 > 站点多 排序给个建议。
 */
app.get('/api/tvbox/packages', async (): Promise<TvboxPackagesPayload> => ({ items: tvboxPackages.list() }));

app.post<{ Body: { name?: string; zipBase64?: string } }>('/api/tvbox/package', async (req, reply) => {
  const b64 = String(req.body?.zipBase64 ?? '').trim();
  if (!b64) return reply.code(400).send({ error: '缺少 zipBase64' });
  if (b64.length > 60 * 1024 * 1024) return reply.code(400).send({ error: '文件超过 60MB 上限' });
  let zip: Buffer;
  try {
    zip = Buffer.from(b64, 'base64');
  } catch {
    return reply.code(400).send({ error: 'base64 解码失败' });
  }
  const r = tvboxPackages.install(String(req.body?.name ?? ''), zip);
  // `ok` 与 `pkg` 在 `InstallResult` 里是两个字段（不是可判别联合）⇒ 两个都要挡，类型才收得窄
  if (!r.ok || !r.pkg) return reply.code(400).send({ error: r.error ?? '装包失败' });

  // `#891` C2：把包内规则文件原文注入站点的 `_ruleText`。
  // drpy 的 `ext` 常写 `./js/xxx.js`（相对主配置），脱离包就没法还原；
  // B3 的包根解析在这里用上，注入后本地包导入的源和本地 .js 导入的源走同一条取数路径。
  let main = r.main;
  if (main && r.pkg) {
    const u = unwrapConfigShell(main.text);
    if (u.ok && u.json && typeof u.json === 'object' && !Array.isArray(u.json)) {
      const cfg = u.json as Record<string, unknown>;
      const sites = Array.isArray(cfg['sites']) ? cfg['sites'] : [];
      let injected = 0;
      for (const item of sites) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const site = item as Record<string, unknown>;
        const rawExt = String(site['ext'] ?? '').trim();
        const rawApi = String(site['api'] ?? '').trim();
        // 规则文件路径优先取 ext（drpy 形态），其次 api（catvod 形态）
        const candidate = /\.js(\?|$)/i.test(rawExt) ? rawExt : /\.js(\?|$)/i.test(rawApi) ? rawApi : '';
        if (!candidate) continue;
        const p = tvboxPackages.resolveClan(r.pkg.id, candidate);
        if (!p) continue;
        try {
          site['_ruleText'] = fs.readFileSync(p, 'utf8');
          injected += 1;
        } catch { /* 读不到就保持原样，引擎会给「缺规则原文」提示 */ }
      }
      if (injected) main = { ...main, text: JSON.stringify(cfg) };
    }
  }

  return {
    pkg: r.pkg,
    main,
    hint: r.main
      ? `包里有 ${r.pkg?.configs.length ?? 0} 份站点配置，已选出「${r.pkg?.configs[0]?.name ?? ''}」供预览；可在包管理里改选其它配置`
      : '包里没有找到站点配置（可能只有脚本/资源），请换一个本地包',
  } satisfies TvboxPackageInstallResult;
});

/** 从已安装的包里取另一份配置原文（用户改选线路时用） */
app.post<{ Body: { id?: string; path?: string } }>('/api/tvbox/package/config', async (req, reply) => {
  const id = String(req.body?.id ?? '');
  const rel = String(req.body?.path ?? '');
  const text = tvboxPackages.configText(id, rel);
  if (text === undefined) return reply.code(400).send({ error: '配置不存在或路径越界' });
  return { text, path: rel } satisfies TvboxPackageConfigResult;
});

app.post<{ Body: { files?: unknown } }>('/api/tvbox/assets', async (req) => {
  const r = tvboxAssets.save(req.body?.files);
  const imported: Array<{ id: string; name?: string; api: string }> = [];
  const failed = [...r.errors];
  for (const a of r.saved) {
    const api = tvboxAssets.apiOf(a);
    try {
      const raw: Record<string, unknown> = {
        key: `local-${a.id}-${a.name}`,
        name: a.name.replace(/\.[^.]+$/, ''),
        type: 3,
        api,
      };
      if (a.kind === 'js') {
        // `#891` C1：JS 规则的 `ext` 常是相对路径（./js/xxx.js），脱离原配置地址无法还原。
        // 把规则原文随源存下来，engine-tvbox 的 compile 会读到 `_ruleText` 并直接解析。
        const p = tvboxAssets.pathOf(api);
        if (p) {
          try {
            raw['_ruleText'] = fs.readFileSync(p, 'utf8');
          } catch { /* 读不到就让它走「缺规则原文」的明确提示，不静默 */ }
        }
      }
      const res = hub.importSource(raw, { preferred: 'tvbox' });
      /**
       * `#1101`（R107）：**入库 + 立即落盘**。少这一步的后果是「当轮能用、重启全没」——
       * 因为源只活在 `SourceStore` 的 Map 里，`GET /api/sources` 的持久层（`sources` 表）没有这一行。
       */
      persistSource(res.id);
      imported.push({ id: res.id, name: res.name, api });
    } catch (e) {
      failed.push({ name: a.name, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (imported.length) markSourcesChanged('导入本地蜘蛛');
  return { saved: r.saved, imported, failed, root: tvboxAssets.root } satisfies TvboxAssetUploadResult;
});
}
