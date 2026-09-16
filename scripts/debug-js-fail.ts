/**
 * 调试钩子：给 JS 求值器加「失败脚本落盘」包装。
 * 源脚本抛错时把 脚本原文 + 错误 写入 debug-js-fail.log，用于定位
 * "Cannot read properties of undefined (reading 'xxx')" 这类无栈帧错误。
 *
 * 用法（临时接入 makeEnv / 或本地复现脚本中）：
 *   const jsEval = createJsEvaluator(opts);
 *   const wrapped = withFailLog(jsEval, sourceId);
 */
import { appendFileSync } from 'node:fs';

const LOG = 'debug-js-fail.log';

export function withFailLog(
  jsEval: (code: string, bindings: Record<string, unknown>) => unknown,
  tag = '-',
): (code: string, bindings: Record<string, unknown>) => unknown {
  return (code: string, bindings: Record<string, unknown>): unknown => {
    try {
      const r = jsEval(code, bindings);
      if (r && typeof (r as Promise<unknown>).then === 'function') {
        return (r as Promise<unknown>).catch((e: unknown) => {
          dump(tag, code, bindings, e);
          throw e;
        });
      }
      return r;
    } catch (e) {
      dump(tag, code, bindings, e);
      throw e;
    }
  };
}

function dump(tag: string, code: string, bindings: Record<string, unknown>, e: unknown): void {
  try {
    const keys = Object.keys(bindings ?? {});
    const types: Record<string, string> = {};
    for (const k of keys) {
      const v = (bindings as Record<string, unknown>)[k];
      types[k] = Array.isArray(v) ? `array(${v.length})` : v == null ? String(v) : typeof v;
    }
    appendFileSync(
      LOG,
      `\n===== ${new Date().toISOString()} [${tag}] =====\n` +
        `error: ${String(e instanceof Error ? e.message : e)}\n` +
        `bindings: ${JSON.stringify(types)}\n` +
        `code:\n${String(code).slice(0, 4000)}\n`,
      'utf-8',
    );
  } catch {
    /* 落盘失败不影响主流程 */
  }
}
