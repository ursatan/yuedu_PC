/**
 * @yuedu/engine-tvbox 公共出口
 *
 * 阶段 A 只出「配置层」：外壳解开 · 模型归一 · 分诊 · 仓库形态 · CMS 投影。
 * 取数相关（home/category/search/detail/play）随阶段 C/D/E 增补。
 */
export { TvBoxEngine, type CompiledTvBoxSite } from './engine';

export {
  unwrapConfigShell,
  unwrapPkShell,
  type ShellKind,
  type ShellUnwrap,
  type PkUnwrap,
} from '@yuedu/tvbox-config';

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
} from '@yuedu/tvbox-config';

export {
  triageSite,
  countTriage,
  type Triage,
  type TriageCount,
  type TriageStatus,
  type TvBoxRuntime,
} from '@yuedu/tvbox-config';

export {
  TVBOX_STANDARD_JAR,
  TVBOX_STANDARD_JAR_SHA256,
  isArmGuardApi,
  guardEquivalentOf,
  armUnsupportedReason,
  toStandardGuardSite,
} from '@yuedu/tvbox-config';

export {
  detectRepoScope,
  listRepoEntries,
  isLocalUrl,
  parseLocalUrl,
  resolveLocalPath,
  resolveLocalUrl,
  describeUrl,
  isDirectory,
  type RepoScope,
  type RepoEntry,
} from './config/repo';

export { toCmsSource, type CmsSourceLike } from '@yuedu/tvbox-config';

export {
  isLazyScript,
  runLazy,
  normalizeLazyOutput,
  type LazyResult,
  type LazyOptions,
} from './drpy/lazy';

export {
  parseDrpyRule,
  pdfh,
  pdfa,
  extractFields,
  expandTemplate,
  parseClass,
  categoryList,
  type DrpyRule,
  type DrpyParsed,
  type DrpyClass,
  type DrpyItem,
} from './drpy/rule';

export { absolutizeSite, looksLikeRelativePath } from '@yuedu/tvbox-config';
export { classNameOf, repairCntvPlayUrl, type JarRuntime, type PyRuntime, type PyPrepared, type TvBoxEngineOptions } from './engine';
export {
  loadCatvodGraph,
  type CatvodModuleLoader,
  type CatvodModuleRequest,
  type CatvodModuleText,
} from './catvod/loader';
export {
  parseCatvodList, toUnifiedItems, pickVod, decodeCatvodPic,
  type CatvodVod, type CatvodList, type CatvodClass,
} from './jar/response';
export { expandRepoTree, resolveRepoUrl, type RepoChild, type ExpandTreeOptions, type ExpandTreeResult } from './config/repo-tree';

export {
  mergeRepoConfigs,
  type RepoChildResult,
  type MergeResult,
  type MergeStats,
} from './config/repo-merge';
