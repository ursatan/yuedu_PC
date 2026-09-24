"""给 /api/diag 加进程内存读数（定位「跑到一半 OOM」这类问题）。幂等：已加过则跳过。"""
import io

P = 'apps/server/src/index.ts'
s = io.open(P, encoding='utf-8').read()

if 'heapUsedMB' in s:
    print('已存在，跳过')
    raise SystemExit(0)

imp_old = "import { fileURLToPath } from 'node:url';"
assert s.count(imp_old) == 1, s.count(imp_old)
imp_new = imp_old + "\nimport { getHeapStatistics } from 'node:v8';"
s = s.replace(imp_old, imp_new, 1)

diag_old = """app.get('/api/diag', async (req) => {
  const reset = (req.query as { reset?: string } | undefined)?.reset;
  if (reset === '1') resetNetStats();
  return {
    guard: netGuardConfig(),"""
assert s.count(diag_old) == 1, ('diag block match =', s.count(diag_old))

diag_new = """app.get('/api/diag', async (req) => {
  const reset = (req.query as { reset?: string } | undefined)?.reset;
  if (reset === '1') resetNetStats();
  const m = process.memoryUsage();
  const mb = (n: number) => Math.round(n / 1048576);
  return {
    guard: netGuardConfig(),
    // 进程内存（2026-09-23 加）：定位「跑全量基线到一半 OOM」这类问题。
    // heapUsedMB 贴近 heapLimitMB = 堆触顶前兆；externalMB 是 Buffer / jsdom 之类堆外持有；
    // rssMB 含 worker 线程之外的一切。用法：跑批期间每 30s 采一次，看它随源数是否线性增长。
    mem: {
      heapUsedMB: mb(m.heapUsed),
      heapTotalMB: mb(m.heapTotal),
      heapLimitMB: mb(getHeapStatistics().heap_size_limit),
      externalMB: mb(m.external),
      rssMB: mb(m.rss),
      uptimeSec: Math.round(process.uptime()),
    },"""
s = s.replace(diag_old, diag_new, 1)

io.open(P, 'w', encoding='utf-8', newline='').write(s)
print('patched OK')
