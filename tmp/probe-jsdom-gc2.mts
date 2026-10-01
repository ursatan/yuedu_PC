/** jsdom 内存行为判定 2：只测 close() 与 fragment()（A 相已确认是真泄漏） */
import { JSDOM } from 'jsdom';

const memo = (t: string) => {
  global.gc?.();
  global.gc?.();
  console.log(`[${t}] heapUsed=${(process.memoryUsage().heapUsed / 1048576).toFixed(0)}MB`);
};
const N = 2000;
const html = (i: number) => `<div class="a"><a href="/x${i}">第${i}章 标题</a></div>`;

memo('start');

{
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const dom = new JSDOM(html(i));
    void dom.window.document.querySelector('.a')?.textContent;
    dom.window.close();
  }
  memo(`B new JSDOM + close()（${N} 次, ${Date.now() - t0}ms）`);
}

{
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const frag = JSDOM.fragment(html(i));
    void frag.querySelector('.a')?.textContent;
  }
  memo(`C JSDOM.fragment()（${N} 次, ${Date.now() - t0}ms）`);
}

{
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    const frag = JSDOM.fragment(html(i));
    void frag.querySelector('.a')?.textContent;
  }
  memo(`C2 JSDOM.fragment() 再来一轮（${N} 次, ${Date.now() - t0}ms）`);
}
process.exit(0);
