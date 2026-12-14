/**
 * `#941` TVBox **站点配置注入**：把用户在「源设置 → ext」里填的 `prefs`
 * 播种到 Android `SharedPreferences`，供 spider 的 `init` 读取。
 *
 * ## 为什么需要这一层
 * 上一轮直连明文 guard dex 后，11 个站仍 home 失败；逐类反编译确认它们
 * **不认 `ext`**，而是从 App 的 prefs 里读配置：
 *
 * | 站点 | prefs 键 | 值 |
 * |---|---|---|
 * | Emby / EmbyDiy | `Wex_Emby_User` / `Wex_Emby_Choose` | `{"data":[{serverurl,username,password}]}` / 索引 |
 * | AList | `Wex_Alist_url` | AList 站点 JSON 数组或远程地址 |
 * | WebDAV | `Wex_WebDav_url` | WebDAV 站点 JSON 数组或远程地址 |
 * | DiyVod | `Wex_DiyVod_url` | `分类\|名称\|地址` 文本配置的 URL |
 *
 * 这些都是**用户自己的服务器/账号**，不能硬编码；所以约定 ext 里的保留键：
 *
 * ```json
 * {
 *   "prefs": { "Wex_Alist_url": "[{\"name\":\"我的盘\",\"server\":\"https://…\"}]" },
 *   "prefsFile": "NewWexFnw_preferences"
 * }
 * ```
 *
 * `prefsFile` 可省略，默认 `NewWexFnw_preferences`（反编译 `y0.e.H()` 确认）。
 * `prefs` 里的值支持 string / number / boolean；数字会按 prefs 的 getInt/getLong
 * 语义播种（Emby 的 `Wex_Emby_Choose` 是 int）。
 */
import { decodeExt } from './tvbox-cookies';

/** 上游 `NewWexFnwPreferences`（`merge.y0.e.H()` 里的文件名） */
export const DEFAULT_PREFS_FILE = 'NewWexFnw_preferences';

export type PrefsValue = string | number | boolean;

export interface TvboxPrefs {
  /** prefs 文件名 */
  file: string;
  /** 要播种的键值 */
  values: Record<string, PrefsValue>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 从站点 `ext` 提取 `prefs`。
 *
 * 兼容 ext 的三种形态（对象 / JSON 字符串 / base64(JSON)，与 cookie 注入同一套解码）；
 * 没填或不是对象时返回 null —— 不注入，spider 继续按「未配置」如实报错。
 */
export function extractPrefs(ext: unknown): TvboxPrefs | null {
  const dec = decodeExt(ext);
  if (!dec.ok) return null;
  const raw = dec.obj.prefs;
  if (!isPlainObject(raw)) return null;
  const values: Record<string, PrefsValue> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!k.trim()) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      values[k] = v;
    }
  }
  if (!Object.keys(values).length) return null;
  const fileRaw = dec.obj.prefsFile;
  const file = typeof fileRaw === 'string' && fileRaw.trim() ? fileRaw.trim() : DEFAULT_PREFS_FILE;
  return { file, values };
}
