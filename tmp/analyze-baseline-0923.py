"""量化 2026-09-23 基线的有效样本区间，剔掉「服务端失联」的无效段后与 post8c 对照。

JSON schema（见 scripts/baseline.mjs:160-195）：
  {id, name, search:{ok,n,ms,err?}, detail:null|{ok,n,ms,title,err?}, toc:{ok,n,partial?}, content:{ok,n,ms,media,err?}, totalMs}
"""
import json
import io
import collections

NEW = 'data/baseline/2026-09-23.json'
OLD = 'data/baseline/2026-09-21-post8c.json'
STAGES = ['search', 'detail', 'toc', 'content']

new = json.load(io.open(NEW, encoding='utf-8'))
old = json.load(io.open(OLD, encoding='utf-8'))
ns, osr = new['sources'], old['sources']


def seg(s, k):
    return s.get(k) or {}


def is_ok(s, k):
    return bool(seg(s, k).get('ok'))


def is_dead(s):
    """服务端失联：任一段的 err 是 undici 的 fetch failed（客户端连不上本地服务端）。"""
    return any('fetch failed' in str(seg(s, k).get('err') or '') for k in STAGES)


dead = [s for s in ns if is_dead(s)]
alive = [s for s in ns if not is_dead(s)]
print('本轮源数 = %d | 服务端失联(无效样本) = %d | 有效样本 = %d' % (len(ns), len(dead), len(alive)))
print('失联样本的 search.ms 分布 =', dict(sorted(collections.Counter(seg(s, 'search').get('ms') for s in dead).items())))
print('失联样本里有 search.ok=true 的 =', sum(1 for s in dead if is_ok(s, 'search')))

print('\n--- 有效样本分段通过率（分母 = 上一段通过数）---')
print('  search  %d/%d' % (sum(1 for s in alive if is_ok(s, 'search')), len(alive)))
prev = [s for s in alive if is_ok(s, 'search')]
print('  detail  %d/%d' % (sum(1 for s in prev if is_ok(s, 'detail')), len(prev)))
prev2 = [s for s in prev if is_ok(s, 'detail')]
print('  toc     %d/%d' % (sum(1 for s in prev2 if is_ok(s, 'toc')), len(prev2)))
print('  content %d/%d' % (sum(1 for s in prev2 if is_ok(s, 'content')), len(prev2)))

print('\n--- 与 post8c 对照（按 id 求交，仅用有效样本）---')
om = {s['id']: s for s in osr}
both = [(s, om[s['id']]) for s in alive if s['id'] in om]
print('可比源 =', len(both))
for k in STAGES:
    o = sum(1 for a, b in both if is_ok(b, k))
    n = sum(1 for a, b in both if is_ok(a, k))
    print('  %-8s post8c %3d → 本轮 %3d  (%+d)' % (k, o, n, n - o))

print('\n--- 真回归候选（post8c 通过 → 本轮失败）---')
reg = [(a, b) for a, b in both if any(is_ok(b, k) and not is_ok(a, k) for k in STAGES)]
print('数量 =', len(reg))
for a, b in reg:
    d = [k for k in STAGES if is_ok(b, k) and not is_ok(a, k)]
    e = next((str(seg(a, k).get('err')) for k in d if seg(a, k).get('err')), '')
    print('   %-46s | %-20s | %s' % (a['id'][:46], ','.join(d), e[:62]))

print('\n--- 转好（post8c 失败 → 本轮通过）---')
fix = [(a, b) for a, b in both if any(not is_ok(b, k) and is_ok(a, k) for k in STAGES)]
print('数量 =', len(fix))
for a, b in fix:
    d = [k for k in STAGES if not is_ok(b, k) and is_ok(a, k)]
    print('   %-46s | %s' % (a['id'][:46], ','.join(d)))

print('\n--- 本轮有效样本的错误类别（按段聚合）---')
cnt = collections.Counter()
for s in alive:
    for k in STAGES:
        e = seg(s, k).get('err')
        if e:
            cnt[str(e)[:58]] += 1
for e, c in cnt.most_common(18):
    print('  %3d  %s' % (c, e))
