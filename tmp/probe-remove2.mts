import { parseHtml } from '../packages/core/src/dom/index';
const d = parseHtml('<div><p class="b">乙</p></div>');
const el: any = (d.root as any).querySelector('p');
// 复刻桥接：在自身上写 remove
Object.defineProperty(el, 'remove', { value: () => 'jsoup-stub', writable: true, configurable: true });
let p: any = Object.getPrototypeOf(el); const found: string[] = [];
while (p) {
  const dd = Object.getOwnPropertyDescriptor(p, 'remove');
  found.push((p.constructor?.name ?? '?') + ':' + (dd ? typeof dd.value : 'none'));
  p = Object.getPrototypeOf(p);
}
console.log(found.join(' | '));
// 用找到的原生删除
let q: any = Object.getPrototypeOf(el);
while (q) { const dd = Object.getOwnPropertyDescriptor(q, 'remove'); if (dd && typeof dd.value === 'function') { dd.value.call(el); break; } q = Object.getPrototypeOf(q); }
console.log('after native call, p count =', (d.root as any).querySelectorAll('p').length);
