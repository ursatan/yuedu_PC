/**
 * 类BK（ruleContent.content 为空 → 正文 = 章节链接）的**语料影响面**实测。
 *
 * 对 12 个「正文规则为空」的源，走 搜索/发现 → 详情 → 正文，看产物形态是否合理：
 *   · 音频/视频/文件类 → media.url（应为直链）
 *   · 图片类 → paragraphs = [图片地址]
 *   · 文本类 → paragraphs = [章节 URL]（★ 与 Legado 一致，Legado 就是把这个字符串当 content）
 *
 * 用法：node tmp/probe-bk-emptycontent.mjs
 */
const BASE = (process.env.APP ?? 'http://127.0.0.1:3401') + '/api';

const SRC = [
  '🌍🔊🔞asmr', '🔊听蛙音乐', '🔊🔇华语中文', '🔊🔞华语中文', '📥苦瓜书盘', '📥️八零电子',
  '📥八零电子书', '📥爱去小说', '📥伪书香', '📥知轩藏书', '🎨COLA漫画', '🎬🔞VirtalTaboo直播',
];

async function run(sid, action, opts = {}) {
  const r = await fetch(`${BASE}/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sourceId: sid, action, ...opts }),
    signal: AbortSignal.timeout(60000),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(String(j.error ?? r.status));
  return j;
}

const all = (await (await fetch(`${BASE}/sources`)).json()).sources;
const pool = all.filter((s) => s.kind === 'legado');

for (const kw of SRC) {
  const s = pool.find((x) => (x.name ?? '') === kw) ?? pool.find((x) => (x.name ?? '').includes(kw));
  if (!s) { console.log(`\n== ${kw}: 源未找到（跳过）`); continue; }
  console.log(`\n== ${s.name} (${s.id})`);
  try {
    let item = null;
    // 优先发现页
    try {
      let r = await run(s.id, 'home');
      if (!r.items?.length) {
        const g = r.filters?.[0];
        const o = g?.options?.find((x) => x.value && !x.header && (!x.kind || x.kind === 'url'));
        if (g && o) r = await run(s.id, 'category', { filters: { [g.key]: o.value } });
      }
      item = r.items?.[0] ?? null;
      console.log(`   发现页 items=${r.items?.length ?? 0}`);
    } catch (e) {
      console.log('   发现页失败:', String(e).slice(0, 80));
    }
    if (!item) {
      try {
        const r = await run(s.id, 'search', { keyword: '我的', page: 1 });
        item = r.items?.[0] ?? null;
        console.log(`   搜索 items=${r.items?.length ?? 0}`);
      } catch (e) {
        console.log('   搜索失败:', String(e).slice(0, 80));
      }
    }
    if (!item) { console.log('   ❌ 无条目可用'); continue; }
    const d = await run(s.id, 'detail', { id: JSON.stringify(item.payload) });
    const ch = (d.chapters ?? []).find((c) => !c.isVolume);
    if (!ch) { console.log(`   详情 ok（chapters=${d.chapters?.length ?? 0}）但无可用章节`); continue; }
    const c = await run(s.id, 'content', { id: JSON.stringify(ch.payload) });
    const paras = c.paragraphs ?? [];
    console.log(`   章节「${String(ch.title).slice(0, 24)}」 url=${String(ch.payload?.chapterUrl).slice(0, 90)}`);
    console.log(`   → paragraphs=${paras.length} 首段=${JSON.stringify(paras[0] ? String(paras[0]).slice(0, 90) : '')}`);
    console.log(`   → media=${c.media?.url ? String(c.media.url).slice(0, 100) : '(无)'} format=${c.media?.format ?? '-'}`);
  } catch (e) {
    console.log('   ❌ EXC', String(e).slice(0, 120));
  }
}
