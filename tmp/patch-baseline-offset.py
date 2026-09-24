"""给 scripts/baseline.mjs 加 --offset 区间切片（分段跑全量用）。幂等。"""
import io

P = 'scripts/baseline.mjs'
s = io.open(P, encoding='utf-8').read()

if 'flag(\'offset\'' in s:
    print('已存在 offset，跳过')
    raise SystemExit(0)

old = """const limit = Number(flag('limit', 0));
if (limit > 0) targets = targets.slice(0, limit);"""
assert s.count(old) == 1, ('limit block match =', s.count(old))

new = """const limit = Number(flag('limit', 0));
/**
 * 区间切片（2026-09-23 加）：`--offset 210 --limit 210` = 第 211~420 个。
 *
 * 为什么需要：614 源一次跑完时**服务端堆会触顶**
 * （`FATAL ERROR: Reached heap limit ... 4050.8 (4130.6) MB`，堆上限 4144MB）。
 * 实测内存是**锯齿**不是泄漏（150 源跑完 heap 从峰值 1.1GB 回落到 97MB），
 * 所以拆段跑、段与段之间让进程自然释放，峰值就不累积。
 * 只给 `--limit` 时行为与以前完全一致（仍从第 0 个开始）。
 */
const offset = Number(flag('offset', 0));
if (offset > 0) targets = targets.slice(offset, limit > 0 ? offset + limit : undefined);
else if (limit > 0) targets = targets.slice(0, limit);"""
s = s.replace(old, new, 1)

usage_old = " *   node scripts/baseline.mjs --limit 30          只跑前 30 个（冒烟）"
assert s.count(usage_old) == 1
s = s.replace(
    usage_old,
    usage_old + "\n *   node scripts/baseline.mjs --offset 210 --limit 210   只跑第 211~420 个（分段跑全量用）",
    1,
)

io.open(P, 'w', encoding='utf-8', newline='').write(s)
print('patched offset OK')
