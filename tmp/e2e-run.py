import sys, json, time, urllib.request, urllib.error

BASE = "http://127.0.0.1:3100"
PATH = sys.argv[1] if len(sys.argv) > 1 else "tmp/real-25mb.json"
LABEL = sys.argv[2] if len(sys.argv) > 2 else PATH

def post_json(url, payload):
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"content-type": "application/json"})
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=600) as r:
        body = r.read()
    dt = time.perf_counter() - t0
    return json.loads(body.decode("utf-8")), dt, len(data)

def get_json(url):
    t0 = time.perf_counter()
    with urllib.request.urlopen(url, timeout=60) as r:
        body = r.read()
    dt = time.perf_counter() - t0
    return json.loads(body.decode("utf-8")), dt

print(f"===== {LABEL} =====")
text = open(PATH, "r", encoding="utf-8").read()
print(f"输入大小: {len(text.encode('utf-8'))/1024/1024:.2f} MB, 字符数: {len(text)}")

# 1) 预览
prev, dt1, sent = post_json(f"{BASE}/api/sources/import-preview", {"text": text, "format": "auto"})
print(f"[预览] 耗时 {dt1*1000:.0f} ms, 发送字节 {sent/1024/1024:.2f} MB")
print(f"  format={prev.get('format')} rowCount={prev.get('rowCount')} parsedTotal={prev.get('parsedTotal')}")
print(f"  valid={len(prev.get('valid', []))} duplicates={len(prev.get('duplicates', []))} errors={len(prev.get('errors', []))} bytes={prev.get('bytes')}")
if prev.get('note'):
    print(f"  note: {prev['note']}")
if prev.get('errors'):
    print(f"  errors 样例: {prev['errors'][:3]}")

# 2) 导入
imp, dt2, sent2 = post_json(f"{BASE}/api/sources/import", {"text": text, "format": "auto", "dedupe": "skip"})
print(f"[导入] 耗时 {dt2*1000:.0f} ms, 发送字节 {sent2/1024/1024:.2f} MB")
print(f"  format={imp.get('format')} parsedTotal={imp.get('parsedTotal')} parseErrors={imp.get('parseErrors')}")
print(f"  imported={imp.get('imported')} skipped={imp.get('skipped')} failed={imp.get('failed')} overwritten={imp.get('overwritten')}")
if imp.get('results'):
    ok = [r for r in imp['results'] if r.get('ok')]
    bad = [r for r in imp['results'] if not r.get('ok')]
    print(f"  results: ok={len(ok)} bad={len(bad)} ; bad样例={bad[:3]}")

# 3) 总源数
try:
    srcs, _ = get_json(f"{BASE}/api/sources")
    arr = srcs if isinstance(srcs, list) else srcs.get('sources', srcs)
    print(f"[总源数] 当前 hub 内源: {len(arr)} 条")
except Exception as e:
    print(f"[总源数] 获取失败: {e}")
