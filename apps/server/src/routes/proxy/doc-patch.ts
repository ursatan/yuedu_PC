/**
 * `/api/proxy` 的 **文本解码 / HTML 文档补丁 / 内联 data:image 解密**（Task5 二次拆分：
 * `routes/proxy.ts` → `routes/proxy/{guard,get,post,doc-patch,range-hls}.ts`）。
 *
 * 判据唯一实现在 core（`detectResponseCharset` / `decodeBytes` / `looksLikeHtmlDocument`）
 * 与 `../proxy-doc.ts`（`injectProxiedDocPatches`）：这里只做接线，不新增判定。
 */
import type { FastifyReply } from 'fastify';
import type { EngineHub } from '@yuedu/facade';
import { decodeBytes, detectResponseCharset, looksLikeHtmlDocument } from '@yuedu/core';
import { injectProxiedDocPatches } from '../../proxy-doc';

/**
 * `#439` **文本类响应：先按上游字符集解码**（`detectCharset`/`decodeBytes` = core 唯一实现）。
 *
 * 缺陷类别（用户实测：千白羽小说站经本代理整页 `����`；重启多次无效）：
 * 本路由取的是 **原始字节**（`responseType:'arraybuffer'`，为解密/`ty=hex`/HLS 重写服务）
 * ⇒ core 的文本分支**不执行**；而下游的字符串处理（`#435` HTML 文档修补）却写成
 * `buf.toString('utf8')` ⇒ **GBK 字节被按 UTF-8 解**，每个汉字变 U+FFFD `�`，
 * 再 `Buffer.from(str,'utf8')` 回写 ⇒ 不可逆损坏；`#437` 的 content-type 改写
 * （`charset=utf-8`）又让客户端放心按 UTF-8 解 ⇒ 满屏 `�`。
 * 修法：**先解对**（① `&cs=` 显式 → ② 上游 `Content-Type` charset → ③ `<meta charset>`
 * 嗅探 → ④ UTF-8），再做字符串处理，最后统一以 UTF-8 回传（见 `#437` 改写）。
 */
export function decodeProxyTextBody(buf: Buffer | Uint8Array, type: string, csParam: string): string | null {
  return decodeBytes(buf, detectResponseCharset(buf, type, csParam));
}

/**
 * `#435` **被代理的 HTML 文档**：注 `<base href=上游>` + 还原 `location.search`。
 *
 * 场景：正文里的 `<iframe src>` 被壳层换成 `/api/proxy?u=…`（`#363`），
 * 而站点播放器页既用**相对路径**引自己的 JS（`hls7.min.js`），又从
 * `window.location.search` 读 `url=` ⇒ 文档 URL 变成代理地址后两者同时失效
 * ⇒ **播放器全黑**（真机 CDP 复现；判据与修法见 `proxy-doc.ts` 头注）。
 * 只对 HTML 响应做（清单/图片/206 切片都不受影响）。
 *
 * `#457` 加 `looksLikeHtmlDocument`：**只看 content-type 不够** —— 实测
 * `www.yckceo.com/index/durl/add.html?data=…` 在 `text/html` 下回的是一行纯文本 URL（62 字节），
 * 补丁被注入到纯文本前 ⇒ 站内脚本（经壳层 NET 桥 fetch 它）拿到的是 `<base href=…><script>…` 这串
 * 标记 ⇒ 弹层里"生成地址"被污染 ⇒ 复制到导入框报「请输入 http(s) 开头的地址」（用户 2026-10-14 实测）。
 *
 * 返回 `null` = 不是文档 / 不该打补丁（调用方保持原字节）。
 */
export function maybePatchHtmlDocument(params: {
  partial: boolean;
  type: string;
  docText: string;
  raw: string;
}): Buffer | null {
  const { partial, type, docText, raw } = params;
  // `#439`：用**已按上游字符集解好**的字符串做修补（`docText` 非空时）——
  // 旧写法 `buf.toString('utf8')` 会把 GBK 文档整篇毁成 `�`（见 `decodeProxyTextBody` 注释）。
  if (!partial && /html/i.test(type) && looksLikeHtmlDocument(docText)) {
    return Buffer.from(injectProxiedDocPatches(docText, raw), 'utf8');
  }
  return null;
}

/**
 * `#437` **文本响应的 `charset` 必须改写成 `utf-8`**（`#439` 修正了它的前提）。
 *
 * 本路由回传的文本 body 是**先按上游字符集解对、再按 UTF-8 编码**的字节
 * （`#439`：`detectCharset`/`decodeBytes`，见上方注释；`#437` 当时的注释误以为
 *  body 本来就是 core 文本分支解好的串 —— 那条分支在本路由**根本不执行**，
 *  真实情况是原始字节，所以旧实现既没解对、又改了头，成了满屏 `�`）。
 * 而上游头里的 charset 只对**上游原始字节**成立 —— 原样透传 `text/html; charset=gb2312`
 * 会让客户端（沙箱页的 `java.ajax`/`fetch`、任何 `<iframe>` 文档）把 **UTF-8 字节按 GBK 解**
 * ⇒ 整页中文乱码（实测「千白羽的小说站」→「鍗冪櫧缇界殑灏忚」）。
 *
 * ⚠️ 只改**文本类**（html/xml/json/js/plain）；图片、mpegurl 清单、二进制一律不动。
 */
export function normalizeProxyTextCharset(type: string): string {
  return type.replace(/;\s*charset\s*=\s*[^;]*/gi, '').trim() + '; charset=utf-8';
}

/**
 * `#441` **内联 `data:image/…` 也要能解密**（91视频：封面与正文图片的 `src` 是
 * `data:image/jpeg;base64,<AES-ECB 密文>`，站点靠自己的 JS 解密后才渲染 ⇒ 我们直接渲染
 * 就是一张裂图）。这条通道没有「上游 URL」可抓 ⇒ 就地：base64 解出字节 → 跑源声明的
 * 图片解密规则（与 http 图片**同一条实现**：`hub.decodeImage`）→ 魔数纠型 → 回传字节。
 *
 * 源**没声明**解密规则 ⇒ 原样回传（等价于浏览器直接渲染该 data URL，零行为变化）。
 * ⚠️ 只认 `data:image/`；其它 `data:`（本地书文本/字体等）不走这里。
 * ⚠️ 前端只在**带 `sid`** 时才会把 `data:image` 送进来（见 `apps/web/src/utils/img.ts`
 * 与壳层 RES 桥）—— 没有源上下文的内联图（主题壁纸、本地书插图）保持原样，不吃这一跳。
 *
 * 返回 `true` = 已经回过响应。
 */
export async function serveInlineDataImage(
  raw: string,
  params: {
    sid: string | undefined;
    cover: string | undefined;
    hub: EngineHub;
    sniffImageType(b: Uint8Array): string | null;
    reply: FastifyReply;
  },
): Promise<boolean> {
  const { sid, cover, hub, sniffImageType, reply } = params;
  if (!/^data:image\//i.test(raw)) return false;
  const m = /^data:image\/([\w.+-]+);base64,([\s\S]*)$/i.exec(raw);
  if (!m) {
    reply.code(400).send({ error: 'BAD_DATA_URL' });
    return true;
  }
  let bytes = Buffer.from(m[2]!, 'base64');
  let inlineType = `image/${m[1]}`;
  const inlineSid = sid;
  if (inlineSid) {
    try {
      const decoded = await hub.decodeImage(inlineSid, {
        url: 'inline:data-url',
        bytes: new Uint8Array(bytes),
        isCover: cover === '1',
      });
      if (decoded?.length) bytes = Buffer.from(decoded);
    } catch {
      /* 解密失败 → 回原图（与 http 图片同语义：不打断渲染） */
    }
  }
  const sniffed = sniffImageType(bytes);
  if (sniffed) inlineType = sniffed;
  reply.header('content-type', inlineType);
  reply.header('cache-control', 'public, max-age=3600');
  reply.send(bytes);
  return true;
}

/**
 * 源声明了图片解密规则 → 服务端跑 JS 解密（失败回落原图，不打断阅读）。
 * ⚠️ 206 绝不解密：解密规则面向完整文件（切条/异或等），对切片跑只会产出坏字节。
 *
 * `#435` **解密只对「像图片」的响应做**：明确是文本/标记/媒体流的响应一律跳过。
 *
 * 实测（91视频，用户日志）：**播放器页**的 URL（`ha2…/t2player.html?url=…m3u8`）也会经代理取到
 * （响应 `text/html`），而旧判据只排除 `audio|video` ⇒ 把整页 HTML 当密文喂给 `coverDecodeJs`
 * ⇒ `Provider routines::wrong final block length` 刷屏，且这条 warn 与「正片播放」无关，
 * 会把排查引偏（用户正是拿它来问「播放器全黑」）。
 * ⚠️ **不能**改成 `/^image\//` 白名单：不少源把封面按 `application/octet-stream` 返回
 *   （见 `apps/web/src/utils/img.ts` 头注「上游把动图当 octet-stream」），白名单会把它们的解密整块关掉。
 * `mpegurl`：嗅探到的 m3u8 清单同样带 `sid` 走本路由，也不是密文图片。
 *
 * `#769` **无解密规则就别排队**：`queuedDecodeImage` 会先进串行链、再等
 * `foregroundGate.waitIdle()`（上限 5s），而 `hub.decodeImage` 对「规则为空」的源只返回 null。
 * ⇒ 交互请求在飞时，没有 `coverDecodeJs` 的源（语料里绝大多数）封面被白白推迟最多 5s。
 * 实测速读谷：直连同一批封面 184~644ms，用户日志里 `/api/proxy` 9~18s（叠加 `#477` 冻结）。
 * 判据与 `decodeImage` 完全一致 ⇒ 有规则的源行为不变。
 */
export async function maybeDecodeImageBytes(params: {
  sid: string | undefined;
  partial: boolean;
  type: string;
  isCover: boolean;
  buf: Buffer | Uint8Array;
  raw: string;
  hub: EngineHub;
  queuedDecodeImage(sid: string, opts: { url: string; bytes: Uint8Array; isCover?: boolean }): Promise<Uint8Array | null>;
  sniffImageType(b: Uint8Array): string | null;
}): Promise<{ buf: Buffer | Uint8Array; type: string }> {
  const { sid, partial, type, isCover, buf: inputBuf, raw, hub, queuedDecodeImage, sniffImageType } = params;
  let buf = inputBuf;
  let nextType = type;
  const notImageish = /^audio|^video|^text\/|json|xml|javascript|xhtml|mpegurl/i.test(nextType);
  const needDecode = !!sid && !partial && !notImageish && hub.hasImageDecodeRule(sid, isCover);
  if (needDecode && sid) {
    try {
      const decoded = await queuedDecodeImage(sid, { url: raw, bytes: new Uint8Array(buf), isCover });
      if (decoded?.length) {
        buf = Buffer.from(decoded);
        // 解密后按魔数纠正 content-type（上游常给 octet-stream，浏览器需要正确类型才渲染）
        const sniffed = sniffImageType(buf);
        if (sniffed) nextType = sniffed;
      }
    } catch {
      /* 解密失败 → 回传原图 */
    }
  }
  return { buf, type: nextType };
}
