import { watch } from 'vue';
import type { Ref } from 'vue';

/**
 * B8 **屏幕常亮**的「进阅读就申请 / 退阅读就释放」（批 R11：从 `ReaderOverlay.vue` 原样搬出）。
 *
 * 只在阅读浮层打开、且用户开了常亮时持有；关浮层立即释放（不把整站变成永不熄屏）。
 * 系统/浏览器回收锁（切后台）后由 `utils/keep-awake.ts` 在回到前台时重取 —— 本块**不碰**
 * 那一套（获取 / 重取 / 释放的细节全在 `keep-awake.ts`，本轮不动）。
 *
 * ★ `immediate: true` 必须保留：挂载时按「当前是否在阅读 + 当前偏好」结算一次，
 *   否则「进阅读时偏好已开」会一直不申请。
 *
 * 行为零差异：`!!open && on === true` 的判据、watch 的依赖（打开态 + 偏好）、
 * 以及 immediate 的首次调用时机都与搬之前逐字相同。
 */
export interface ReaderKeepAwakeDeps {
  /** 阅读浮层是否打开（组件里 `r.open`） */
  isOpen: () => boolean;
  /** 用户偏好（`utils/keep-awake.ts` 的同一个 `keepAwakePref`） */
  pref: Ref<boolean>;
  /** 申请/释放（`utils/keep-awake.ts` 的 `setReaderAwake`） */
  setAwake: (active: boolean) => void;
}

export function useReaderKeepAwake(deps: ReaderKeepAwakeDeps): void {
  const { isOpen, pref, setAwake } = deps;

  watch(
    () => [isOpen(), pref.value] as const,
    ([open, on]) => setAwake(!!open && on === true),
    { immediate: true },
  );
}
