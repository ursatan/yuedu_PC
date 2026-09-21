const bases = [
  'https://api.xjzyapi.com/provide/vod/?ac=list',
  'https://api.xjzyapi.com/provide/vod/?ac=class',
  'https://api.xjzyapi.com/provide/vod/?ac=list&at=json',
];
for (const u of bases) {
  const t0 = Date.now();
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0' } });
    const txt = await r.text();
    console.log('---', u);
    console.log('   HTTP', r.status, '| ct=', (r.headers.get('content-type') || '').slice(0, 40), '| len=', txt.length, '| t=', Date.now() - t0, 'ms');
    console.log('   head:', txt.slice(0, 260).replace(/\s+/g, ' '));
  } catch (e) {
    console.log('---', u, '\n   失败:', e.cause?.code ?? e.code ?? '', String(e.message).slice(0, 60));
  }
}
