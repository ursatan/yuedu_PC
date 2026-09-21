/**
 * 探针：本机 DNS 在并发下的延迟（判别 post8b 大规模 `连接超时` 的机制）。
 *
 * 背景：post8b 里 209 个源（跨 209 个主机）全部在 **10.1–10.6s** 失败于
 * `UND_ERR_CONNECT_TIMEOUT`（undici `connectTimeout` 默认 10s）。两种可能：
 *   (a) DNS 解析被自己压垮：Node 的 `dns.lookup` 跑在 libuv 线程池（默认 4 线程），
 *       并发请求一多就排队，排队时间被算进 connectTimeout；
 *   (b) TCP 连接能力（本机 NAT/端口表）被自己占满 → 连不上。
 * 本探针只发**极小的 DNS 查询**（几乎不占带宽），跑 200 个并发看延迟分布：
 *   · 若 p95 出现秒级/十秒级 → (a) 成立，说明"低并发也会排队"
 *   · 若始终毫秒级 → DNS 不是瓶颈，(b)（连接能力）为主
 */
import dns from 'node:dns/promises';
import os from 'node:os';

const HOSTS = [
  'm.kuaikanmanhua.com', 'm.kanman.com', 'm.lrts.me', 'm.kepub.net', 'm.g-mh.org',
  'www.baidu.com', 'www.qq.com', 'www.163.com', 'www.zhihu.com', 'www.bilibili.com',
  'api.anwaben.com', 'm.zwduxs.com', 'sma.yueyouxs.com', 'm.blxsw.cc', 'w7w.23fgh.com',
];

console.log('平台 ' + os.platform() + ' | CPU ' + os.cpus().length + ' 核 | UV_THREADPOOL_SIZE=' + (process.env.UV_THREADPOOL_SIZE ?? '(默认 4)'));

async function measure(concurrency, rounds) {
  const lat = [];
  let fail = 0;
  for (let r = 0; r < rounds; r++) {
    const tasks = [];
    for (let i = 0; i < concurrency; i++) {
      const host = HOSTS[i % HOSTS.length];
      tasks.push(
        (async () => {
          const t0 = Date.now();
          try {
            await dns.lookup(host, { all: true });
            lat.push(Date.now() - t0);
          } catch {
            fail++;
            lat.push(Date.now() - t0);
          }
        })(),
      );
    }
    await Promise.all(tasks);
  }
  lat.sort((a, b) => a - b);
  const q = (p) => lat[Math.min(lat.length - 1, Math.floor(lat.length * p))];
  console.log(
    ' 并发 ' + String(concurrency).padStart(3) +
      ' × ' + rounds + ' 轮 → n=' + lat.length +
      ' p50=' + q(0.5) + 'ms p95=' + q(0.95) + 'ms max=' + q(1) + 'ms 失败=' + fail,
  );
}

// 冷启动一次
await measure(1, 1);
await measure(6, 4);
await measure(32, 4);
await measure(200, 2);
await measure(6, 4);
