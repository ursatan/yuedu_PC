import { computed } from 'vue';
import type { ToastLevel } from '../toast';
import { useDictStore } from '../stores/dict';
import { decorateDictHtml, dictResultIsPlain, playDictAudio, playDictGif } from '../utils/dict-html';

/**
 * 阅读浮层「字典窗」（C 块：从 `ReaderOverlay.vue` 原样搬出，行为一字未改）。
 *
 * ## 这里只管「结果的呈现与交互」，查词本身仍在 store
 * · `stores/dict.ts` 负责规则、tab 列表、逐 tab 查询（`prepareLookup` / `openTab` / `lookupOne`）；
 * · 本块负责「当前 tab 的结果怎么算出来、怎么渲染、点正文里的按钮归谁处理」。
 *
 * ## 渲染前处理仍走 `utils/dict-html.ts`（本次**不动**）
 * `decorateDictHtml` 内部先 `sanitizeHtml` 再做相对地址补全 / 图片走代理 / 链接新标签 /
 * 发音与笔顺按钮接管 —— 这里不再单独引用消毒函数，避免两处规则漂移。
 *
 * ## 判据 `dictActivePlain` 的必要性
 * 结果是「站点返回的短文本」而不是正文 HTML（未收录该词 / 站点 404 / 代理回话）。
 * 实测：查不成词的「她犹」时汉典 404，本机代理把响应换成 18 字节文案 ——
 * 当正文渲染会莫名其妙。
 *
 * ## 关闭语义（现状，搬移不改）
 * 遮罩 / 关闭按钮只写 `lookupOpen = false`；`results` 与 `activeName` 保留，
 * 下一次 `prepareLookup` 整批重置。遮罩用「按下与松开都在遮罩上」判据防拖选误关
 * （同 `#459` 之前 `.se-mask` 的处理）。
 */
export interface ReaderDictDeps {
  /** 全局提示（组件里的 `toast`） */
  toast: (text: string, level?: ToastLevel, ttl?: number) => void;
  /** 收起选区菜单（组件里的 `hideSelMenu`） */
  hideSelMenu: () => void;
}

export function useReaderDict(deps: ReaderDictDeps) {
  const { toast, hideSelMenu } = deps;

  const dict = useDictStore();
  /** 字典窗当前 tab 的结果（模板里据此判 idle / loading / done） */
  const dictActive = computed(() => dict.results.find((x) => x.name === dict.activeName) ?? null);
  /**
   * 当前 tab 结果**渲染前处理过**的 HTML（用户 2026-09-28）：
   * 相对地址补全 / 图片走代理 / 链接新标签打开 / 发音按钮补回行为 —— 见 `utils/dict-html.ts` 顶部注释。
   */
  const dictActiveHtml = computed(() =>
    dictActive.value ? decorateDictHtml(dictActive.value.text, dictActive.value.base) : '',
  );
  /**
   * 结果是「站点返回的短文本」而不是正文 HTML（未收录该词 / 站点 404 / 代理回话）。
   * 实测：查不成词的「她犹」时汉典 404，本机代理把响应换成 18 字节文案 —— 当正文渲染会莫名其妙。
   */
  const dictActivePlain = computed(() => (dictActive.value ? dictResultIsPlain(dictActive.value.text) : false));

  /** 本地字典：**远期功能**，先明确告知（不做假实现） */
  function lookupLocalDict(): void {
    toast('本地字典（离线词库）为远期功能，暂未实现', 'warn', 6000);
    hideSelMenu();
  }

  /** 字典正文里的发音按钮（汉典 `<button data-audio>`）：站点自己的 JS 我们跑不了 ⇒ 自己接管点击 */
  function onDictBodyClick(e: MouseEvent): void {
    const t = e.target as HTMLElement | null;
    const audioEl = t?.closest?.('[data-dict-audio]');
    if (audioEl) {
      e.preventDefault();
      void playDictAudio(audioEl);
      return;
    }
    // 笔顺动画（汉典 `data-gif`）：同样由我们插入 GIF 播放，再点一次重放
    const gifEl = t?.closest?.('[data-dict-gif]');
    if (gifEl) {
      e.preventDefault();
      playDictGif(gifEl);
    }
  }

  /** 字典浮层的「点遮罩关闭」也要防拖选误关（同 `#459` 之前 `.se-mask` 的判据：拖选松在遮罩上会误关） */
  let dictMaskDownSelf = false;
  function onDictMaskDown(e: MouseEvent): void { dictMaskDownSelf = e.target === e.currentTarget; }
  function onDictMaskClick(e: MouseEvent): void {
    if (dictMaskDownSelf && e.target === e.currentTarget) dict.lookupOpen = false;
    dictMaskDownSelf = false;
  }

  return {
    dict, dictActive, dictActiveHtml, dictActivePlain,
    lookupLocalDict, onDictBodyClick, onDictMaskDown, onDictMaskClick,
  };
}
