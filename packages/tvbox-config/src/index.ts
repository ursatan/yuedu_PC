/**
 * `@yuedu/tvbox-config` 公共出口 —— TVBox **配置层**（不是引擎）。
 *
 * ## 为什么单独成包（`ARCH-04` 严格化，R22）
 * `packages/facade` 的导入器要用 TVBox 的配置判据做格式分诊（`isTvBoxConfig` /
 * `normalizeConfig` / `triageSite` / `toCmsSource` …），此前直接从 `@yuedu/engine-tvbox`
 * 取 ⇒ facade 依赖「引擎」，只能登记成 `arch-04` 的基线例外。R22 把**配置层**
 * （外壳解开 / 模型归一 / 分诊 / Guard 映射 / CMS 投影 / 相对路径 / 仓库形态）抽到这里：
 *   · facade → `@yuedu/tvbox-config`（无网络、无状态、无引擎实例）；
 *   · engine-tvbox 原样 re-export 这些名字，对外 API 零变化。
 *
 * 依赖方向：本包**只依赖 `@yuedu/core`**；`engine-tvbox`、`facade`、`apps/server`
 * 都可以依赖本包，反向（本包 → engine/facade）不允许。
 *
 * 取数相关（home/category/search/detail/play）、`config/repo.ts`（本地包 IO）、
 * `config/repo-tree.ts`、`config/repo-merge.ts` 与 `catvod/**` **仍在 engine-tvbox**。
 */

export {
  unwrapConfigShell,
  unwrapPkShell,
  type ShellKind,
  type ShellUnwrap,
  type PkUnwrap,
} from './config/shell';

export {
  isTvBoxConfig,
  isTvBoxSite,
  normalizeConfig,
  normalizeSite,
  type TvBoxSite,
  type TvBoxLive,
  type TvBoxParse,
  type TvBoxHeaderRule,
  type TvBoxConfig,
} from './config/model';

export {
  triageSite,
  countTriage,
  type Triage,
  type TriageCount,
  type TriageStatus,
  type TvBoxRuntime,
} from './config/triage';

export {
  TVBOX_STANDARD_JAR,
  TVBOX_STANDARD_JAR_SHA256,
  isArmGuardApi,
  guardEquivalentOf,
  armUnsupportedReason,
  toStandardGuardSite,
} from './config/guard';

export { toCmsSource, type CmsSourceLike } from './config/cms';

export { absolutizeSite, looksLikeRelativePath } from './config/paths';

export { detectRepoScope, type RepoScope } from './config/repo-scope';
