/**
 * 正则选择器后端（对齐 Legado AnalyzeByRegex.kt）
 *
 * 关键语义（源码）：
 *   - 规则按 && 分成多级正则，逐级串联：前一级把所有匹配拼起来喂给下一级。
 *   - 最后一级返回「每个匹配的捕获组 0..n」作为一组字符串。
 *   - 正则模式只支持 && 链式（源码无 || / %% 处理，与 CSS/XPath 不同）。
 */

import type { AnalyzeEnv } from './types';

/**
 * 把 Kotlin 风格正则转成 JS 可编译的正则（R3：语法差异）。
 * 一期仅处理最高频的几个，其余原样交给 RegExp（待回归集补全）。
 */
export function compileKotlinRegex(pattern: string): RegExp {
  let p = pattern;
  let flags = '';
  // 行内标志 (?<flags>) 提到 RegExp flag
  const inline = p.match(/\(\?([imsxU]*)\)/);
  if (inline) {
    if (inline[1]?.includes('i')) flags += 'i';
    if (inline[1]?.includes('s')) flags += 's'; // DOTALL
    if (inline[1]?.includes('m')) flags += 'm';
    p = p.replace(inline[0], '');
  }
  // \R 任意换行
  p = p.replace(/\\R/g, '[\\r\\n]');
  return new RegExp(p, flags);
}

/** 取「元素列表」：每条匹配一组捕获组（string[][]），对齐 getElements */
export function regexGetElements(rule: string, text: string): string[][] {
  const parts = rule.split('&&').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return [];
  let cur = text;
  for (let i = 0; i < parts.length; i++) {
    const re = compileKotlinRegex(parts[i] as string);
    const m = re.exec(cur);
    if (!m) return [];
    if (i === parts.length - 1) {
      const groups: string[] = [];
      for (let g = 0; g <= m.length - 1; g++) groups.push(m[g] ?? '');
      return [groups];
    }
    // 中间级：拼接所有整匹配
    let acc = '';
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let mm: RegExpExecArray | null;
    while ((mm = g.exec(cur))) acc += mm[0];
    cur = acc;
  }
  return [];
}

/** 取单个字符串：返回最后一级首个匹配的捕获组拼接，对齐 getElement 后 toString */
export function regexGetString(rule: string, text: string, _env: AnalyzeEnv, isUrl = false): string {
  const parts = rule.split('&&').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return '';
  let cur = text;
  let lastGroups: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const re = compileKotlinRegex(parts[i] as string);
    const m = re.exec(cur);
    if (!m) return '';
    lastGroups = [];
    for (let g = 0; g <= m.length - 1; g++) lastGroups.push(m[g] ?? '');
    if (i === parts.length - 1) break;
    let acc = '';
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let mm: RegExpExecArray | null;
    while ((mm = g.exec(cur))) acc += mm[0];
    cur = acc;
  }
  const joined = lastGroups.join('');
  if (isUrl && _env.toAbsolute) return _env.toAbsolute(joined);
  return joined;
}
