/**
 * `#376` **LIVE 媒体观察桥**的回归锁 —— 与 `html-net-bridge.test.ts` 同款：直接
 * **执行**壳层生成的那段脚本（最小假 DOM / 假 MutationObserver / 假 parent），
 * 断言行为，不是看字符串。
 *
 * ## 缺陷背景（用户报障：苹果MCS「嗅探只嗅到一集、页内切集不跟随」）
 * `navSniffMedia` 对**静态 HTML 快照**跑提取 —— 站点脚本页内切集（换 `<video src>` /
 * 换 iframe 播放页）后快照不变 ⇒ 嗅探停在进页那一条。沙箱 opaque origin 父页读不到
 * 内部 DOM ⇒ 内容侧观察 + `postMessage {yueduLiveMedia:{items,cur}}`。
 *
 * ## 判据一致性
 * 桥内两个正则由父页按 core `media-shape` 的 `MEDIA_EXT_RE` / `MEDIA_HINT_RE` 的
 * `.source` 注入 —— 本测试直接用真实导出值构造桥，另断言桥文本里确实嵌了它们
 * （防「参数没接上、正则落空」的静默退化）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildLiveMediaBridge } from '../src/utils/html-shell';
import { MEDIA_EXT_RE, MEDIA_HINT_RE, likeMediaUrl } from '@yuedu/core/media-shape';

interface Msg { yueduLiveMedia?: { items: { u: string }[]; cur: string } }

/** 最小假媒体元素（runBridge 内部包上桥要用的 getAttribute/querySelector） */
interface FakeEl {
  tagName: string;
  src?: string;
  currentSrc?: string;
  sourceChild?: { src?: string };
}

function mkEl(tagName: string, src = '', extra: Partial<FakeEl> = {}): FakeEl {
  return { tagName, src, ...extra };
}

/** 假环境里跑桥脚本：可手动改 DOM 后 flush 节流，观察发出的 postMessage */
function runBridge(opts: { baseURI?: string; elems?: FakeEl[] } = {}) {
  const msgs: Msg[] = [];
  const state = { elems: opts.elems ?? [] };
  const baseURI = opts.baseURI ?? '';
  // 桥的 grab() 用 getAttribute('src') / currentSrc / querySelector('source') —— 假元素必须都有
  const wrap = (e: FakeEl) => ({
    tagName: e.tagName,
    currentSrc: e.currentSrc,
    getAttribute: (n: string) => (n === 'src' ? e.src ?? '' : ''),
    querySelector: (sel: string) =>
      sel === 'source' && e.sourceChild
        ? { getAttribute: (n: string) => (n === 'src' ? e.sourceChild?.src ?? '' : '') }
        : null,
  });
  const match = (sel: string, list: FakeEl[]) =>
    list.filter((e) => sel.split(',').some((s) => e.tagName === s.trim())).map(wrap);
  const document = {
    baseURI,
    documentElement: {},
    querySelectorAll: (sel: string) => match(sel, state.elems),
    querySelector: (sel: string) => match(sel, state.elems)[0],
    addEventListener: () => {},
  };
  const observers: { cb: () => void }[] = [];
  class MutationObserver {
    constructor(cb: () => void) {
      observers.push({ cb });
    }
    observe() {}
    disconnect() {}
  }
  // 节流 setTimeout 不真等：收集起来由 flush() 手动执行（kick → 300ms → scan 的真实时序）
  const pending: (() => void)[] = [];
  const setTimeoutFake = (fn: () => void) => {
    pending.push(fn);
    return pending.length;
  };
  const setIntervalFake = () => ({ unref: () => {} });
  const parent = { postMessage: (m: Msg) => msgs.push(m) };
  // eslint-disable-next-line no-new-func
  const fn = new Function(
    'window', 'document', 'parent', 'MutationObserver', 'URL', 'setTimeout', 'clearTimeout', 'setInterval',
    buildLiveMediaBridge(MEDIA_EXT_RE.source, MEDIA_HINT_RE.source),
  );
  fn({ addEventListener: () => {} }, document, parent, MutationObserver, URL, setTimeoutFake, () => {}, setIntervalFake);
  /** MutationObserver 回调 → 300ms 节流 flush（桥真实时序：kick → scan） */
  const kick = () => observers.forEach((o) => o.cb());
  const flush = () => {
    while (pending.length) pending.shift()!();
  };
  return {
    msgs,
    kick,
    flush,
    /** 改 DOM：全量替换媒体元素集合（模拟站点切集/换线路） */
    set(elems: FakeEl[]) {
      state.elems = elems;
    },
  };
}

test('LIVE 桥 · 首扫收集媒体元素并报文：cur = 第一个 video/audio 的实际挂载地址', () => {
  const b = runBridge({
    baseURI: 'https://v.com/p/',
    elems: [
      mkEl('iframe', 'https://v.com/play.m3u8?n=1'),
      mkEl('video', '', { currentSrc: 'https://cdn.com/ep1.m3u8' }),
      mkEl('source', 'https://cdn.com/ep0.mp4'),
    ],
  });
  assert.equal(b.msgs.length, 1, '首扫有候选就该发一次');
  const m = b.msgs[0]!.yueduLiveMedia!;
  assert.equal(m.cur, 'https://cdn.com/ep1.m3u8');
  assert.deepEqual(m.items.map((x) => x.u), [
    'https://v.com/play.m3u8?n=1',
    'https://cdn.com/ep1.m3u8',
    'https://cdn.com/ep0.mp4',
  ]);
});

test('LIVE 桥 · /api/proxy 改写过的 src 还原为原始直链（RES 桥先改写的形态）', () => {
  const raw = 'https://cdn.com/ep2.m3u8';
  // 真机形态（探针实证）：RES 桥写回**绝对** proxy 地址；首扫由该改写触发的 mutation 驱动
  const absProxied = 'http://127.0.0.1:3415/api/proxy?u=' + encodeURIComponent(raw) + '&sid=sid1';
  const b = runBridge({ baseURI: 'https://v.com/p/', elems: [mkEl('video', absProxied)] });
  assert.equal(b.msgs.length, 1);
  assert.equal(b.msgs[0]!.yueduLiveMedia!.cur, raw, '绝对 proxy 地址必须还原（旧正则只认相对形态 ⇒ items 恒空）');
  assert.deepEqual(b.msgs[0]!.yueduLiveMedia!.items.map((x) => x.u), [raw], '还原后才像媒体 ⇒ 收进 items');
  // 相对形态（历史兼容）
  const relProxied = '/api/proxy?u=' + encodeURIComponent('https://cdn.com/ep9.mp4');
  const b2 = runBridge({ baseURI: 'https://v.com/p/', elems: [mkEl('video', relProxied)] });
  assert.equal(b2.msgs[0]!.yueduLiveMedia!.cur, 'https://cdn.com/ep9.mp4');
});

test('LIVE 桥 · 非媒体 URL 不收；相对 URL 按 baseURI 绝对化', () => {
  const b = runBridge({
    baseURI: 'https://v.com/p/',
    elems: [mkEl('iframe', 'https://v.com/static/player.js'), mkEl('video', '/v/ep1.m3u8')],
  });
  assert.equal(b.msgs.length, 1);
  const m = b.msgs[0]!.yueduLiveMedia!;
  assert.deepEqual(m.items.map((x) => x.u), ['https://v.com/v/ep1.m3u8'], 'player.js 不像媒体 ⇒ 不收');
  assert.equal(m.cur, 'https://v.com/v/ep1.m3u8');
});

test('LIVE 桥 · 页内切集跟随：src 换了 ⇒ 累积去重 + cur 更新；无变化不再发', () => {
  const b = runBridge({ baseURI: 'https://v.com/p/', elems: [mkEl('video', 'https://cdn.com/ep1.m3u8')] });
  assert.equal(b.msgs.length, 1);
  assert.equal(b.msgs[0]!.yueduLiveMedia!.cur, 'https://cdn.com/ep1.m3u8');
  // 站点脚本切到第 2 集
  b.set([mkEl('video', 'https://cdn.com/ep2.m3u8')]);
  b.kick();
  b.flush();
  assert.equal(b.msgs.length, 2, '变化才发第二条');
  const m2 = b.msgs[1]!.yueduLiveMedia!;
  assert.deepEqual(m2.items.map((x) => x.u), ['https://cdn.com/ep1.m3u8', 'https://cdn.com/ep2.m3u8'], '旧集保留（累积）');
  assert.equal(m2.cur, 'https://cdn.com/ep2.m3u8', '切集后 cur 跟随');
  // 再 flush（无变化）⇒ 不重复发
  b.flush();
  assert.equal(b.msgs.length, 2);
});

test('LIVE 桥 · 页内没有媒体 ⇒ 不发报文', () => {
  const b = runBridge({ baseURI: 'https://v.com/p/', elems: [mkEl('iframe', 'https://v.com/about.html')] });
  assert.equal(b.msgs.length, 0);
});

test('LIVE 桥 · video 无 currentSrc/无 src 时退到子 <source> 的 src', () => {
  const b = runBridge({
    baseURI: 'https://v.com/p/',
    elems: [mkEl('video', '', { sourceChild: { src: 'https://cdn.com/ep3.mp4' } })],
  });
  assert.equal(b.msgs.length, 1);
  assert.equal(b.msgs[0]!.yueduLiveMedia!.cur, 'https://cdn.com/ep3.mp4');
});

test('LIVE 桥 · 判据与 core media-shape 唯一实现一致（source 已嵌入桥文本）', () => {
  const text = buildLiveMediaBridge(MEDIA_EXT_RE.source, MEDIA_HINT_RE.source);
  assert.ok(text.includes(JSON.stringify(MEDIA_EXT_RE.source)), '扩展名判据必须来自 media-shape（唯一实现）');
  assert.ok(text.includes(JSON.stringify(MEDIA_HINT_RE.source)), '路径提示判据必须来自 media-shape（唯一实现）');
  // 桥内 like() 的胶水组合 == likeMediaUrl（同输入同输出）
  const samples = [
    'https://a/x.m3u8',
    'https://a/x.mp4?token=1',
    'https://a/jx/m3u8/?url=x',
    'https://a/player.js',
    'https://a/cover.jpg',
    'https://a/video/list',
  ];
  for (const s of samples) {
    assert.equal(MEDIA_EXT_RE.test(s) || MEDIA_HINT_RE.test(s), likeMediaUrl(s), '胶水组合必须与 likeMediaUrl 一致: ' + s);
  }
});

test('LIVE 桥 · 脚本纪律：无反引号、无字面 script 闭合标签', () => {
  const text = buildLiveMediaBridge(MEDIA_EXT_RE.source, MEDIA_HINT_RE.source);
  assert.ok(!text.includes('`'), 'srcdoc 拼接纪律');
  assert.ok(!text.includes('</scr' + 'ipt>'), '字面闭合标签会切断 SFC/HTML');
});
