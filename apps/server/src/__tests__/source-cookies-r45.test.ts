/**
 * R45：`createSourceCookies`（从 `app.ts` 搬出的源级 Cookie 组）的**行为**回归锁。
 *
 * 为什么搬出来就要配一条行为锁：这组逻辑原来只有「源码里只有一处 writeFileSync」这种
 * 间接保护（`cookie-seal-r35.test.ts` 锁的是 `sealJsonFile` 本身与读侧三形态）。
 * 搬成工厂之后可以直接给临时目录 + 假 hub 跑一遍，把三件最容易写坏的事钉住：
 *   ① 落盘必须是密文（`cf_clearance` 不许明文躺在磁盘上）；
 *   ② `Set-Cookie` 合并语义（同名覆盖 / `Max-Age=0` 删除 / 无 id 不动）；
 *   ③ 恢复必须在源注册之后、未注册的源跳过而不是抛。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openJsonFile } from '@yuedu/facade';
import { createSourceCookies } from '../source-cookies';

/** 假 CookieJar：`registered` 里没有的 id ⇒ `setSourceCookies` 返回 false（与 hub 同一分支） */
function makeHub(initial: Record<string, string> = {}, registered = new Set<string>()) {
  const jar = new Map(Object.entries(initial));
  return {
    jar,
    exportSourceCookies: () => Object.fromEntries(jar),
    getSourceCookies: (id: string) => jar.get(id) ?? '',
    setSourceCookies: (id: string, value: string) => {
      if (registered.size && !registered.has(id)) return false;
      jar.set(id, value);
      return true;
    },
    mergeSourceCookies: (id: string, map: Record<string, string>) => {
      const cur = new Map(
        String(jar.get(id) ?? '')
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean)
          .map((p) => [p.split('=')[0]!, p] as [string, string]),
      );
      for (const [k, v] of Object.entries(map)) cur.set(k, `${k}=${v}`);
      jar.set(id, [...cur.values()].join('; '));
      return true;
    },
  };
}

function withDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'yuedu-r45-cookies-'));
  process.env.YUEDU_DATA_DIR = dir; // `vaultKey()` 默认落在 `<DATA_DIR>/vault.key`
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('persist()：密文落盘（明文凭据不出现），且能解回同一份', () => {
  withDir((dir) => {
    const hub = makeHub({ s1: 'cf_clearance=abc123; sid=xyz' });
    const cookies = createSourceCookies({ hub, dataDir: dir });
    cookies.persist();

    const text = readFileSync(cookies.file, 'utf8');
    assert.ok(!text.includes('cf_clearance=abc123'), '明文凭据不许出现在磁盘上');
    const opened = openJsonFile<Record<string, string>>(text);
    assert.equal(opened.sealed, true, '必须是加密封套');
    assert.deepEqual(opened.data, { s1: 'cf_clearance=abc123; sid=xyz' });
  });
});

test('mergeSetCookie()：同名覆盖、Max-Age=0 删除、无源 id 不动', () => {
  withDir((dir) => {
    const hub = makeHub({ s1: 'a=1; b=2' });
    const cookies = createSourceCookies({ hub, dataDir: dir });

    cookies.mergeSetCookie('s1', ['b=3; Path=/', 'c=4']);
    assert.equal(hub.jar.get('s1'), 'a=1; b=3; c=4', '同名替换、其余保留');

    cookies.mergeSetCookie('s1', 'a=; Max-Age=0');
    assert.equal(hub.jar.get('s1'), 'b=3; c=4', '过期直接删');

    cookies.mergeSetCookie(undefined, 'x=1');
    assert.equal(hub.jar.get('s1'), 'b=3; c=4', '没有源 id ⇒ 不许写任何源');
  });
});

test('restore()：已注册的源灌回内存，未注册的跳过（不许抛）', () => {
  withDir((dir) => {
    const writer = createSourceCookies({ hub: makeHub({ s1: 'a=1', s2: 'b=2' }), dataDir: dir });
    writer.persist();

    const hub = makeHub({}, new Set(['s1']));
    const cookies = createSourceCookies({ hub, dataDir: dir });
    cookies.restore();
    assert.equal(hub.jar.get('s1'), 'a=1', '已注册源必须恢复');
    assert.equal(hub.jar.has('s2'), false, '未注册源跳过（源还没装载完时不许炸）');
  });
});

test('read()：解不开的信封 ⇒ 改名留档 .bad-*，按空登录态继续', () => {
  withDir((dir) => {
    const hub = makeHub();
    const cookies = createSourceCookies({ hub, dataDir: dir });
    // 信封结构对、密钥不对（换机 / vault.key 丢失）—— 正是 `#616` 要留痕的那条分支
    // `data` 必须是 `vault1:` 前缀 + 够长的 base64：长度够 ⇒ 走 GCM 校验 ⇒ 标签对不上 ⇒ failed
    writeFileSync(
      cookies.file,
      JSON.stringify({ vault: 1, alg: 'aes-256-gcm', data: `vault1:${Buffer.alloc(40, 7).toString('base64')}` }),
      'utf8',
    );

    assert.deepEqual(cookies.read(), {}, '解不开就按空登录态');
    const left = readdirSync(dir).filter((f) => f.startsWith('cookies.json.bad-'));
    assert.equal(left.length, 1, '原文件必须改名留档（否则下一次 persist 会直接覆盖掉取证机会）');
  });
});
