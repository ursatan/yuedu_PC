/** 日志凭据掩码（R26 §3）：`java.log`、超时日志 90 字符片段、`EngineError.rule` 60 字符**共用这一份**；worker 不能 import ⇒ `sandbox/worker-src.ts` 用 `redact.toString()` 注入 WORKER_SRC（同一份源码，不手抄）。只影响日志，不改返回值/错误码语义。 */
export function redact(s: string): string {
  return String(s ?? '')
    .replace(/\b(authorization|cookie|set-cookie)\s*[:=]\s*[^\r\n]+/gi, '$1: ***')
    .replace(/\b((?:access_)?token|key|secret|password|passwd|pwd|sign|signature)(["']?\s*[:=]\s*["']?)[^\s"'&,;)\]}]{4,}/gi, '$1$2***')
    .replace(/\b[A-Fa-f0-9]{20,}\b/g, '***')
    .replace(/[A-Za-z0-9+/_=-]{20,}/g, '***');
}
