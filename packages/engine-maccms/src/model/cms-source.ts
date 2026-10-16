/**
 * MacCMS 影视源数据模型（T1 JSON 协议）
 *
 * 参考基准：/f/zyfun/src/main/services/FastifyService/routes/v1/film/cms/adapter/t1Json.ts
 * 协议文档：docs/01-开发计划.md §6
 *
 * 一份 MacCMS（苹果CMS）源配置的最小形态（zyfun 导出的真实字段）：
 *   { "name": "测试", "api": "https://x.com/api.php/provide/vod/", "playUrl": "...", "encode": "utf8" }
 * 我们统一归一为 apiUrl（兼容 api 别名）。
 */

/** T1 JSON 分类项 */
export interface CmsClass {
  type_id: string | number;
  type_name: string;
  /** 父分类 id（部分站点返回层级分类，type_pid=0 为一级）；前端可据此建树 */
  type_pid?: number | string;
}

/** T1 JSON 视频条目（list / detail 共用） */
export interface CmsVod {
  vod_id: string | number;
  vod_name?: string;
  vod_pic?: string;
  vod_remarks?: string;
  vod_year?: string | number;
  vod_area?: string;
  vod_actor?: string;
  vod_director?: string;
  vod_content?: string;
  vod_blurb?: string;
  type_name?: string;
  vod_play_from?: string;
  vod_play_url?: string;
  /** 部分源把播放串放在 vod_url（vod_play_url 为空时兜底） */
  vod_url?: string;
  [k: string]: unknown;
}

/** T1 JSON 响应（ac=class / ac=videolist / ac=detail 共享结构） */
export interface CmsResponse {
  code?: number | string;
  msg?: string;
  page?: number | string;
  pagecount?: number | string;
  limit?: number | string;
  total?: number | string;
  class?: CmsClass[];
  list?: CmsVod[];
  [k: string]: unknown;
}

/** 编译后的 MacCMS（苹果CMS）源（一期仅做规范化 + 校验） */
export interface CmsSource {
  name?: string;
  /** 站点 API 根，如 https://x.com/api.php/provide/vod/ */
  apiUrl: string;
  /** 接口类型：json（默认）/ xml（at/xml）。缺省时按 apiUrl 自动推断 */
  format?: 'json' | 'xml';
  /** 播放地址再解析模板（§6.5），可选 */
  playUrl?: string;
  /** 关键词编码，预留 */
  encode?: string;

  /** ---- 兼容性覆盖：各站点参数名/取值不一，用户可在 Web 导入/编辑时自主修改 ---- */
  /** ac 参数名，默认 'ac' */
  acParam?: string;
  /** 关键词参数名，默认 'wd' */
  wdParam?: string;
  /** 页码参数名，默认 'pg' */
  pgParam?: string;
  /** 分类参数名，默认 't' */
  typeParam?: string;
  /** 详情 ids 参数名，默认 'ids' */
  idsParam?: string;
  /** 列表/搜索的 ac 值，默认 'videolist'（部分站用 'list'） */
  acList?: string;
  /** 详情的 ac 值，默认 'detail' */
  acDetail?: string;
  /** 分类树的 ac 值，默认 'class' */
  acClass?: string;
  /** 选集分隔方案，默认 'dollar-hash'（可改 crlf/colon） */
  playSplit?: 'dollar-hash' | 'crlf' | 'colon';
  /**
   * `#479` **分类黑名单**（对齐 zyfun：`source.categories` 按名排除站点分类）。
   * 数组或逗号分隔字符串均可；条目命中 **type_id 或 type_name** 即从发现分类（filters）与
   * 分类卡片列表里屏蔽。兼容 zyfun 的 `categories` 字段名。
   */
  blacklist?: string[] | string;
  /** 额外透传参数（如 h=24、with_play=1） */
  extraParams?: Record<string, string>;
  /** 启用状态（启用/禁用、搜索、发现）—— 见 @yuedu/core SourceState */
  state?: import('@yuedu/core').SourceState;
  // 其余字段容错
  [k: string]: unknown;
}

export interface CompileIssue {
  level: 'error' | 'warn' | 'info';
  path?: string;
  message: string;
}

export interface CompileOutcome {
  ok: boolean;
  rule?: CmsSource;
  issues: CompileIssue[];
}

/** 判定一份配置是不是 MacCMS（苹果CMS）源（与 Legado / ZYFun 区分） */
export function detectCmsSource(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  // 排除 Legado
  if (typeof r['bookSourceUrl'] === 'string') return false;
  // 排除 ZYFun（rule 为 JS 脚本字符串）
  if (typeof r['rule'] === 'string') return false;
  const api = r['apiUrl'] ?? r['api'];
  return typeof api === 'string' && api.trim().length > 0;
}

/** 预编译：归一化 api 别名 + 静态校验 */
export function compileCmsSource(raw: unknown): CompileOutcome {
  const issues: CompileIssue[] = [];
  if (!detectCmsSource(raw)) {
    return { ok: false, issues: [{ level: 'error', message: '不是 MacCMS（苹果CMS）源（缺少 apiUrl / api）' }] };
  }
  const src = raw as Record<string, unknown>;
  const apiRaw = String(src['apiUrl'] ?? src['api'] ?? '').trim();
  if (!apiRaw) {
    issues.push({ level: 'error', path: 'apiUrl', message: 'apiUrl 为空' });
  }
  // 归一 api：
  //  1) 补全协议（默认 https）—— 对齐 Legado 源 cleanApi 处理
  //  2) 去掉尾部 ? 与空白
  //  3) 去掉尾部多余斜杠（避免与 ? 拼接出 //，或路径重复）
  let apiUrl = apiRaw;
  if (!/^https?:\/\//i.test(apiUrl)) apiUrl = 'https://' + apiUrl;
  apiUrl = apiUrl.replace(/[?\s]+$/, '').replace(/\/+$/, '');
  // 接口类型：显式 format 优先；否则从 apiUrl 推断（at/xml、ac=xml、.xml → xml）
  const formatRaw = src['format'] === 'xml' || src['format'] === 'json' ? src['format'] : undefined;
  const format: 'json' | 'xml' | undefined =
    formatRaw ?? (/at\/xml|ac=xml|\.xml(?!\/)/i.test(apiUrl) ? 'xml' : undefined);

  const rule: CmsSource = {
    name: typeof src['name'] === 'string' ? (src['name'] as string) : undefined,
    apiUrl,
    format,
    playUrl: typeof src['playUrl'] === 'string' ? (src['playUrl'] as string) : undefined,
    encode: typeof src['encode'] === 'string' ? (src['encode'] as string) : undefined,
    acParam: typeof src['acParam'] === 'string' ? (src['acParam'] as string) : undefined,
    wdParam: typeof src['wdParam'] === 'string' ? (src['wdParam'] as string) : undefined,
    pgParam: typeof src['pgParam'] === 'string' ? (src['pgParam'] as string) : undefined,
    typeParam: typeof src['typeParam'] === 'string' ? (src['typeParam'] as string) : undefined,
    idsParam: typeof src['idsParam'] === 'string' ? (src['idsParam'] as string) : undefined,
    acList: typeof src['acList'] === 'string' ? (src['acList'] as string) : undefined,
    acDetail: typeof src['acDetail'] === 'string' ? (src['acDetail'] as string) : undefined,
    acClass: typeof src['acClass'] === 'string' ? (src['acClass'] as string) : undefined,
    playSplit: src['playSplit'] === 'crlf' || src['playSplit'] === 'colon' ? src['playSplit'] : undefined,
    // `#479` 分类黑名单：数组/字符串原样带过（引擎 blacklistOf 兼容两种形态）
    blacklist: Array.isArray(src['blacklist'])
      ? (src['blacklist'] as unknown[]).map((s) => String(s))
      : typeof src['blacklist'] === 'string'
        ? (src['blacklist'] as string)
        : Array.isArray(src['categories'])
          ? (src['categories'] as unknown[]).map((s) => String(s))
          : typeof src['categories'] === 'string'
            ? (src['categories'] as string)
            : undefined,
    extraParams:
      src['extraParams'] && typeof src['extraParams'] === 'object'
        ? (src['extraParams'] as Record<string, string>)
        : undefined,
    state:
      src['state'] && typeof src['state'] === 'object' ? (src['state'] as import('@yuedu/core').SourceState) : undefined,
  };

  const ok = !issues.some((i) => i.level === 'error');
  return { ok, rule, issues };
}
