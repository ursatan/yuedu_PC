/**
 * `#R14-P0-2` **服务端侧的「同站」判定**——`apps/web/src/utils/source-site.ts` 的 `sameSite`
 * **同语义镜像**（不是另一套判据）。
 *
 * ## 为什么必须镜像而不是「再想一套」
 * 这条判据在 web 侧已经有两个调用方（发现页启动页外链 `#440`、正文内跳转 `#448`）；
 * 本轮服务端要用它决定「源 Cookie / 登录头要不要注入」，**两边的口径必须逐字一致**，
 * 否则会出现「前端认为是同站、服务端认为是异站」这种最难排查的偏差。
 *
 * 防漂移的做法（任务书 §4 推荐的 ①）：两侧**各自跑同一张 `site-same.cases.json`**
 *  · 服务端：`site-same.test.ts`
 *  · web 侧：`apps/web/tests/site-same-cases.test.ts`（读同一份文件，直接调 web 的 `sameSite`）
 * 任何一侧改了语义，另一侧立刻红。
 *
 * ## 语义（与 web 侧逐字相同，改动必须两边一起改）
 * 去掉 `www.` 后比较 `URL.host`（**含端口**），且**互为子域也算同站**：
 * 源站 `bbs.example.com` ⇒ `bbs.example.com` ✅ / `m.bbs.example.com` ✅ / `example.com` ✅ /
 * `other.com` ❌。任一参数为空或不可解析 ⇒ `false`（保守：当异站处理 ⇒ 丢凭据）。
 */

/** 同站判定（镜像 `apps/web/src/utils/source-site.ts` 的 `sameSite`，逐字同语义） */
export function sameSite(a: string, siteUrl: string): boolean {
  if (!a || !siteUrl) return false;
  try {
    const strip = (h: string): string => h.toLowerCase().replace(/^www\./, '');
    const ha = strip(new URL(a).host);
    const hb = strip(new URL(siteUrl).host);
    return !!ha && !!hb && (ha === hb || ha.endsWith('.' + hb) || hb.endsWith('.' + ha));
  } catch {
    return false;
  }
}
