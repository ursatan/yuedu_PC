"""给 /api/diag 加堆峰值跟踪（peakHeapUsedMB）。幂等。"""
import io

P = 'apps/server/src/index.ts'
s = io.open(P, encoding='utf-8').read()

if 'memPeakHeapMB' in s:
    print('已存在，跳过')
    raise SystemExit(0)

anchor = "app.get('/api/diag', async (req) => {"
assert s.count(anchor) == 1, ('diag anchor =', s.count(anchor))

block = """/**
 * 进程堆**峰值**（每 500ms 采一次；`/api/diag?reset=1` 清零）。
 *
 * 为什么需要：跑批时只读「当前 heapUsed」会漏掉瞬时峰值 —— 而 OOM 恰恰是**峰值**触顶。
 * 2026-09-23 跑全量基线时服务端两次 OOM（堆 4050MB/上限 4144MB），
 * 有了这个读数就能回答「这批源跑下来堆最多顶到多少」。
 */
let memPeakHeapMB = 0;
setInterval(() => {
  const u = Math.round(process.memoryUsage().heapUsed / 1048576);
  if (u > memPeakHeapMB) memPeakHeapMB = u;
}, 500).unref();

"""
s = s.replace(anchor, block + anchor, 1)

old_reset = "  if (reset === '1') resetNetStats();"
assert s.count(old_reset) == 1, ('reset line =', s.count(old_reset))
s = s.replace(
    old_reset,
    "  if (reset === '1') {\n    resetNetStats();\n    memPeakHeapMB = 0;\n  }",
    1,
)

old_rss = "      rssMB: mb(m.rss),"
assert s.count(old_rss) == 1, ('rss line =', s.count(old_rss))
s = s.replace(old_rss, old_rss + "\n      peakHeapUsedMB: memPeakHeapMB,", 1)

io.open(P, 'w', encoding='utf-8', newline='').write(s)
print('patched peak OK')
