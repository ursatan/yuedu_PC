import json, glob, re, collections

pkg = collections.Counter()
imp = collections.Counter()
srcs = collections.defaultdict(set)
for f in glob.glob('data/sources/book-482/*.json'):
    try:
        d = json.load(open(f, encoding='utf-8'))
    except Exception:
        continue
    if 'bookSourceUrl' not in d:
        continue
    name = d.get('bookSourceName')
    blob = json.dumps(d, ensure_ascii=False)
    for m in re.finditer(r'Packages\.([A-Za-z_][\w.]*)', blob):
        p = m.group(1).rstrip('.')
        pkg[p] += 1
        srcs['pkg:' + p].add(name)
    for m in re.finditer(r'new\s+JavaImporter\s*\(', blob):
        imp['new JavaImporter()'] += 1
        srcs['JavaImporter'].add(name)
    for m in re.finditer(r'importPackage\(([^)]{0,90})\)', blob):
        imp['importPackage(' + m.group(1).strip() + ')'] += 1

print('### Packages.* 访问（全部）')
for k, v in pkg.most_common(40):
    print('  %-46s x%-3d 源数=%d' % (k, v, len(srcs['pkg:' + k])))
print()
print('### JavaImporter / importPackage')
for k, v in imp.most_common(16):
    print('  x%-3d %s' % (v, k))
print()
print('JavaImporter 涉及源数 =', len(srcs['JavaImporter']))
