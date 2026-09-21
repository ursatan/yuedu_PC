/**
 * 探针：连接超时的三路对照（同一时刻，同机）。
 *
 * 为什么要它：post8b 里 209 个源（跨 209 个主机）全部在 **10.1–10.6s** 失败于
 * `NETWORK@request:连接超时`（= undici `connectTimeout` 默认 10s 的指纹），而 curl 直连同类主机
 * 却在 1s 内返回。要判定"是本机栈的问题还是目标站的问题"，必须在**同一时刻**对比三件事：
 *   ① `dns.lookup`（Node 解析器拿到的地址与族）② undici(fetch) ③ curl(-4 / -6)
 */
import dns from 'node:dns/promises';

const HOSTS = [
  ['番茄聚合', 'http://101.35.133.34:5000/'],
  ['AO3镜像', 'https://ao3mirror.com/'],
  ['asmr', 'https://api.asmr-200.com/'],
  ['SiS', 'https://b.sis.la/'],
  ['xbookcn', 'https://blog.xbookcn.net/'],
  ['hddj', 'https://hddj.tv/'],
];

for (const [name, url] of HOSTS) {
  const host = new URL(url).hostname;
  let addrs = '-';
  try {
    const r = await dns.lookup(host, { all: true });
    addrs = r.map((x) => x.address + '/' + x.family).join(' ');
  } catch (e) {
    addrs = 'DNS失败:' + e.code;
  }
  const t0 = Date.now();
  let res;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: 'manual' });
    res = 'HTTP ' + r.status + ' t=' + (Date.now() - t0) + 'ms';
    try {
      await r.body?.cancel();
    } catch {
      /* 忽略 */
    }
  } catch (e) {
    res =
      '失败 t=' + (Date.now() - t0) + 'ms ' + (e.code ?? '') + ' ' + (e.cause?.code ?? '') +
      ' ' + String(e.message).slice(0, 46);
  }
  console.log(name.padEnd(10) + ' ' + host.padEnd(24) + ' 解析=[' + addrs + ']  undici: ' + res);
}
