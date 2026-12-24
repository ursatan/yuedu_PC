/**
 * 旧版书源（v1，扁平 ruleXxx 字段）→ 新版（v3，嵌套 ruleXxx 对象）字段映射表
 *
 * 数据来源（逐条提取，未经推断）：
 *   LegadoTeam/legado @3.26082823
 *   app/src/main/java/io/legado/app/help/storage/ImportOldData.kt
 *   fun fromOldBookSource(jsonItem: DocumentContext): BookSource   L176-264
 *
 * 旧版判定依据（BookSourceEditViewModel.importSource L113 / L121）：
 *   JSON 文本包含 "ruleSearchUrl" 或 "ruleFindUrl" 即视为旧版
 */

/** 转换器名称，对应 migrate.ts 中的实现 */
export type ConverterName =
  | 'toNewRule'
  | 'toNewUrl'
  | 'toNewUrls'
  | 'uaToHeader'
  | 'contentDollar'
  | 'legacyTypeFromString';

export interface LegacyFieldMapping {
  /** 旧版扁平字段名 */
  readonly legacy: string;
  /** 新版 JSON 路径（点分） */
  readonly path: string;
  /** 需要的转换器；缺省表示纯字段搬运 */
  readonly convert?: ConverterName;
  /** 多个转换器时按顺序执行 */
  readonly convertChain?: readonly ConverterName[];
  readonly note?: string;
}


/** 旧版判定：含任一关键词即为 v1 格式 */
export const LEGACY_MARKERS = ['ruleSearchUrl', 'ruleFindUrl'] as const;


