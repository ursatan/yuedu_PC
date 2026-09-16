"""#71 复现：#71「字面URL + @js: + ,{options}」混合形态 —— 抓真实中间值（不猜）。"""
import json
import urllib.request

BASE = 'http://127.0.0.1:3000'


def run(sid, action, **kw):
    body = json.dumps({'sourceId': sid, 'action': action, **kw}).encode()
    req = urllib.request.Request(
        BASE + '/api/run', data=body, headers={'content-type': 'application/json'}
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode())


SID = 'https___api-cdn.kaimanhua.com_'
print('=== 全免漫画 search ===')
d = run(SID, 'search', keyword='斗破')
items = d.get('items') or []
print('items =', len(items), '| hint =', str(d.get('hint'))[:100],
      '| error =', str(d.get('error'))[:100])
first = None
for it in items[:2]:
    print('  title =', repr(it.get('title')))
    print('  payload =', json.dumps(it.get('payload'), ensure_ascii=False)[:400])
    if first is None:
        first = it
if not first:
    raise SystemExit('没有搜索到条目，无法继续到 detail')

print()
print('=== 该条目的 detail ===')
d2 = run(SID, 'detail', id=json.dumps(first.get('payload') or {}))
print('title  =', repr(d2.get('title'))[:200])
print('author =', repr(d2.get('author'))[:120])
print('cover  =', repr(d2.get('cover'))[:160])
ch = d2.get('chapters') or []
print('chapters =', len(ch))
for c in ch[:2]:
    print('   ', repr(c.get('title'))[:80], '| payload =', json.dumps(c.get('payload'), ensure_ascii=False)[:200])
print('error/hint =', str(d2.get('error'))[:120], '/', str(d2.get('hint'))[:120])
