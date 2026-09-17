/** jsdom 是否泄漏：解析 N 次小 HTML，观察 heapUsed（并验证 window.close() 是否回收） */
import { JSDOM } from 'jsdom';

const memo = (t: string) => console.log(`[${t}] heapUsed=${(process.memoryUsage().heapUsed / 1048576).toFixed(0)}MB`);
const N = 600;
const SAMPLE = '<div class="a">第1章 十三，剑</div>';

memo('start');
{ const keep: unknown[] = [];
  for (let i = 0; i < N; i++) keep.push(new JSDOM(SAMPLE).window.document.querySelector('.a')?.textContent);
  memo(`不 close：解析 ${N} 次（保留文本）`);
}
memo('之后');
{ global.gc?.();
  for (let i = 0; i < N; i++) {
    const dom = new JSDOM(SAMPLE);
    void dom.window.document.querySelector('.a')?.textContent;
    dom.window.close();
  }
  memo(`close()：解析 ${N} 次`);
}
process.exit(0);
