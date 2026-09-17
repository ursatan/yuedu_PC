/**
 * JSONPath 选择器后端（对齐 Legado AnalyzeByJSonPath.kt）
 *
 * 使用 jsonpath-plus（Jayway 语义近似，R5 风险已记录，待回归集对齐）。
 * 组合符 && || %% 在 splitRule 后逐段处理（§5.4）。
 */

import { JSONPath as jsonpath } from 'jsonpath-plus';
import { splitCombinator } from './rule-analyzer';
import type { AnalyzeEnv } from './types';

/**
 * 路径归一（对齐 Legado 的 Jayway JsonPath 语义）。
 *
 * ⚠️ jsonpath-plus 把 **`$.[`** 当成 `$..`（递归下降）—— `$.[*]` 于是返回「所有后代节点」，
 * 而 Legado/Jayway 里 `$.[*]` 等价于 `$[*]`（只取根数组元素）。
 * 实测（绿柠小说 `ruleToc.chapterList = "$.[*]"`）：我们得到 **2444** 个节点，真实章节只有 **188**
 * —— 章节数错，且下游逐元素解析暴涨 13 倍（每元素一次 HTML 解析 → 内存雪崩/OOM）。
 * 只修「根处」的 `$.[`：`$..[...]`（真递归）与 `$.a[0]` 不受影响。
 */
function normalizeJsonPath(path: string): string {
  return path.startsWith('$.[') ? `$[${path.slice(3)}` : path;
}

function safeRead(path: string, json: unknown): unknown {
  try {
    return jsonpath({ path: normalizeJsonPath(path), json: json as object, wrap: false });
  } catch {
    return undefined;
  }
}

/** 把 {$.path} 形式的嵌入式 JSONPath 替换成实际取值（对齐 innerRule("{$.")） */
function expandEmbedded(rule: string, json: unknown): string {
  return rule.replace(/\{\$\.[^}]*\}/g, (token) => {
    const v = safeRead(token.slice(1, -1), json);
    return v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  });
}

export function jsonGetList(rule: string, value: unknown, _env: AnalyzeEnv): unknown[] {
  const { parts, type } = splitCombinator(rule);
  const lists: unknown[][] = [];
  for (const part of parts) {
    if (!part) continue;
    const r = safeRead(part, value);
    const arr = Array.isArray(r) ? r : r == null ? [] : [r];
    if (arr.length) {
      lists.push(arr);
      if (type === '||') break;
    }
  }
  if (type === '%%' && lists.length) {
    const out: unknown[] = [];
    const max = Math.max(...lists.map((l) => l.length));
    for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
    return out;
  }
  return lists.flat();
}

/**
 * JSONPath 取值为**字符串**时的文本化（对齐 Legado `AnalyzeByJSonPath`）。
 *
 * ⚠️ 取到对象/数组时必须 `JSON.stringify`，**不能 `String()`**（2026-09-16 修）：
 * `String({})` 得到 `"[object Object]"`，数据全丢。实测症状——全免漫画
 * `ruleToc.chapterList` 的 `<js>` 里写 `String(java.getString("$.data"))` 再 base64+AES 解密，
 * 因为拿到的是 `"[object Object]"`，解密必然失败 → 目录为空（站点数据实测可正常解出 50 章）。
 * Legado 对 Map/List 结果走 `GSON.toJson`，语义即「返回 JSON 文本」。
 */
function jsonValueToText(x: unknown): string {
  if (x == null) return '';
  if (typeof x === 'object') {
    try {
      return JSON.stringify(x);
    } catch {
      return String(x);
    }
  }
  return String(x);
}

export function jsonGetStringList(rule: string, value: unknown, _env: AnalyzeEnv): string[] {
  const { parts, type } = splitCombinator(rule);
  const results: string[][] = [];
  for (const part of parts) {
    if (!part) continue;
    const expanded = expandEmbedded(part, value);
    const r = safeRead(expanded, value);
    let strs: string[];
    if (r == null) {
      // 内嵌 {$.x} 展开后是字面量（如 chapterUrl https://x/{$.id}.txt）——不再当路径求值
      strs = expanded !== part ? [expanded] : [];
    } else {
      strs = Array.isArray(r) ? r.map(jsonValueToText) : [jsonValueToText(r)];
    }
    if (strs.length) {
      results.push(strs);
      if (type === '||') break;
    }
  }
  if (type === '%%' && results.length) {
    const out: string[] = [];
    const max = Math.max(...results.map((l) => l.length));
    for (let i = 0; i < max; i++) for (const l of results) if (i < l.length) out.push(l[i] as string);
    return out;
  }
  return results.flat();
}

export function jsonGetString(
  rule: string,
  value: unknown,
  env: AnalyzeEnv,
  isUrl = false,
): string {
  const list = jsonGetStringList(rule, value, env);
  if (list.length === 0) return '';
  if (isUrl) {
    const first = list.find((s) => s.trim() !== '');
    return env.toAbsolute ? env.toAbsolute(first ?? '') : first ?? '';
  }
  return list.length === 1 ? list[0] as string : list.join('\n');
}
