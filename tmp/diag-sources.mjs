/**
 * 逐源全链路诊断（搜索 → 详情 → 目录 → 正文）。
 * 把用户实测清单里的主观描述变成可复核的客观结果：每一段只输出「通过/数量」或「错误原文」。
 *
 * 用法：
 *   node tmp/diag-sources.mjs <源id或名称片段> [更多...]
 *   MODE=detail node tmp/diag-sources.mjs 名著阅读      只跑详情
 *   KW=剑来 node tmp/diag-sources.mjs 名著阅读          指定搜索词
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const KW = process.env.KW ?? '';
const MODE = process.env.MODE ?? 'all';
const MAXLEN = Number(process.env.MAXLEN ?? 90);

const all = (await (await fetch(`${BASE}/api/sources?kind=legado`)).json()).sources;
const wanted = process.argv.slice(2);
const targets = [];
for (const w of wanted) {
  const hit = all.find((s) => s.id === w) ?? all.find((s) => (s.name ?? '').includes(w));
  if (hit) targets.push(hit);
  else console.log(`⚠️ 找不到源：${w}`);
}

const clip = (s, n = MAXLEN) => {
  const t = String(s ?? '').replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n)}…(${t.length})` : t;
};

async function api(body, ms = 70_000) {
  const r = await fetch(`${BASE}/api/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  return r.json();
}

function errOf(d) {
  if (!d) return '空响应';
  if (!d.error) return null;
  const det = d.detail ?? {};
  const bits = [String(d.error)];
  if (det.input) bits.push(`input=${clip(det.input, 150)}`);
  if (det.rule) bits.push(`rule=${clip(det.rule, 60)}`);
  // 内层异常（引擎包装前的原始错误）：出错行/栈都在这里
  if (det.cause) bits.push(`cause=${clip(det.cause, 400)}`);
  const st = String(det.stack ?? '').split('\n').find((l) => /at .*\(|Error:/.test(l));
  if (st) bits.push(`@${clip(st.trim(), 90)}`);
  return bits.join(' | ');
}

for (const src of targets) {
  console.log(`\n${'='.repeat(78)}\n【${src.name}】 id=${src.id}\n${'='.repeat(78)}`);
  const t0 = Date.now();

  // —— 搜索 ——
  let first = null;
  if (MODE === 'all' || MODE === 'search') {
    let d;
    try {
      d = await api({ sourceId: src.id, action: 'search', keyword: KW || '剑' });
    } catch (e) {
      console.log(`搜索 : 抛错 ${String(e?.name ?? e)}`);
      d = null;
    }
    const items = d?.items ?? [];
    console.log(`搜索 : items=${items.length}${errOf(d) ? ` | ${errOf(d)}` : ''}${d?.hint ? ` | hint=${clip(d.hint)}` : ''}`);
    if (items[0]) {
      first = items[0];
      console.log(`       title=${clip(first.title, 60)}`);
      console.log(`       payload=${clip(JSON.stringify(first.payload), 160)}`);
      if (first.cover) console.log(`       cover=${clip(first.cover, 100)}`);
    }
  }

  // —— 发现页 ——
  if ((MODE === 'all' || MODE === 'home') && src.enabled) {
    const d = await api({ sourceId: src.id, action: 'home' }).catch(() => null);
    const opts = (d?.filters ?? [])[0]?.options ?? [];
    const heads = (d?.filters ?? []).map((f) => `${f.key}:${(f.options ?? []).length}`).join(', ');
    console.log(`发现 : filters=[${heads}]${errOf(d) ? ` | ${errOf(d)}` : ''}`);
    const names = opts.slice(0, 5).map((o) => o.name);
    if (names.length) console.log(`       前5=${clip(JSON.stringify(names), 130)}`);
    const bad = opts.filter((o) => String(o.name ?? '').startsWith('ERROR'));
    if (bad.length) console.log(`       ⚠️ ERROR 分类: ${clip(bad[0].name, 160)}`);
    // 有分类则取第一个分类的内容
    if (opts[0] && !String(opts[0].name).startsWith('ERROR')) {
      const c = await api({ sourceId: src.id, action: 'home', filters: { [d.filters[0].key]: opts[0].value ?? opts[0].name }, page: 1 }).catch(() => null);
      const its = c?.items ?? [];
      console.log(`       分类「${clip(opts[0].name, 16)}」items=${its.length}${errOf(c) ? ` | ${errOf(c)}` : ''}${c?.hint ? ` | hint=${clip(c.hint)}` : ''}`);
      if (its[0] && !first) first = its[0];
      if (its[0]?.cover) console.log(`       首项 cover=${clip(its[0].cover, 100)}`);
    }
  }

  // —— 详情 + 目录 ——
  if ((MODE === 'all' || MODE === 'detail') && first) {
    const d = await api({ sourceId: src.id, action: 'detail', id: JSON.stringify(first.payload ?? {}) }).catch(() => null);
    const chs = d?.chapters ?? [];
    console.log(`详情 : title=${clip(d?.title, 90)}`);
    console.log(`       author=${clip(d?.author, 40)} cover=${clip(d?.cover, 70)}${d?.tocUrl ? ` tocUrl=${clip(d.tocUrl, 70)}` : ''}`);
    if (errOf(d)) console.log(`       ${errOf(d)}`);
    console.log(`目录 : chapters=${chs.length}${d?.hint ? ` | hint=${clip(d.hint)}` : ''}`);
    /**
     * ⚠️ **样本必须跳过「卷」条目**（2026-09-23 修本脚本）：
     * 目录里混有 `isVolume:true` 的分卷标题（Legado 阅读器把它们当分隔行渲染、不取正文），
     * 它们是**没有正文**的。旧版固定取 `chs[0]`，一旦首章恰好是卷首（⚡📂️独阅读网
     * 「第一卷」、`chapterUrl="第一卷0"`），就会把「卷条目无正文」误报成「正文加载失败」。
     * 这正是「探针自身缺陷污染归因」的典型 —— 报正文 0 之前必须先确认取的是**真章节**。
     */
    const isVol = (c) => c?.isVolume === true || c?.payload?.isVolume === true;
    const ch0 = chs.find((c) => !isVol(c)) ?? chs[0];
    const volN = chs.filter(isVol).length;
    if (chs[0]) console.log(`       首条 title=${clip(chs[0].title, 70)}${isVol(chs[0]) ? '（卷条目，不作为正文样本）' : ''}`);
    if (chs[0]) console.log(`       首条 payload=${clip(JSON.stringify(chs[0].payload), 150)}`);
    if (volN) console.log(`       其中卷条目 ${volN} 条`);
    if (ch0 && ch0 !== chs[0]) console.log(`       正文样本（首个非卷）title=${clip(ch0.title, 70)}`);

    // —— 正文 ——
    if (ch0) {
      const c = await api({ sourceId: src.id, action: 'content', id: JSON.stringify(ch0.payload) }).catch(() => null);
      const paras = c?.paragraphs ?? [];
      const media = c?.media;
      console.log(`正文 : paragraphs=${paras.length} media=${media ? clip(media.url, 80) : '无'}${media?.format ? ` fmt=${media.format}` : ''}${errOf(c) ? ` | ${errOf(c)}` : ''}${c?.hint ? ` | hint=${clip(c.hint)}` : ''}`);
      if (paras[0]) console.log(`       首段=${clip(paras[0], 120)}`);
      if (paras.length && !media) {
        const imgN = paras.filter((p) => /^https?:\/\/\S+\.(jpg|jpeg|png|webp|gif|avif)/i.test(p) || /^https?:\/\/\S+\?/.test(p) && /\.(jpg|png|webp)/i.test(p)).length;
        if (imgN) console.log(`       (其中疑似图片 URL ${imgN}/${paras.length})`);
      }
      console.log(`       正文 title=${clip(c?.title, 60)}`);
    }
  }
  console.log(`耗时 : ${Date.now() - t0}ms`);
}
process.exit(0);
