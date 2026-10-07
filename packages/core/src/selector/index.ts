/**
 * 选择器层公共出口
 */
export * from './types';
export * from './rule-analyzer';
export * from './analyze';
export { cssGetString, cssGetStringList, cssGetElements } from './css';
export { unescapeHtml4, formatText, formatIntro, formatHtml, normalizeIntro, isRichIntro } from './html-format';
export { HTML4_ENTITIES, HTML4_ENTITY_MAP } from './html-entities.generated';
export { xpathGetString, xpathGetStringList, xpathGetElements } from './xpath';
// `jsonGetObject` = 上游 `getObject`（`ctx.read` 原文，对象也算命中），与 `jsonGetList` 是两条路径，见 `#309`
export { jsonGetString, jsonGetList, jsonGetObject } from './jsonpath';
export { regexGetString, regexGetElements, compileKotlinRegex } from './regex';
export { createJsEvaluator, createHybridJsEvaluator, syncRenderEnabled, makeStrResponse, isStrResponse, readStrResponse, makeInfoMapBinding, normalizeRhinoSyntax, cloneableFieldsOf, curlSyncFetch, makeCacheOps } from './js';
export { asImageStreamResult } from './image-bytes';
// #160：缺省同步 HTTP（worker 版，不依赖子进程）+ curl 兜底与开关，单独导出以便诊断/测试
export { defaultSyncFetch, workerSyncFetch, canUseWorkerSyncFetch, disposeSyncFetchWorker } from '../net/sync-fetch-worker';
export type { CacheOps } from './js';
export type { SyncHttpRequest, SyncHttpResponse } from './js';
export type { StrResponseParts } from './js';
