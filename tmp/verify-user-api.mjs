/**
 * Phase 1.3 用户数据 REST 端到端验证。
 *
 * 用法（先起一个**独立实例**，避免污染真实 data/）：
 *   mkdir -p tmp/apitest-data
 *   YUEDU_DATA_DIR=F:/yuedu_PC/tmp/apitest-data PORT=3100 ... node apps/desktop/server-bundle.mjs &
 *   node tmp/verify-user-api.mjs http://127.0.0.1:3100
 *
 * 覆盖：书架（含 D1 同名顶替、进度轻量写）、目录（全量替换 + 级联删除）、书签、高亮、
 * 净化规则、分组、阅读时长（D2 跨设备聚合）、偏好（合并式）、KV 缓存（TTL/sweep）、快照、错误分支。
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:3100';

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log(`  ✅ ${name}`);
  } else {
    fails.push(name);
    console.log(`  ❌ ${name}${extra === undefined ? '' : ` — ${JSON.stringify(extra)}`}`);
  }
}

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* 可能无 body */
  }
  return { status: res.status, json, headers: res.headers };
}

const T = 1_700_000_000_000;
const BOOK_URL = 'https://api-test.test/book/1';

async function main() {
  console.log(`\n=== Phase 1.3 用户数据 REST 验证 @ ${BASE} ===\n`);

  // ── 健康检查 ──────────────────────────────────────────────
  console.log('[健康检查]');
  const health = await api('GET', '/api/user/_health');
  ok('GET /api/user/_health → 200', health.status === 200, health.json);
  ok('存储实现为 sqlite（未降级）', health.json?.kind === 'sqlite' && health.json?.degraded === false, health.json);
  ok('降级时不下发 x-yuedu-user-store-degraded 头', !health.headers.get('x-yuedu-user-store-degraded'));

  // ── 书架 ─────────────────────────────────────────────────
  console.log('\n[书架]');
  // 故意只给部分字段，验证服务端用契约默认值补齐（前端迁移期会这么发）
  const putBook = await api('PUT', '/api/user/books', {
    bookUrl: BOOK_URL,
    origin: 'https://api-test.test',
    originName: '测试源',
    name: '测试书',
    author: '测试作者',
    type: 8,
    totalChapterNum: 3,
  });
  ok('PUT /api/user/books（不完整 body）→ 200', putBook.status === 200, putBook.json);

  const one = await api('GET', `/api/user/books/one?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('GET /books/one → 200', one.status === 200, one.json);
  ok('默认值补齐：origin 未覆盖其它字段时 type 正确', one.json?.type === 8, one.json?.type);
  ok('默认值补齐：canUpdate=true（来自 emptyShelfBook）', one.json?.canUpdate === true, one.json?.canUpdate);
  ok('默认值补齐：readConfig 惰性给默认对象', typeof one.json?.readConfig === 'object' && one.json?.readConfig !== null);
  ok('默认值补齐：group=0 / syncTime=0', one.json?.group === 0 && one.json?.syncTime === 0);

  const missing = await api('GET', '/api/user/books/one?bookUrl=https://nope.test/x');
  ok('GET 不存在的书 → 404', missing.status === 404, missing.json);
  const noUrl = await api('PUT', '/api/user/books', { name: '没有 bookUrl' });
  ok('PUT 缺 bookUrl → 400', noUrl.status === 400, noUrl.json);

  // D1：同名同作者的另一本应顶掉前一本
  const dup = await api('PUT', '/api/user/books', {
    bookUrl: 'https://api-test.test/book/2', origin: 'https://api-test.test',
    originName: '测试源', name: '测试书', author: '测试作者', type: 8,
  });
  ok('PUT 同名同作者的第二本 → 200', dup.status === 200);
  const listAfterDup = await api('GET', '/api/user/books');
  const sameName = (listAfterDup.json ?? []).filter((b) => b.name === '测试书');
  ok('D1：同名同作者只留一条', sameName.length === 1, sameName.map((b) => b.bookUrl));
  ok('D1：留下的是后写的那本', sameName[0]?.bookUrl === 'https://api-test.test/book/2', sameName[0]?.bookUrl);
  const oldGone = await api('GET', `/api/user/books/one?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('D1：被顶掉的那本查不到 → 404', oldGone.status === 404);

  // 重新写回第一本（后续目录测试用它）
  await api('PUT', '/api/user/books', {
    bookUrl: BOOK_URL, origin: 'https://api-test.test', originName: '测试源',
    name: '测试书', author: '测试作者', type: 8, totalChapterNum: 3,
  });

  // 位掩码筛选
  await api('PUT', '/api/user/books', {
    bookUrl: 'https://api-test.test/video/1', origin: 'https://api-test.test',
    name: '测试影片', author: '甲', type: 4, group: 4,
  });
  const byVideo = await api('GET', '/api/user/books?type=4');
  ok('位掩码筛选 type=video', (byVideo.json ?? []).length === 1, (byVideo.json ?? []).length);
  const byGroup = await api('GET', '/api/user/books?group=4');
  ok('位掩码筛选 group=4', (byGroup.json ?? []).length === 1, (byGroup.json ?? []).length);
  const bySearch = await api('GET', '/api/user/books?search=%E5%BD%B1%E7%89%87');
  ok('搜索「影片」命中 1 条', (bySearch.json ?? []).length === 1, (bySearch.json ?? []).length);
  const sorted = await api('GET', '/api/user/books?sort=name&limit=1');
  ok('sort=name + limit=1 → 1 条', (sorted.json ?? []).length === 1);

  // 批量
  const bulk = await api('POST', '/api/user/books/batch', {
    books: [
      { bookUrl: 'https://api-test.test/bulk/1', name: '批量1', author: 'A' },
      { name: '缺 bookUrl 应被跳过' },
      { bookUrl: 'https://api-test.test/bulk/2', name: '批量2', author: 'B' },
    ],
  });
  ok('POST /books/batch → written=2 / skipped=[1]', bulk.json?.written === 2 && bulk.json?.skipped?.length === 1, bulk.json);

  // 进度（高频轻量端点）
  const prog = await api('PUT', '/api/user/books/progress', {
    bookUrl: BOOK_URL, durChapterIndex: 2, durChapterPos: 128, durChapterTitle: '第3章', durChapterTime: T + 1000,
  });
  ok('PUT /books/progress → 200', prog.status === 200, prog.json);
  const afterProg = await api('GET', `/api/user/books/one?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('进度已写入', afterProg.json?.durChapterIndex === 2 && afterProg.json?.durChapterPos === 128);
  ok('进度写入不影响其它字段', afterProg.json?.name === '测试书' && afterProg.json?.type === 8);
  const badProg = await api('PUT', '/api/user/books/progress', { bookUrl: BOOK_URL, durChapterIndex: 1 });
  ok('缺 durChapterPos → 400', badProg.status === 400, badProg.json);
  const progNoBook = await api('PUT', '/api/user/books/progress', {
    bookUrl: 'https://nope.test/x', durChapterIndex: 1, durChapterPos: 0,
  });
  ok('给不存在的书写进度 → 404', progNoBook.status === 404, progNoBook.json);

  // ── 目录 ─────────────────────────────────────────────────
  console.log('\n[目录]');
  const chapters = Array.from({ length: 3 }, (_, i) => ({
    url: `${BOOK_URL}#ch${i}`, title: `第${i + 1}章`, index: i, baseUrl: BOOK_URL, isVolume: false,
  }));
  const putToc = await api('PUT', '/api/user/chapters', { bookUrl: BOOK_URL, chapters });
  ok('PUT /api/user/chapters → written=3', putToc.json?.written === 3, putToc.json);
  const getToc = await api('GET', `/api/user/chapters?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('GET /chapters → 3 条且按 index 升序', getToc.json?.total === 3 && getToc.json?.chapters?.[0]?.title === '第1章', getToc.json?.total);
  ok('章节字段往返（isVolume 布尔→0/1→布尔）', getToc.json?.chapters?.[0]?.isVolume === false);
  ok('章节可空字段保持 null', getToc.json?.chapters?.[0]?.resourceUrl === null);

  // 全量替换语义
  await api('PUT', '/api/user/chapters', { bookUrl: BOOK_URL, chapters: chapters.slice(0, 1) });
  const toc2 = await api('GET', `/api/user/chapters?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('全量替换应清掉旧章节 → 1 条', toc2.json?.total === 1, toc2.json?.total);

  // ⚠️ 刷新书籍信息不得清空目录（服务端 upsert 走 ON CONFLICT DO UPDATE）
  await api('PUT', '/api/user/books', { bookUrl: BOOK_URL, latestChapterTitle: '第1章' });
  const toc3 = await api('GET', `/api/user/chapters?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('刷新书籍信息后目录仍在（未被级联清空）', toc3.json?.total === 1, toc3.json?.total);

  // 目录增量 batch
  const tocBatch = await api('POST', '/api/user/chapters/batch', {
    chapters: [{ url: `${BOOK_URL}#chX`, title: '增量章', bookUrl: BOOK_URL, index: 9 }],
  });
  ok('POST /chapters/batch → written=1', tocBatch.json?.written === 1, tocBatch.json);

  // 删书 → 级联删目录
  const delBook = await api('DELETE', `/api/user/books?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('DELETE /books → ok=true', delBook.json?.ok === true, delBook.json);
  const tocAfterDel = await api('GET', `/api/user/chapters?bookUrl=${encodeURIComponent(BOOK_URL)}`);
  ok('删书后目录级联删除 → 0 条', tocAfterDel.json?.total === 0, tocAfterDel.json?.total);

  // ── 书签 ─────────────────────────────────────────────────
  console.log('\n[书签]');
  await api('PUT', '/api/user/bookmarks', { time: 1000, bookName: '测试书', bookAuthor: '测试作者', chapterIndex: 1, chapterName: '第2章', bookText: '正文', content: '备注' });
  await api('PUT', '/api/user/bookmarks', { time: 2000, bookName: '测试书', bookAuthor: '测试作者', chapterIndex: 2, chapterName: '第3章' });
  const marks = await api('GET', '/api/user/bookmarks?bookName=%E6%B5%8B%E8%AF%95%E4%B9%A6');
  ok('书签写入 2 条且时间倒序', marks.json?.total === 2 && marks.json?.bookmarks?.[0]?.time === 2000, marks.json?.total);
  ok('书签默认值补齐（content 空串 / chapterPos=0）', marks.json?.bookmarks?.[0]?.content === '' && marks.json?.bookmarks?.[0]?.chapterPos === 0);
  const delMark = await api('DELETE', '/api/user/bookmarks?time=1000');
  ok('DELETE 书签 → ok=true', delMark.json?.ok === true);
  const delMarkAgain = await api('DELETE', '/api/user/bookmarks?time=1000');
  ok('重复删书签 → ok=false（幂等）', delMarkAgain.json?.ok === false);
  const markNoTime = await api('PUT', '/api/user/bookmarks', { bookName: 'x' });
  ok('PUT 书签缺 time → 400', markNoTime.status === 400);

  // ── 高亮 ─────────────────────────────────────────────────
  console.log('\n[高亮]');
  await api('PUT', '/api/user/highlights', {
    time: 3000, bookUrl: 'https://api-test.test/book/9', chapterUrl: 'https://api-test.test/book/9#1',
    bookName: '书', chapterIndex: 1, chapterPos: 5, chapterPosEnd: 15, bookText: '选中的字', style: '{"bold":true}', note: '笔记',
  });
  const hl = await api('GET', '/api/user/highlights?bookUrl=https%3A%2F%2Fapi-test.test%2Fbook%2F9');
  ok('高亮写入 1 条', hl.json?.total === 1, hl.json?.total);
  ok('layoutTitleLength 哨兵 -1 保留', hl.json?.highlights?.[0]?.layoutTitleLength === -1, hl.json?.highlights?.[0]?.layoutTitleLength);
  ok('高亮 style JSON 往返', hl.json?.highlights?.[0]?.style === '{"bold":true}');
  ok('DELETE 高亮 → ok=true', (await api('DELETE', '/api/user/highlights?time=3000')).json?.ok === true);

  // ── 净化规则 ─────────────────────────────────────────────
  console.log('\n[净化规则]');
  await api('PUT', '/api/user/replace-rules', { id: 11, name: '去广告', pattern: '广告.*', replacement: '' });
  const rules = await api('GET', '/api/user/replace-rules');
  ok('规则写入 1 条', rules.json?.total === 1, rules.json?.total);
  ok('默认值补齐：order=Int.MIN_VALUE', rules.json?.rules?.[0]?.order === -2147483648, rules.json?.rules?.[0]?.order);
  ok('默认值补齐：isRegex=true / scopeContent=true', rules.json?.rules?.[0]?.isRegex === true && rules.json?.rules?.[0]?.scopeContent === true);
  ok('DELETE 规则 → ok=true', (await api('DELETE', '/api/user/replace-rules?id=11')).json?.ok === true);

  // ── 分组 ─────────────────────────────────────────────────
  console.log('\n[分组]');
  await api('PUT', '/api/user/groups', { groupId: 7, groupName: '科幻' });
  const groups = await api('GET', '/api/user/groups');
  ok('分组写入 1 条', groups.json?.total === 1, groups.json?.total);
  ok('默认值补齐：bookSort=-1 / enableRefresh=true', groups.json?.groups?.[0]?.bookSort === -1 && groups.json?.groups?.[0]?.enableRefresh === true);
  ok('PUT 分组缺 groupId → 400', (await api('PUT', '/api/user/groups', { groupName: 'x' })).status === 400);
  ok('DELETE 分组 → ok=true', (await api('DELETE', '/api/user/groups?groupId=7')).json?.ok === true);

  // ── 阅读时长（D2） ───────────────────────────────────────
  console.log('\n[阅读时长]');
  await api('POST', '/api/user/read-time', { bookName: '统计书', deltaMs: 1000, author: '作者甲' });
  await api('POST', '/api/user/read-time', { bookName: '统计书', deltaMs: 500, author: '作者乙' });
  await api('POST', '/api/user/read-time', { bookName: '统计书', deltaMs: 7000, author: '作者丙', deviceId: 'dev2' });
  const recs = await api('GET', '/api/user/read-records');
  ok('D2：按 (deviceId, bookName) 存 2 条', recs.json?.total === 2, recs.json?.total);
  const agg = await api('GET', '/api/user/read-records?aggregate=1');
  ok('D2：跨设备聚合为 1 条', agg.json?.total === 1, agg.json?.total);
  ok('D2：时长求和 = 8500', agg.json?.records?.[0]?.readTime === 8500, agg.json?.records?.[0]?.readTime);
  ok('D2：多作者合并去重排序', agg.json?.records?.[0]?.author === '作者丙、作者乙、作者甲', agg.json?.records?.[0]?.author);
  ok('read-time 缺 deltaMs → 400', (await api('POST', '/api/user/read-time', { bookName: 'x' })).status === 400);
  ok('read-time 负数 deltaMs → 400', (await api('POST', '/api/user/read-time', { bookName: 'x', deltaMs: -1 })).status === 400);

  // ── 偏好（合并式） ───────────────────────────────────────
  console.log('\n[全局偏好]');
  const prefs0 = await api('GET', '/api/user/prefs');
  ok('未设置时返回契约默认值', prefs0.json?.themeMode === '0' && prefs0.json?.replaceEnableDefault === true, prefs0.json);
  await api('PATCH', '/api/user/prefs', { themeMode: '2', chineseConverterType: 1 });
  const prefs1 = await api('PATCH', '/api/user/prefs', { autoReadSpeed: 20 });
  ok('PATCH 为合并式写入（不丢已设字段）', prefs1.json?.themeMode === '2' && prefs1.json?.chineseConverterType === 1 && prefs1.json?.autoReadSpeed === 20, prefs1.json);

  // ── KV 缓存 ─────────────────────────────────────────────
  console.log('\n[KV 缓存]');
  await api('PUT', '/api/user/cache', { key: 'forever', value: 'v0' });
  await api('PUT', '/api/user/cache', { key: 'short', value: 'v1', ttlMs: 1000 });
  await api('PUT', '/api/user/cache', { key: 'p:a', value: '1' });
  await api('PUT', '/api/user/cache', { key: 'p:b', value: '2' });
  const cacheAll = await api('GET', '/api/user/cache');
  ok('缓存写入 4 条', cacheAll.json?.total === 4, cacheAll.json?.total);
  const cachePrefixed = await api('GET', '/api/user/cache?prefix=p%3A');
  ok('prefix 过滤 → 2 条', cachePrefixed.json?.total === 2, cachePrefixed.json?.total);
  ok('DELETE 缓存 → ok=true', (await api('DELETE', '/api/user/cache?key=forever')).json?.ok === true);
  const sweepRes = await api('POST', '/api/user/cache/sweep');
  ok('sweep 返回 removed 字段', typeof sweepRes.json?.removed === 'number', sweepRes.json);
  ok('PUT 缓存缺 key → 400', (await api('PUT', '/api/user/cache', { value: 'x' })).status === 400);

  // ── 快照 ─────────────────────────────────────────────────
  console.log('\n[快照]');
  const snap = await api('GET', '/api/user/snapshot');
  ok('GET /snapshot → 200', snap.status === 200);
  ok('快照含各表清单', Array.isArray(snap.json?.books) && Array.isArray(snap.json?.bookmarks) && Array.isArray(snap.json?.replaceRules));
  ok('快照默认不含目录（体积控制）', snap.json?.chapters === undefined);
  ok('快照含 prefs', snap.json?.prefs?.themeMode === '2');
  const snapWithToc = await api('GET', '/api/user/snapshot?includeChapters=1');
  ok('includeChapters=1 时含 chapters 映射', typeof snapWithToc.json?.chapters === 'object');

  // ── 汇总 ─────────────────────────────────────────────────
  console.log(`\n=== 结果：${pass} 通过 / ${fails.length} 失败 ===`);
  if (fails.length) {
    console.log('失败项：');
    for (const f of fails) console.log(`  - ${f}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(1);
});
