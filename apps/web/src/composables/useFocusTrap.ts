import type { Ref } from 'vue';
const SEL = 'a[href],button,input,select,textarea,[tabindex]';
/** R37 / B8-1 焦点隔离（零依赖）：Tab 首尾循环 · Esc 只转交调用方 · 关闭后焦点归还触发元素。 */
export function useFocusTrap(ref: Ref<HTMLElement | null>, opts?: { onEscape?: () => void; initialFocus?: () => HTMLElement | null }) {
  const st = { last: null as HTMLElement | null, on: false };
  const list = (): HTMLElement[] => {
    const root = ref.value;
    if (!root) return [];
    const laid = !!root.getClientRects().length;
    return [...root.querySelectorAll<HTMLElement>(SEL)].filter((el) => !el.closest('[inert]')
      && el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && (!laid || el.getClientRects().length > 0));
  };
  function onKeydown(e: KeyboardEvent): void {
    // Esc 由共享栈（utils/esc-layer）先处理 ⇒ 已被 preventDefault 时不再重复关
    if (e.key === 'Escape') { if (!e.defaultPrevented) opts?.onEscape?.(); return; }
    const items = e.key === 'Tab' && st.on ? list() : [];
    const [first, lastEl] = [items[0], items[items.length - 1]];
    const cur = document.activeElement as HTMLElement | null;
    const inner = cur !== ref.value && !!ref.value?.contains(cur);
    if (!first || (inner && cur !== (e.shiftKey ? first : lastEl))) return;
    e.preventDefault();
    (e.shiftKey ? lastEl : first)?.focus();
  }
  function activate(): void {
    if (st.on) return;
    st.on = true;
    st.last = document.activeElement as HTMLElement | null;
    document.addEventListener('keydown', onKeydown, true);
    const el = opts?.initialFocus?.() ?? list()[0] ?? ref.value;
    // 无布局盒子（jsdom / display:none）不聚焦：不可见，且 jsdom 的 focus() 会排一个 0ms selection 定时器
    if (el?.getClientRects().length) el.focus();
  }
  function deactivate(): void {
    if (!st.on) return;
    st.on = false;
    document.removeEventListener('keydown', onKeydown, true);
    (st.last?.isConnected ? st.last : document.body).focus(); st.last = null;
  }
  return { activate, deactivate };
}
