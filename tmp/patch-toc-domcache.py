# -*- coding: utf-8 -*-
"""#115 修复：给 AnalyzeRule 加**实例级 DOM 缓存**，同一份内容只 parse 一次（对齐 Legado 语义）。幂等。"""
import io

P = 'packages/core/src/selector/analyze.ts'
s = io.open(P, encoding='utf-8').read()

if 'domCache' in s:
    print('已存在 domCache，跳过')
    raise SystemExit(0)

n1 = s.count('asNodes(result)')
n2 = s.count('asNodes(running)')
assert n1 == 4, n1
assert n2 == 2, n2
s = s.replace('asNodes(result)', 'this.nodesOf(result)')
s = s.replace('asNodes(running)', 'this.nodesOf(running)')

old_f = '  private baseUrl?: string;'
assert s.count(old_f) == 1, s.count(old_f)
new_f = old_f + '''
  /**
   * **内容 → DOM 的实例级缓存**（2026-09-23 加；挂账 `#115`）。
   *
   * 为什么必须有：`asNodes()` 此前**每次调用都 `parseHtml(content)`**，而 jsdom 解析一份
   * 6.19MB 页面**单次常驻约 530MB，且强 GC 不回收**（`dom/index.ts:22` 实测小页面 959KB/次）。
   * 实测 ⚡📂云起书院（8015 章，目录页 6.19MB，16124 个 `<a>`）：
   *   detail 的 6 条字段规则**各 parse 一次** ⇒ heap 60 → 604 → 1126 → 1655 → 2186MB → **OOM**
   *   TRACE：`asNodes (analyze.ts:72) <- dispatchString (1116) <- getStringInner (928)`
   *
   * Legado 的语义是 **`setContent` 时解析一次、之后所有规则复用同一 Document**
   * （`AnalyzeRule.kt` 的 getAnalyzeByCSS/JSoup 都基于同一个 sourceRule）。
   *
   * 命中条件：**同一实例 + 同一份内容**（`src === v`；字符串按值比较，元素/数组按引用）。
   * ⚠️ **只留一个槽**是有意的：缓存会同时持有源文本与 DOM，多槽等于多份 DOM 常驻；
   *    交替求值两份内容时会各 miss 一次，代价可接受（内存优先）。
   * `setContent` 会清空缓存。
   */
  private domCache: { src: unknown; nodes: Element[] } | null = null;'''
s = s.replace(old_f, new_f, 1)

old_api = '  private ruleApi(): Record<string, unknown> {'
assert s.count(old_api) == 1, s.count(old_api)
new_api = '''  /**
   * 取「内容」对应的 DOM 节点，**同一实例内复用同一份解析结果**（见 `domCache` 注释）。
   *
   * 只对「会触发 parse」的形态走缓存；元素 / 元素数组本就零解析，缓存只是顺手，
   * 语义与 `asNodes` 完全一致（`nodesOf` 内部就是调它）。
   */
  private nodesOf(v: unknown): Element[] {
    const c = this.domCache;
    if (c && c.src === v) return c.nodes;
    const nodes = asNodes(v);
    this.domCache = { src: v, nodes };
    return nodes;
  }

''' + old_api
s = s.replace(old_api, new_api, 1)

old_sc = '''  setContent(content: unknown, baseUrl?: string): this {
    this.content = content;'''
assert s.count(old_sc) == 1, s.count(old_sc)
s = s.replace(
    old_sc,
    '''  setContent(content: unknown, baseUrl?: string): this {
    this.content = content;
    // 内容变了 → 上一份解析结果作废（见 domCache 注释：缓存只对「同一份内容」有意义）
    this.domCache = null;''',
    1,
)

io.open(P, 'w', encoding='utf-8', newline='').write(s)
print('patch OK: asNodes(result) x%d, asNodes(running) x%d' % (n1, n2))
