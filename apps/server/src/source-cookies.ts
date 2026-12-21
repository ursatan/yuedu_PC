/**
 * 源级 Cookie 的**加密落盘 / 回收合并 / 启动恢复**（R45 从 `app.ts` 原样搬出）。
 *
 * 为什么单独一个文件：这组逻辑有 9 个读写点曾散在各端点（`#616` 之前每处自己
 * `writeFileSync(COOKIES_FILE, JSON.stringify(...))`），现在统一收口到这里的三个方法；
 * 把它们留在 `app.ts` 里就只能靠「记得别处别写」来维持，搬出来之后「唯一写入口」是结构性的。
 *
 * 依赖只有两个：`hub`（CookieJar 的真源）与 `dataDir`（文件位置）。没有任何 HTTP / 渲染依赖，
 * 所以可以单独用临时目录做行为断言（见 `__tests__/source-cookies-r45.test.ts`）。
 */
import path from 'node:path';
import fs from 'node:fs';
import { openJsonFile, sealJsonFile, type EngineHub } from '@yuedu/facade';

export interface SourceCookiesDeps {
  hub: Pick<EngineHub, 'exportSourceCookies' | 'getSourceCookies' | 'setSourceCookies' | 'mergeSourceCookies'>;
  /** 运行期数据目录（`YUEDU_DATA_DIR` 解析结果） */
  dataDir: string;
  /** 覆盖文件位置（默认 `YUEDU_COOKIES_FILE` 或 `<dataDir>/cookies.json`） */
  cookiesFile?: string;
}

export interface SourceCookiesHandle {
  /** 落盘文件（`YUEDU_COOKIES_FILE` 可覆盖；批处理子进程要把同一个值传下去） */
  file: string;
  /** 把当前内存态整体加密落盘（**唯一写入口**） */
  persist(): void;
  /** 把响应的 `Set-Cookie` 合并进源 Cookie 串（同名覆盖、`Max-Age=0` 删除） */
  mergeSetCookie(sid: string | undefined, setCookie: unknown): void;
  /** 读盘（兼容旧明文：就地加密回写一次；解不开 ⇒ 改名留档并返回空） */
  read(): Record<string, string>;
  /** 启动恢复：必须在源注册之后调用（否则 `setSourceCookies` 静默失败） */
  restore(): void;
}

/**
 * `#616` **Cookie 落盘加密**：`cookies.json` 里是 `cf_clearance` / 登录 session，
 * 价值等同密码，明文落盘等于「把钥匙放在门垫下」（备份/分享/目录拷贝一次就漏）。
 *
 * 兼容：读到**旧明文文件**时原样返回并就地加密回写一次（迁移），不丢登录态。
 */
export function createSourceCookies(deps: SourceCookiesDeps): SourceCookiesHandle {
  const { hub, dataDir } = deps;
  const file = deps.cookiesFile ?? process.env.YUEDU_COOKIES_FILE ?? path.join(dataDir, 'cookies.json');

  function persist(): void {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, sealJsonFile(hub.exportSourceCookies()));
    } catch {
      /* 持久化失败不影响内存态 */
    }
  }

  /**
   * 把响应的 `Set-Cookie` 合并进源 Cookie 串（2026-12-10）。
   *
   * 为什么必须有：/api/proxy（GET/POST 两条半边）此前**只发 Cookie、不回收 Set-Cookie** ⇒
   * 「先 bootstrap 拿会话、再 playback」这类站内 API 流程必失效：
   * 实测 🍊柚子短剧，代理 POST `/api/account/bootstrap` 拿到 `Set-Cookie` 但没落进源 CookieStore，
   * 紧接着 POST `/api/playback/...` 仍 401「请刷新页面以恢复账户」⇒ 播放页一直转圈。
   *
   * 语义按 Cookie 名覆盖（同名替换、其余保留）；`Max-Age=0`/过期直接删。
   */
  function mergeSetCookie(sid: string | undefined, setCookie: unknown): void {
    if (!sid) return;
    const list = Array.isArray(setCookie) ? setCookie : typeof setCookie === 'string' ? [setCookie] : [];
    if (!list.length) return;
    const jar = new Map<string, string>();
    for (const pair of String(hub.getSourceCookies(sid) ?? '').split(';')) {
      const k = pair.split('=')[0]?.trim();
      if (!k) continue;
      jar.set(k, pair.trim());
    }
    let changed = false;
    for (const raw of list) {
      const first = String(raw ?? '').split(';')[0] ?? '';
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      const expired = /max-age\s*=\s*0\b/i.test(String(raw)) || value === '';
      if (expired) {
        if (jar.delete(name)) changed = true;
        continue;
      }
      const next = `${name}=${value}`;
      if (jar.get(name) !== next) {
        jar.set(name, next);
        changed = true;
      }
    }
    if (!changed) return;
    hub.setSourceCookies(sid, [...jar.values()].join('; '));
    persist();
  }

  function read(): Record<string, string> {
    try {
      const text = fs.readFileSync(file, 'utf-8');
      const { data, sealed, failed } = openJsonFile<Record<string, string>>(text);
      if (failed) {
        /**
         * 换机 / `data/vault.key` 丢失：登录态解不开，只能按没有处理 —— 但**必须留痕**（铁律 3）。
         *
         * **不能就这么放着**（2026-10-26 实测踩到）：`persist()` 会在下一次写 Cookie 时**直接覆盖**
         * 这个文件 ⇒ 万一密钥还在别处（备份 / 另一台机 / 旧 `data/` 拷贝），连找回的机会都没了。
         * 所以这里把它**改名留档**（`cookies.json.bad-<时间戳>`），再按空登录态继续。
         * 同时把两边的 mtime 打出来 —— 「密钥比 Cookie 文件新」就是最直接的判据
         * （2026-10-26 实测：cookies 10-25 11:30 / vault.key 10-25 18:59 ⇒ 密钥被重建过）。
         */
        const keyFile = process.env['YUEDU_VAULT_KEY_FILE'] ?? path.join(dataDir, 'vault.key');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
        const bad = `${file}.bad-${stamp}`;
        try {
          fs.renameSync(file, bad);
        } catch {
          /* 改名失败也不阻断启动 */
        }
        const mt = (p: string): string => {
          try {
            return new Date(fs.statSync(p).mtimeMs).toISOString().replace('T', ' ').slice(0, 19);
          } catch {
            return '(缺失)';
          }
        };
        console.warn(
          `[yuedu] Cookie 文件解密失败（密钥不匹配？）⇒ 按空登录态启动；` +
            `原文件已留档为 ${bad}\n` +
            `         判据：Cookie 文件 ${mt(bad)} · 密钥文件 ${mt(keyFile)}` +
            `（密钥比 Cookie 新 ⇒ 密钥被重建过，旧登录态无法找回，需重新登录相关源）`,
        );
        return {};
      }
      if (!data) return {};
      if (!sealed) {
        // 旧明文 ⇒ 迁移：加密回写一次
        fs.writeFileSync(file, sealJsonFile(data));
      }
      return data;
    } catch {
      return {};
    }
  }

  /**
   * ★★ `#483`：**Cookie 恢复必须排在源加载之后**（原来在 `hub.loadDir` 之前 ⇒ 全军覆没）。
   *
   * `hub.setSourceCookies()` 的第一行是 `if (!this.sources.has(sourceId)) return false` —— 源还没
   * 注册时它**静默失败**。实测（138阅读网）：`cookies.json` 里明明存着 `cf_clearance`，重启后
   * 每一个 URL 依旧撞 CF 挑战页 ⇒ 又走一遍反爬重放（每切一次分类弹一次浏览器）。
   * 现在挪到 `overlay.apply()` 之后，并给「源不存在」补一条 warn（铁律 3：兜底必须留痕）。
   */
  function restore(): void {
    if (!fs.existsSync(file)) return;
    try {
      const saved = read();
      let ok = 0;
      let missed = 0;
      for (const [id, cookie] of Object.entries(saved)) {
        if (hub.setSourceCookies(id, cookie)) ok += 1;
        else missed += 1;
      }
      console.log(`[yuedu] 已恢复 ${ok} 个源的登录 Cookie${missed ? `（${missed} 个源未注册，已跳过）` : ''}`);
    } catch {
      console.warn(`[yuedu] Cookie 文件解析失败，已跳过恢复：${file}`);
    }
  }

  return { file, persist, mergeSetCookie, read, restore };
}
