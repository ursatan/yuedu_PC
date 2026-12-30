/**
 * `#891` jar 播放链路回归锁：**库库音乐源（`csp_KuKuMusic`）能起播**。
 *
 * 2026-12-01 复测：服务端 `/api/run` 对有效曲目稳定返回直链（10 次连跑有效曲目全成功），
 * 用户看到的「解析媒体地址中」无法再复现，按偶发网络问题定性。这里只锁引擎层契约：
 *  ① `playerContent` 返回 `{parse:0,url}` 时 `play()` 必须原样给出可播放直链；
 *  ② `prepare()` 必须拿得到站点 key/name —— 否则日志退化成「站点「」」，
 *     平台网盘 cookie 也会被按「无站点」误注入（锁在 `apps/server/src/tvbox-cookies.test.ts`）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { EngineContext, UnifiedRequest } from '@yuedu/core';
import { TvBoxEngine, type JarRuntime } from './engine';

/** 真实的库库源形态：type=3、api=csp_KuKuMusic、jar 指向远程 spider.jar、**没有 ext** */
const KUKU_SITE = {
  key: 'tvbox:offegl',
  name: '🎵┃库库┃音乐',
  type: 3,
  api: 'csp_KuKuMusic',
  jar: 'http://118.89.172.248/offegl/tan2.php?jar=spider.jar',
};

/** 假侧车：记录 prepare 参数，call 直接回播放 JSON */
function fakeRuntime(playJson: string): { rt: JarRuntime; prepares: Array<Record<string, unknown>> } {
  const prepares: Array<Record<string, unknown>> = [];
  const rt: JarRuntime = {
    async prepare(site) {
      prepares.push({ ...site });
      return { jarPath: '/tmp/spider.jar', className: 'com.github.catvod.spider.KuKuMusic' };
    },
    async call(_className, method) {
      assert.equal(method, 'playerContent', '音乐源起播只应走 playerContent');
      return playJson;
    },
  };
  return { rt, prepares };
}

test('★ 库库音乐源：playerContent 直链 ⇒ play 返回可起播 url，且 prepare 带站点身份', async () => {
  const media = 'http://kw-er.kuwo.cn/abc/def/resource/30106/trackmedia/M500000bYDlc2XxKLs.mp3?bitrate$128';
  const { rt, prepares } = fakeRuntime(JSON.stringify({ parse: 0, url: media, header: '' }));
  const engine = new TvBoxEngine({ jarRuntime: rt });
  const compiled = engine.compile(KUKU_SITE);
  assert.ok(compiled.rule, '库库源应能编译');

  const payload = JSON.stringify({ flag: '酷我音乐', url: '228908' });
  const req: UnifiedRequest = {
    action: 'play',
    id: payload,
    extra: { flag: '酷我音乐', url: '228908' },
  };
  const ctx = { sourceId: KUKU_SITE.key } as unknown as EngineContext;

  const out = await engine.play(compiled.rule!, req, ctx);
  assert.equal(out.url, media, '起播地址必须原样透传');
  assert.equal(out.format, 'unknown');

  // `#891`：空站点名日志 / 平台 cookie 误注入的根因就是这里没带 key/name
  assert.equal(prepares.length, 1);
  assert.equal(prepares[0]!['key'], KUKU_SITE.key);
  assert.equal(prepares[0]!['name'], KUKU_SITE.name);
  assert.equal(prepares[0]!['api'], 'csp_KuKuMusic');
  assert.equal(prepares[0]!['ext'], undefined, '库库本来没有 ext，不应被改写');
});

test('库库音乐源：playerContent 说 parse>0 且没配外部解析 ⇒ 明确报错（不假装能播）', async () => {
  const { rt } = fakeRuntime(JSON.stringify({ parse: 1, url: 'https://v.qq.com/x/cover/x.html', header: '' }));
  const engine = new TvBoxEngine({ jarRuntime: rt });
  const compiled = engine.compile(KUKU_SITE);
  const ctx = { sourceId: KUKU_SITE.key } as unknown as EngineContext;

  await assert.rejects(
    () => engine.play(compiled.rule!, { action: 'play', id: JSON.stringify({ flag: 'f', url: 'u' }) }, ctx),
    // EngineError.message 是 `代码@动作`，人话在 detail 里 —— 锁「明确拒绝」这一点即可
    /RULE_PARSE@parse/,
  );
});

/**
 * `#941` B 站戏曲：`playerContent.url` 是 `proxy://do=bili&…`。
 * 引擎必须把它换成 server 的本地代理路由，并把源 id 带上（`/api/tvbox/jar-proxy` 靠它找回 jar）。
 */
test('★ #941 B 站戏曲：proxy:// 播放地址 → /api/tvbox/jar-proxy（带 sid）', async () => {
  const site = {
    key: 'tvbox:bilixiqu',
    name: '🅱哔哩┃戏曲🅱',
    type: 3,
    api: 'csp_KuKuMusic',
    jar: 'http://example.com/spider.jar',
  };
  const rt: JarRuntime = {
    async prepare() {
      return { jarPath: '/tmp/spider.jar', className: 'com.github.catvod.spider.Bili' };
    },
    async call() {
      return JSON.stringify({
        parse: 0,
        url: ['流畅 360P', 'proxy://do=bili&aid=17882189&cid=29193382&qn=16&type=mpd'],
      });
    },
  };
  const engine = new TvBoxEngine({ jarRuntime: rt });
  const compiled = engine.compile(site);
  const ctx = { sourceId: 'tvbox:bilixiqu' } as unknown as EngineContext;
  const out = await engine.play(
    compiled.rule!,
    { action: 'play', id: JSON.stringify({ flag: 'B站', url: '吕剧 小姑贤$17882189+29193382+16+流畅 360P' }) },
    ctx,
  );
  const u = new URL(out.url, 'http://localhost');
  assert.equal(u.pathname, '/api/tvbox/jar-proxy');
  assert.equal(u.searchParams.get('do'), 'bili');
  assert.equal(u.searchParams.get('sid'), 'tvbox:bilixiqu');
  assert.equal(u.searchParams.get('aid'), '17882189');
  assert.equal(out.format, 'unknown');
});
