/**
 * #768 MOCK768：模拟「页 1 吃光 60s 动作预算 → 页 2 被超时截断」。
 * /book?d=55000 → 999 章 + 下一页；/p2?d=7000 → 51 章。
 */
import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = Number(process.env.MOCK_PORT ?? 3732);
const li = (i) => `<li><a href="/c/${i}.html">第${i}章 标题${i}</a></li>`;
const page = (from, to, next) => `<!DOCTYPE html><html><body><ul id="list">${
  Array.from({ length: to - from + 1 }, (_, k) => li(from + k)).join('')
}</ul>${next ? `<a class="next" href="${next}">下一页</a>` : ''}</body></html>`;

const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);
  const d = Number(u.searchParams.get('d') ?? '0');
  if (d > 0) await sleep(d);
  if (u.pathname === '/book') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(1, 999, `/p2?d=${process.env.MOCK_NEXT ?? 7000}`));
    return;
  }
  if (u.pathname === '/p2') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(1000, 1050, ''));
    return;
  }
  res.writeHead(404); res.end('no');
});
srv.listen(PORT, '127.0.0.1', () => console.log(`[mock768] listening ${PORT}`));
