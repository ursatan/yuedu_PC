import { parseHtml } from '../packages/core/src/dom/index';
const d = parseHtml('<div><p class="b">乙</p></div>');
const el = (d.root as any).querySelector ? (d.root as any).querySelector('p') : null;
console.log('root ctor =', (d.root as any)?.constructor?.name);
console.log('el ctor   =', el?.constructor?.name);
let p = el; const names: string[] = [];
while (p && names.length < 8) {
  names.push(p.constructor?.name + ' own[remove]=' + (Object.getOwnPropertyDescriptor(p, 'remove') ? typeof Object.getOwnPropertyDescriptor(p, 'remove')!.value : 'none') + ' own[children]=' + (Object.getOwnPropertyDescriptor(p, 'children') ? 'yes' : 'none'));
  p = Object.getPrototypeOf(p);
}
console.log(names.join('\n'));
console.log('typeof el.remove =', typeof el?.remove);
try { el?.remove(); console.log('after remove, p count =', (d.root as any).querySelectorAll('p').length); } catch (e) { console.log('remove threw', (e as Error).message); }
