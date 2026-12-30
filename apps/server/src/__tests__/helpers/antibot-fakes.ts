/**
 * R45：`createAntibotPass` 的测试替身（`nav-url-731` / `script-rawtext-783` 共用）。
 *
 * 为什么替身而不是真浏览器：这两条锁断言的是**调用形状**（几次取页、每次带不带 `rawText`、
 * 交给会话的 URL 是不是归一化后的纯 URL）。真跑有头 Chromium 既慢又依赖本机 Chrome，
 * 而且在 CI 里根本不可用 —— 把「浏览器」和「退避等待」做成可替换点之后，判据变成可执行断言，
 * 不再是「读 app.ts 源码做正则匹配」（那种锁一搬文件就假红）。
 */
import { createAntibotPass, type AntibotBrowserDeps, type AntibotPassDeps, type AntibotPassHandle } from '../../antibot-pass';

export interface AntibotFakeLog {
  /** 会话拉起：key + 传入的选项（`opts.url` 是归一化后的导航地址） */
  acquires: Array<{ key: string; opts: Record<string, unknown> }>;
  /** 取页：url + 传入的选项（`rawText` / `preferVisible` …） */
  renders: Array<{ url: string; opts: Record<string, unknown> }>;
  /** 开验证窗 */
  opened: Array<{ sourceId?: string; url?: string }>;
  /** Cookie 回收合并 */
  merged: Array<{ sourceId: string; map: Record<string, string> }>;
  /** 标记清关的 URL */
  cleared: string[];
}

export interface AntibotFakeOptions {
  /** 每次取页返回的 HTML（函数形态可按第 n 次返回不同内容） */
  html?: string | ((n: number) => string);
  /** `hub.isClearedFor` 的返回值（决定 warm 快路径与「已清关不弹窗」分支） */
  cleared?: boolean;
}

export function makeAntibotFake(options: AntibotFakeOptions = {}): {
  log: AntibotFakeLog;
  deps: AntibotPassDeps;
  pass: AntibotPassHandle;
} {
  const log: AntibotFakeLog = { acquires: [], renders: [], opened: [], merged: [], cleared: [] };
  let calls = 0;

  const browser: AntibotBrowserDeps = {
    async acquire(key, opts) {
      log.acquires.push({ key, opts: (opts ?? {}) as Record<string, unknown> });
      return { session: {} as never, reused: false };
    },
    async closeBlankTabs() {},
    async getSession() {
      return null;
    },
    async moveWindowOffscreen() {
      return true;
    },
    async readCookiesViaCdp() {
      return [];
    },
    async render(url, opts) {
      calls += 1;
      log.renders.push({ url, opts: (opts ?? {}) as Record<string, unknown> });
      if (typeof options.html === 'function') return options.html(calls);
      return options.html ?? '';
    },
    sessionKeyOf: (id) => `src:${String(id ?? '')}`,
    touchSession() {},
  };

  const hub = {
    isClearedFor: () => options.cleared === true,
    markCleared: (url: string) => void log.cleared.push(url),
    sources: new Map(),
    mergeSourceCookies: (sourceId: string, map: Record<string, string>) => void log.merged.push({ sourceId, map }),
  };

  const deps: AntibotPassDeps = {
    hub: hub as unknown as AntibotPassDeps['hub'],
    persistSourceCookies: () => {},
    lastClientOf: new Map(),
    lastOpenedVerify: new Map(),
    verificationFingerprint: async () => ({}),
    browser,
    openVerify: (async (opts: { sourceId: string; url: string }) => {
      log.opened.push({ sourceId: opts.sourceId, url: opts.url });
      return { id: 'v1', url: opts.url, phase: 'waiting' };
    }) as never,
    // 真等 7.5s 没有意义：本文件断言的是「第几次取页、带什么选项」，不是退避时长
    sleep: async () => {},
  };

  return { log, deps, pass: createAntibotPass(deps) };
}
