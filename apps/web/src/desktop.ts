/**
 * `#209` 桌面端（Electron 外壳）能力桥。
 *
 * ## 三层各自的职责（照 `porting-roadmap.md` §1 的架构事实）
 * · **主进程**（`apps/desktop/main.js`）：托盘 / 全局快捷键 / 读本地文件 / 注册表 / 开机自启；
 * · **preload**（`apps/desktop/preload.js`）：把上面那些收成白名单，挂到 `window.yuedu`；
 * · **本文件**：界面侧的唯一出口 —— 浏览器里 `window.yuedu` 不存在 ⇒ 全部降级为「不支持」。
 *
 * ## 两条纪律
 * ① **能藏就藏**：浏览器下整个「桌面端」设置分区都不渲染（`isDesktop()`）。
 *    给一堆点了没反应的按钮 = `#298c` 那类「能点但不能用」的缺陷；
 * ② **不猜能力**：文件关联 / 开机自启是否可用**由主进程报**（`supported`），
 *    界面不按「是不是打包版」自己推断 —— 推断出来的口径迟早和真实情况不一致。
 *
 * ## 双击打开为什么不在这里读文件
 * 渲染进程**没有**本地文件系统权限（`contextIsolation: true`），文件字节是主进程读好送过来的。
 * 而**入库主键必须由前端算**（`#202` 不变量 ①）⇒ 前端收到的必须是「文件名 + 字节」，
 * 用完 `utils/local-book-key.ts` 与书架导入**同一条式子**算 key，再走同一个上传函数。
 */
import { useReaderStore } from './stores/reader';
import { useReadAloudStore } from './stores/read-aloud';
import { importLocalBookFile } from './user-data';
import { localBookUrlOf } from './utils/local-book-key';
import { encodeItemKey } from './utils/user-map';
// `#347` 深链统一派发器（处理逻辑在 ReaderOverlay.onLegadoUrl，本文件只投递）
import { dispatchSchemeImport } from './utils/scheme-import';
// `D7` 桌面歌词状态上报（独立纯逻辑模块：换章后句数相同也要重绘，见文件头注）
import { startLyricsPublisher, type DesktopLyricsPayload } from './utils/desktop-lyrics';
import { toast } from './toast';
import router from './router';

/* ------------------------------------------------------------------ *
 * 与主进程的约定（字段名两边必须一致；改了这里要同步 preload.js/main.js）
 * ------------------------------------------------------------------ */

export interface DesktopPrefs {
  closeToTray: boolean;
  minimizeToTray: boolean;
  shortcutEnabled: boolean;
  shortcut: string;
  trayHintShown: boolean;
  /* ---- 桌面朗读歌词（仅 Electron；Web 端不读取这些字段） ---- */
  lyricsEnabled: boolean;
  lyricsFontSize: number;
  lyricsTextColor: string;
  lyricsReadColor: string;
  lyricsBgOpacity: number;
  lyricsShowNeighbors: boolean;
  lyricsX: number | null;
  lyricsY: number | null;
  /* ---- B18 小窗两档几何（只记录对应档位；不暴露给设置页） ---- */
  smallX?: number | null;
  smallY?: number | null;
  smallW?: number | null;
  smallH?: number | null;
  miniX?: number | null;
  miniY?: number | null;
  miniW?: number | null;
  miniH?: number | null;
}

/** B18 小窗模式的两档：常规 420×320 / 迷你 240×180 */
export type DesktopSmallTier = 'regular' | 'mini';

/** B18 小窗运行态（由主进程回报；`small`/`tier` **不持久化**，重启回正常窗） */
export interface DesktopSmallState {
  ok: boolean;
  available?: boolean;
  small: boolean;
  tier: DesktopSmallTier;
  width: number | null;
  height: number | null;
  /** 当前档位的标准尺寸 */
  tierWidth: number;
  tierHeight: number;
  /** 两档标准尺寸（UI 文案用） */
  smallWidth: number;
  smallHeight: number;
  miniWidth: number;
  miniHeight: number;
  normalMinWidth: number;
  normalMinHeight: number;
  reason?: string;
}

export interface DesktopShortcutState {
  accelerator: string;
  enabled: boolean;
  /** `globalShortcut.register()` 的返回值 */
  ok: boolean;
  /** `globalShortcut.isRegistered()` 的**独立复核** —— 与 `ok` 不一致时说明系统行为异常 */
  held: boolean;
  reason: string;
}

export interface DesktopStatus {
  prefs: DesktopPrefs;
  prefsWarnings: string[];
  prefsFile: string;
  tray: { ok: boolean; reason?: string; icon?: string };
  shortcut: DesktopShortcutState;
  autoLaunch: { supported: boolean; openAtLogin: boolean; exePath?: string; reason?: string };
  fileAssoc: { supported: boolean; registered: boolean | null; exePath?: string; command?: string | null; progIds?: string[]; reason?: string };
  /** `#347` 导入链接协议（`yuedu://` / `legado://`）注册状态（逐 scheme 明细在 `schemes`） */
  protocolAssoc: { supported: boolean; registered: boolean | null; exePath?: string; reason?: string; schemes?: { scheme: string; hasUrlProtocol: boolean; command: string | null; registered: boolean }[] };
  singleInstance: { allowedMulti: boolean; lost: boolean };
  /** B18 小窗模式运行态 */
  small: DesktopSmallState;
  paths: { exe: string; portableExe: string | null; userData: string | null; repoRoot: string };
  versions: { electron?: string; chrome?: string; node: string };
}

/** 主进程读好的一个本地书文件（`data` 经结构化克隆过来是 `Uint8Array`） */
export interface ShellOpenFile {
  ok: true;
  name: string;
  path: string;
  bytes: number;
  data: Uint8Array | ArrayBuffer;
}

/** 桌面歌词窗需要的朗读状态（字段与 `apps/desktop/desktop-lib.normalizeLyricsState` 对齐） */
export type DesktopLyricsState = DesktopLyricsPayload;

export interface DesktopOpResult {
  ok: boolean;
  supported?: boolean;
  error?: string;
  [k: string]: unknown;
}

/** 单条注册表操作的结果（失败时 `detail` 是 `reg.exe` 的原话，直接给用户看） */
export interface FileAssocOp {
  op: string;
  key: string;
  name: string | null;
  ok: boolean;
  code: number;
  detail: string;
}

export interface FileAssocOpResult extends DesktopOpResult {
  enabled?: boolean;
  exePath?: string;
  total?: number;
  done?: number;
  failed?: number;
  results?: FileAssocOp[];
}

export interface AutoLaunchOpResult extends DesktopOpResult {
  openAtLogin?: boolean;
  exePath?: string;
  reason?: string;
}

interface YueduBridge {
  isDesktop: true;
  login(sourceId: string, url: string, bookSourceUrl?: string): Promise<{ ok: boolean; cookie?: string; error?: string }>;
  ensureServer(): Promise<{ ok: boolean }>;
  rendererReady(): void;
  desktopStatus(): Promise<DesktopStatus>;
  getDesktopPrefs(): Promise<{ prefs: DesktopPrefs; warnings: string[]; file: string }>;
  setDesktopPrefs(patch: Partial<DesktopPrefs>): Promise<{ ok: boolean; error?: string; prefs: DesktopPrefs; warnings: string[]; shortcut: DesktopShortcutState }>;
  openLocalBook(): Promise<{ ok: boolean; sent?: number; canceled?: boolean; failed?: { name: string; error: string }[]; error?: string }>;
  setFileAssoc(enable: boolean): Promise<FileAssocOpResult>;
  setProtocolAssoc(enable: boolean): Promise<FileAssocOpResult>;
  getProtocolAssoc(): Promise<{ supported: boolean; registered: boolean | null; reason?: string; exePath?: string; schemes?: { scheme: string; hasUrlProtocol: boolean; command: string | null; registered: boolean }[] }>;
  setAutoLaunch(enable: boolean): Promise<AutoLaunchOpResult>;
  toggleWindow(visible: boolean): Promise<{ ok: boolean; visible: boolean }>;
  /** `D4` F11 全屏：切换主窗口全屏并回报生效值 */
  toggleFullscreen(): Promise<{ ok: boolean; fullscreen?: boolean; error?: string }>;
  /* ---- B18 小窗模式 ---- */
  getSmallState(): Promise<DesktopSmallState>;
  toggleSmall(mode?: boolean): Promise<DesktopSmallState>;
  setSmallTier(tier: DesktopSmallTier): Promise<DesktopSmallState>;
  onSmallState(cb: (state: DesktopSmallState) => void): () => void;
  /* ---- 桌面朗读歌词（仅 Electron；浏览器里没有这组方法） ---- */
  lyricsState(state: DesktopLyricsState): void;
  onLyricsCommand(cb: (cmd: 'prev' | 'toggle' | 'next') => void): () => void;
  onLyricsEnabled(cb: (enabled: boolean) => void): () => void;
  onOpenFiles(cb: (files: ShellOpenFile[]) => void): () => void;
  onSchemeUrl(cb: (url: string) => void): () => void;
  onNavigate(cb: (path: string) => void): () => void;
}

declare global {
  interface Window {
    yuedu?: YueduBridge;
  }
}

/* ------------------------------------------------------------------ *
 * 桥的取用
 * ------------------------------------------------------------------ */

/** 是否跑在桌面端外壳里（浏览器里为 `false` ⇒ 界面据此隐藏整个桌面端分区） */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && window.yuedu?.isDesktop === true;
}

/** 拿桥；非桌面端返回 `null`（调用方必须先 `isDesktop()` 判断，不要硬编 `window.yuedu!`） */
function bridge(): YueduBridge | null {
  return typeof window !== 'undefined' && window.yuedu?.isDesktop === true ? window.yuedu : null;
}

export const getDesktopStatus = (): Promise<DesktopStatus> | null => bridge()?.desktopStatus() ?? null;
export const getDesktopPrefs = () => bridge()?.getDesktopPrefs() ?? null;
export const setDesktopPrefs = (patch: Partial<DesktopPrefs>) => bridge()?.setDesktopPrefs(patch) ?? null;
export const openLocalBookDialog = () => bridge()?.openLocalBook() ?? null;
export const setFileAssoc = (on: boolean): Promise<FileAssocOpResult> | null => bridge()?.setFileAssoc(on) ?? null;
/** `#347` 导入链接协议注册（`yuedu://` / `legado://`） */
export const setProtocolAssoc = (on: boolean): Promise<FileAssocOpResult> | null => bridge()?.setProtocolAssoc(on) ?? null;
export const getProtocolAssoc = () => bridge()?.getProtocolAssoc() ?? null;
export const setAutoLaunch = (on: boolean): Promise<AutoLaunchOpResult> | null => bridge()?.setAutoLaunch(on) ?? null;
export const toggleMainWindow = (visible: boolean) => bridge()?.toggleWindow(visible) ?? null;

/* ---- B18 小窗模式（仅 Electron；Web 端走 Document PiP / 页内浮条） ---- */
export const getSmallState = (): Promise<DesktopSmallState> | null => bridge()?.getSmallState() ?? null;
/** `mode` 省略 = 切换；true=进入小窗·常规；false=退出小窗 */
export const toggleSmallMode = (mode?: boolean): Promise<DesktopSmallState> | null =>
  bridge()?.toggleSmall(mode) ?? null;
/** 小窗内两档切换：regular（420×320） ⇄ mini（240×180） */
export const setSmallWindowTier = (tier: DesktopSmallTier): Promise<DesktopSmallState> | null =>
  bridge()?.setSmallTier(tier) ?? null;
/** 主进程几何操作后广播（点窗口 X 退出小窗也走这里）；浏览器里返回空退订 */
export const onSmallStateChange = (cb: (state: DesktopSmallState) => void): (() => void) =>
  bridge()?.onSmallState(cb) ?? (() => {});

/**
 * `D4` F11 全屏切换。
 *
 * 桌面端走主进程的 `BrowserWindow#setFullScreen`（能盖住标题栏/任务栏，与系统全屏一致）；
 * **非桌面 Web 端**没有桥 ⇒ 回退到浏览器 Fullscreen API（在 iframe/不支持时静默失败，不抛给调用方）。
 * 返回切换后的「是否全屏」仅作参考，调用方不必依赖（桌面端以主进程实时值为准）。
 */
export async function toggleFullscreen(): Promise<boolean> {
  const b = bridge();
  if (b) {
    try {
      const r = await b.toggleFullscreen();
      return r.ok !== false && r.fullscreen === true;
    } catch {
      return false;
    }
  }
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return false;
    }
    await document.documentElement.requestFullscreen();
    return true;
  } catch {
    // 浏览器拒绝（无用户手势 / iframe 权限 / 不支持）⇒ 不打扰用户
    return false;
  }
}

/**
 * 歌词窗点了「关闭」⇒ 主进程把开关落盘为 false 并回报。
 * 设置页据此同步勾选框（否则页面开着时仍显示「开」，用户以为还能弹出来）。
 * 浏览器里没有桥 ⇒ 返回空退订函数，调用方不用判空。
 */
export const onLyricsEnabledChange = (cb: (enabled: boolean) => void): (() => void) =>
  bridge()?.onLyricsEnabled(cb) ?? (() => {});

/* ------------------------------------------------------------------ *
 * 「双击打开」→ 导入 → 阅读
 * ------------------------------------------------------------------ */

/**
 * 把一个已读好的文件导入并打开。
 *
 * 与书架「导入本地书」按钮的差别**只有一处**：这里没有编码选择（走服务端自动探测）。
 * ★ 这是**有代价**的：无 BOM 的 GBK 与 Big5 存在互相误判可能（`#234`）——
 *   认错就是整本乱码且不报错。所以探测失败/乱码时，界面要给出「改用书架导入并手动选编码」的出路
 *   （见下面的提示文案），而不是让用户以为「这本书就是坏的」。
 */
async function importAndOpen(file: ShellOpenFile): Promise<{ url: string; label: string }> {
  const bytes = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data as ArrayBuffer);
  /**
   * `File` 要的是 `BlobPart`，而 TS 把 `Uint8Array` 的 buffer 类型放宽成 `ArrayBufferLike`
   * （可能是 `SharedArrayBuffer`）⇒ 直接传会报 TS2322。
   * 这里用一次**有依据的**断言而不是 `new Uint8Array(bytes)` 再拷一份：
   * 字节经 Electron 的 IPC（结构化克隆）过来，**必定是渲染进程自己新拥有的非共享 ArrayBuffer**
   * —— 而本地书可以有上百 MB，为了躲类型报错再整份拷一遍是实打实的浪费。
   */
  const blobPart = bytes as unknown as ArrayBufferView<ArrayBuffer>;
  const domFile = new File([blobPart], file.name, { type: 'application/octet-stream' });
  const url = localBookUrlOf(file.name);
  const r = await importLocalBookFile(domFile, url);
  return { url, label: `${r.book.name || file.name} · ${r.chapterCount} 章${r.summary?.tocRuleName ? `（${r.summary.tocRuleName}）` : ''}` };
}

/** 收到主进程送来的文件（双击 txt/epub、托盘菜单「打开本地书籍」，两者同一条路） */
export async function handleShellOpenFiles(files: ShellOpenFile[]): Promise<void> {
  if (!files?.length) return;
  const reader = useReaderStore();
  const ok: string[] = [];
  const bad: string[] = [];
  const urls: string[] = [];
  for (const f of files) {
    try {
      const r = await importAndOpen(f);
      ok.push(r.label);
      urls.push(r.url);
    } catch (e) {
      bad.push(`${f.name}：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  // 导入是**服务端落库**，本地缓存要重新对齐（与书架导入后做的是同一件事）
  try {
    await reader.hydrateShelf();
  } catch (e) {
    console.warn('[desktop] 导入后对齐书架失败：', e);
  }
  if (bad.length) toast(`有 ${bad.length} 个文件没能导入：${bad.join('；')}`, 'warn', 12000);
  if (!ok.length) return;
  toast(`已导入 ${ok.length} 本本地书：${ok.join('；')}`, 'info', 10000);

  // 双击的语义是「打开它」⇒ 导入成功后直接续读第一本（与书架点封面的行为一致）
  const first = urls[0];
  const book = reader.bookShelf.find((b) => b.key && encodeItemKey(b.key) === first);
  if (book) {
    await reader.openShelfBook(book, { read: true });
  } else {
    // 防空转：要说清「导入成功但没找到它」，而不是静默什么也不发生
    toast('导入成功，但书架里暂时没找到这本书（去书架页刷新看看）', 'warn', 10000);
  }
}

/** 界面上的「打开本地书籍（txt / epub）…」按钮 → 走主进程的文件对话框 */
export async function pickAndOpenLocalBook(): Promise<void> {
  const b = bridge();
  if (!b) return;
  const r = await b.openLocalBook();
  if (!r || r.canceled) return;
  if (!r.ok) {
    toast(`打开失败：${r.error || '未知原因'}`, 'warn', 10000);
    return;
  }
  if (r.failed?.length) toast(`有 ${r.failed.length} 个文件打不开：${r.failed.map((f) => `${f.name}（${f.error}）`).join('；')}`, 'warn', 12000);
}

/* ------------------------------------------------------------------ *
 * 桌面朗读歌词：把**现有**朗读 store 的状态上报，不另造播放器
 * ------------------------------------------------------------------ */

/**
 * 只做三件事：① 把 `index` / `innerPos` / 前后句 / 播放态发给主进程；
 * ② 接歌词窗的上一句/播放暂停/下一句命令；③ 40ms 节流（与参照项目一致）。
 *
 * 这里**不创建窗口、不做 UI**：歌词窗是 `apps/desktop/lyrics.html` 的独立 BrowserWindow，
 * 浏览器里 `bridge()` 为 null ⇒ 整段不会执行，Web 端不出现任何入口。
 */
function initLyricsPublisher(b: YueduBridge): void {
  const al = useReadAloudStore();
  // 依赖含「当前句前后文本」⇒ 换章后句数相同也会重绘（纯逻辑与单测在 utils/desktop-lyrics.ts）
  startLyricsPublisher(
    () => ({ state: al.state, index: al.index, innerPos: al.innerPos, sentences: al.sentences }),
    (p) => b.lyricsState(p),
  );

  b.onLyricsCommand((cmd) => {
    if (cmd === 'prev') al.prevParagraph();
    else if (cmd === 'next') al.nextParagraph();
    else if (cmd === 'toggle') {
      if (al.state === 'playing') al.pause();
      else al.resume();
    }
  });
}

/* ------------------------------------------------------------------ *
 * 启动时接线
 * ------------------------------------------------------------------ */

let inited = false;

/**
 * 在应用挂载**之后**调用（要用 pinia / router）。
 *
 * ★ 顺序很关键：**先挂监听、再通知主进程就绪**（`rendererReady()`）——
 *   反过来的话主进程可能在我们还没监听时就把文件发出去，那批双击就被丢了。
 */
export function initDesktopBridge(): void {
  const b = bridge();
  if (!b || inited) return;
  inited = true;

  b.onOpenFiles((files) => {
    void handleShellOpenFiles(files).catch((e) => {
      console.error('[desktop] 处理双击打开失败：', e);
      toast(`打开本地书失败：${e instanceof Error ? e.message : String(e)}`, 'warn', 12000);
    });
  });

  /**
   * `#347` 点导入链接唤起（`yuedu://` / `legado://`）⇒ 投递到统一派发器。
   * ★ 不在本文件判型/开对话框 —— 处理逻辑只有一份（`ReaderOverlay.onLegadoUrl`），
   *   由 `dispatchSchemeImport` 桥接（见 `utils/scheme-import.ts` 顶部注释）。
   */
  b.onSchemeUrl((url) => dispatchSchemeImport(url));

  // 托盘菜单「桌面端设置…」
  b.onNavigate((p) => { void router.push(p); });

  // 桌面朗读歌词：只上报既有朗读状态，不新建播放器/窗口
  initLyricsPublisher(b);

  b.rendererReady();
}
