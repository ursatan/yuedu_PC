/**
 * `#941` / `D16` wexguard ARM 加固源 → 标准 jar 等价类映射。
 *
 * 王二小配置的 `spider` 是 wexguard 加固包：Java 层只有 `csp_*Guard` 空壳，
 * 真实逻辑在 `wexshinidie.guard` 里由 ARM32/ARM64 `.so` 解密 —— Windows PC 无法加载。
 * 标准 jar（`tan2.php`）里有 17/95 个同名/等价实现，导入时直接改写成标准类并指向标准 jar；
 * 其余 78 条（标准 jar 没有对应类）必须明确报「ARM 加固实现，PC 不支持」，不能静默丢弃。
 *
 * 映射只对 `csp_*Guard` 类名生效：映射后的类名（如 `csp_Douban`）不再命中，
 * 因此重复预览/重复导入是幂等的。
 */

import type { TvBoxSite } from './model';

/** 标准 jar 地址（索引里的 `url:http://118.89.172.248:8025/jar/tan2.php`） */
export const TVBOX_STANDARD_JAR = 'http://118.89.172.248:8025/jar/tan2.php';

/** 标准 jar 的 SHA256（用于文档/诊断核对；jar-store 只支持 `;md5;` 校验） */
export const TVBOX_STANDARD_JAR_SHA256 =
  '0db21991380c90655773eea500309b5c13002d804a0d5b11152aa181a12243d3';

/** 是否是 wexguard 空壳类名（`csp_XxxGuard`） */
export function isArmGuardApi(api: string): boolean {
  return /^csp_[A-Za-z0-9_]+Guard$/i.test(String(api ?? '').trim());
}

interface GuardEquiv {
  /** 标准 jar 里的等价类（含 `csp_` 前缀，与站点 `api` 字段同形） */
  target: string;
  /**
   * 可选附加判据：同一个 Guard 类可能被多条站点复用，但只有其中一条对应标准实现
   * （`WexAppV7Guard` 的 6 个站点只有「大师兄」/`AppV7Dsx` 那条）。
   */
  when?: (site: Pick<TvBoxSite, 'name' | 'ext'>) => boolean;
}

/** `csp_*Guard` → 标准 jar 等价类（17/95 站点命中，10 个类） */
const GUARD_EQUIVALENTS: Record<string, GuardEquiv> = {
  csp_NewDouBanGuard: { target: 'csp_Douban' },
  csp_BiliGuard: { target: 'csp_Bili' },
  csp_AiNewWoggGuard: { target: 'csp_WoggSite' },
  csp_AiNewHuaJuanGuard: { target: 'csp_HjZhenCai' },
  csp_AiNewJuTouGuard: { target: 'csp_Star2' },
  csp_WexAiGuaZiGuard: { target: 'csp_Gz360' },
  csp_WexAiJianPianGuard: { target: 'csp_Jianpian' },
  csp_WexAiReBoGuard: { target: 'csp_AppRJ' },
  csp_MusicAiTangDouGuard: { target: 'csp_AppTd' },
  csp_WexAppV7Guard: {
    target: 'csp_DaShiXiong',
    // 仅大师兄那条：ext 是 `{"config":"AppV7Dsx","proxyImg":false}`；名字兜底兼容改版
    when: (site) => /AppV7Dsx/i.test(String(site.ext ?? '')) || /大师兄/.test(String(site.name ?? '')),
  },
};

/**
 * 解析一条 Guard 站点的等价实现。
 *  · 命中映射：返回标准类名；
 *  · 未命中（或 `when` 不满足）：返回 `undefined`，调用方必须按「ARM 加固、不支持」跳过。
 */
export function guardEquivalentOf(
  api: string,
  site: Pick<TvBoxSite, 'name' | 'ext'> = { name: '' },
): string | undefined {
  const key = String(api ?? '').trim();
  if (!isArmGuardApi(key)) return undefined;
  const hit = GUARD_EQUIVALENTS[key];
  if (!hit) return undefined;
  if (hit.when && !hit.when(site)) return undefined;
  return hit.target;
}

/** 未命中映射时的统一文案（界面/预览/日志共用，避免出现「缺 jar」误导） */
export function armUnsupportedReason(api: string): string {
  const guard = String(api ?? '').trim() || '未知 Guard 类';
  return `${guard}：ARM 加固实现（wexguard），PC 不支持；标准 jar 无等价类，已跳过`;
}

/** 把命中映射的站点改写成标准类 + 标准 jar（只改这两个字段，其余原样保留） */
export function toStandardGuardSite(site: TvBoxSite, target: string): TvBoxSite {
  return { ...site, api: target, jar: TVBOX_STANDARD_JAR };
}
