import { ref } from 'vue';
import type { useReaderStore } from '../stores/reader';
import { evalSourceUi } from '../api';
import { toast } from '../toast';

/**
 * 阅读浮层「源界面弹层」（`#583`）的状态与动作。
 *
 * ## 这条链在做什么
 *  ① 引擎：正文文本里带「选项图片」（`img` + `,{…click…}`）时抽成 `uiMarks`（**不发 html**，
 *     见 `engine-legado` 的 `extractFromRaw`）——正文仍是 `paragraphs`，阅读样式/划词/高亮全部保留。
 *  ② 组件：按 `uiMarks` 在段落末尾渲染按钮图片（`img` 无文本节点 ⇒ 字符偏移不变），点击取 `click`。
 *  ③ `POST /api/source-ui/eval` 在**源的真实 JS 环境**里求值（jsLib + 签名请求），
 *     拿回 `java.showBrowser` 的面板地址 ⇒ 半宽 `InAppBrowser` 打开。
 *
 * 详情页的「源按钮 / 书名」走同一条通道（`event` 由服务端取源 `ruleContent.callBackJs`）——
 * 前端**不持有源 raw**，也不需要知道源脚本长什么样。
 *
 * ⚠️ 刻意**没搬**：`<InAppBrowser>` 的 props / 事件契约与 `.rd-*` 模板结构（一字未动），
 * 以及「本机 ↗」出口 `openSourceUiExternal`（纯 `window.open`，属展示层）。
 *
 * 行为一字未改：单飞闸门 `sourceUiBusy`、标题缺省「源界面」、`toasts` 透传、
 * 「没有可显示界面」提示、失败文案都与搬之前逐字相同。
 */
export interface ReaderSourceUiDeps {
  r: ReturnType<typeof useReaderStore>;
}

/** 选项 `type` → 面板标题（源作者约定的类型名；未知类型给中性标题） */
const SOURCE_UI_TITLES: Record<string, string> = {
  qmpl: '段评',
  'qmpl-chapter-preview': '本章说',
  'qmpl-god': '神评',
  'qm-review': '书评',
};

export function useReaderSourceUi(deps: ReaderSourceUiDeps) {
  const { r } = deps;

  const sourceUiOpen = ref<{ url: string; title: string } | null>(null);
  const sourceUiBusy = ref(false);

  /** 当前章节地址（`callBackJs` 的 `chapter` 绑定用；取不到给空串，源脚本自己有兜底） */
  function chapterUrlForUi(): string {
    const ch = r.detail?.chapters?.[r.chapterIdx ?? 0];
    const p = ch?.payload as { chapterUrl?: unknown; url?: unknown } | undefined;
    return String(p?.chapterUrl ?? p?.url ?? r.chapter?.htmlBaseUrl ?? '');
  }

  async function openSourceUi(opts: { code?: string; event?: string; title?: string }): Promise<void> {
    const sid = String(r.sourceId ?? '');
    if (!sid || sourceUiBusy.value) return;
    sourceUiBusy.value = true;
    try {
      const payload = r.it0?.payload as { bookUrl?: unknown } | undefined;
      const res = await evalSourceUi(sid, {
        ...(opts.code ? { code: opts.code } : {}),
        ...(opts.event ? { event: opts.event } : {}),
        bookUrl: String(payload?.bookUrl ?? ''),
        bookName: String(r.detail?.title ?? ''),
        chapterUrl: chapterUrlForUi(),
      });
      for (const t of res.toasts ?? []) toast(t, 'info');
      if (res.browserUrl) {
        sourceUiOpen.value = { url: res.browserUrl, title: opts.title || '源界面' };
      } else if (!res.toasts?.length) {
        toast('源没有返回可显示的界面', 'warn');
      }
    } catch (e) {
      toast(`源界面打开失败：${String(e instanceof Error ? e.message : e)}`, 'warn');
    } finally {
      sourceUiBusy.value = false;
    }
  }

  /** 正文 iframe 报来的「源自绘按钮被点」：按 `type` 映射标题（未知类型缺省「源界面」） */
  function openSourceUiByType(click: string, type: string): void {
    void openSourceUi({ code: click, title: SOURCE_UI_TITLES[type] ?? '源界面' });
  }

  /** 关闭面板：只清状态（不废掉入口，再点同一枚按钮仍能重新打开） */
  function closeSourceUi(): void {
    sourceUiOpen.value = null;
  }

  return {
    sourceUiOpen,
    sourceUiBusy,
    openSourceUi,
    openSourceUiByType,
    closeSourceUi,
  };
}
