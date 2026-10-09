/**
 * TLS 证书链 AIA（Authority Information Access）自动补全 —— `#372`。
 *
 * ## 背景（用户 2026-10-09 报障）
 * 部分站点（如 `51acgs.com` 一族）证书**缺中间证书**：浏览器会自动按 AIA 扩展
 * 下载缺失的中间证书补全链 ⇒ 「浏览器能开」；Node 的 TLS 层（undici fetch）**不做
 * AIA 补全** ⇒ 引擎报 `UNABLE_TO_VERIFY_LEAF_SIGNATURE` 一类错误。
 * 这不是「站点坏了」，是我们少做了浏览器都在做的那一步。
 *
 * ## 修法（对整类生效）
 * 首次请求报**链不完整**类错误 ⇒ 用 `tls.connect({ rejectUnauthorized:false })`
 * 拿 peer 完整链 ⇒ 读 leaf 的 `infoAccess['CA Issuers - URI']`（AIA）⇒ 下载
 * 中间证书（DER→PEM）⇒ 缓存 per-host 的 undici `Agent`（`connect.ca`）⇒ 重试。
 * 补全成功后该 host 后续请求全部走带 ca 的 Agent（进程级缓存，直到 leaf 过期）。
 *
 * ## 刻意不做
 * · `CERT_HAS_EXPIRED` —— 过期证书没有「补」的意义，照旧报错（NET_ERROR_REASONS 文案不变）；
 * · `ERR_TLS_CERT_ALTNAME_INVALID` —— 域名不匹配补不了，照旧报错；
 * · 关掉校验（`rejectUnauthorized:false` 直连）—— 那是开中间人风险，不是补全。
 *
 * ## 与 fetchOnce 的关系
 * `fetchOnce` 捕获链不完整类错误后调 {@link aiaAgentFor}；拿到 Agent 就用它自带
 * 的 `dispatcher` 重试一次（`#372` 计数见 `netStats.aiaRetries`）。拿不到（无 AIA /
 * AIA 下载失败 / 超时）⇒ 抛**原始错误**，行为与从前完全一致（可回退性）。
 */

import * as tls from 'node:tls';
import type { PeerCertificate } from 'node:tls';
import { Agent, fetch as undiciFetch } from 'undici';

/** 触发 AIA 补全的 TLS 错误码 —— 「链不完整」一族（过期/域名不匹配刻意排除，见模块头注释） */
export const CHAIN_INCOMPLETE_TLS_CODES: ReadonlySet<string> = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
]);

interface CachedAgent {
  agent: Agent;
  /** leaf 证书过期时刻（毫秒）——到点丢弃重新补全，防止拿过期中间证书继续用 */
  expires: number;
}

const agentCache = new Map<string, CachedAgent>();
/** 并发去重：同一 host 同时只跑一次补全（首次报错风暴只触发一次 tls.connect） */
const inflight = new Map<string, Promise<Agent | null>>();

const AIA_TIMEOUT_MS = 8_000;

/** 该 host 已补全过的 Agent（含未过期检查）；没有返回 null。fetchOnce 据此决定重试。 */
export function cachedAiaAgent(url: string): Agent | null {
  let host = '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    host = u.host;
  } catch {
    return null;
  }
  const hit = agentCache.get(host);
  if (!hit) return null;
  if (hit.expires <= Date.now()) {
    agentCache.delete(host);
    return null;
  }
  return hit.agent;
}

/**
 * 取（或现场补全）该 URL host 的带 ca Agent。失败返回 null（调用方抛原始错误）。
 * 并发安全：同 host 的并发调用共享同一次补全。
 */
export function aiaAgentFor(url: string, log: (msg: string) => void): Promise<Agent | null> {
  const cached = cachedAiaAgent(url);
  if (cached) return Promise.resolve(cached);
  let host = '';
  let hostname = '';
  let port = 443;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return Promise.resolve(null);
    host = u.host;
    hostname = u.hostname;
    port = u.port ? Number(u.port) : 443;
  } catch {
    return Promise.resolve(null);
  }
  const p = inflight.get(host);
  if (p) return p;
  const job = buildAgent(host, hostname, port, log).finally(() => inflight.delete(host));
  inflight.set(host, job);
  return job;
}

async function buildAgent(host: string, hostname: string, port: number, log: (msg: string) => void): Promise<Agent | null> {
  try {
    const chain = await fetchPeerChain(hostname, port);
    const leaf = chain[0];
    const uris: string[] = (leaf?.infoAccess?.['CA Issuers - URI'] as string[] | undefined) ?? [];
    const pems: string[] = [];
    // 最多补 2 张：常见缺 1 张中间证书；两轮 AIA 已覆盖嵌套两层
    for (const uri of uris.filter((x) => /^https?:\/\//i.test(x)).slice(0, 2)) {
      const der = await downloadDer(uri);
      if (der) pems.push(derToPem(der));
    }
    if (!pems.length) {
      log(`[${host}] AIA 补全失败：证书未提供可用的 CA Issuers 地址（保持原错误）`);
      return null;
    }
    const expires = Date.parse(leaf?.valid_to ?? '') || Date.now() + 7 * 86_400_000;
    const agent = new Agent({ connect: { ca: pems } });
    agentCache.set(host, { agent, expires });
    // 缓存防病态增长：只收「链不完整」的 host，正常量级极小；超限整表清空（下次按需重建）
    if (agentCache.size > 64) agentCache.clear();
    log(`[${host}] TLS 证书链不完整，已按 AIA 自动补全 ${pems.length} 张中间证书并重试`);
    return agent;
  } catch (e) {
    log(`[${host}] AIA 补全失败（保持原错误）：${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** `tls.connect` 拿完整 peer 链（rejectUnauthorized:false 仅用于**读取**证书，不用于发请求） */
function fetchPeerChain(hostname: string, port: number): Promise<PeerCertificate[]> {
  return new Promise((resolve, reject) => {
    const sock = tls.connect(
      { host: hostname, port, servername: hostname, rejectUnauthorized: false },
      () => {
        const out: PeerCertificate[] = [];
        // getPeerCertificate(true) 返回的链是 issuerCertificate 链表；根证书的 issuer
        // 可能自指（循环）⇒ 按 fingerprint 去重；空链返回 `{ empty: true }`。
        // ⚠️ `issuerCertificate` 运行时存在但 @types/node 的 PeerCertificate 没声明 ⇒ 断言。
        type ChainCert = PeerCertificate & { empty?: boolean; issuerCertificate?: ChainCert };
        let cur = sock.getPeerCertificate(true) as ChainCert;
        const seen = new Set<string>();
        while (cur && !cur.empty && cur.fingerprint && !seen.has(cur.fingerprint)) {
          seen.add(cur.fingerprint);
          out.push(cur);
          cur = cur.issuerCertificate as ChainCert;
        }
        sock.end();
        resolve(out);
      },
    );
    sock.setTimeout(AIA_TIMEOUT_MS, () => sock.destroy(new Error(`AIA 探测超时（>${AIA_TIMEOUT_MS}ms）`)));
    sock.on('error', reject);
  });
}

/** 下载中间证书（DER）。用 undici 的 fetch（http URI 居多；https 失败即放弃，不递归补全） */
async function downloadDer(uri: string): Promise<Buffer | null> {
  try {
    const res = await undiciFetch(uri, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(AIA_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    // DER 证书以 0x30 0x82 开头（ASN.1 SEQUENCE）；HTML 报错页直接放弃
    return buf.length > 64 && buf[0] === 0x30 && buf[1] === 0x82 ? buf : null;
  } catch {
    return null;
  }
}

/** DER → PEM（base64 每 64 字符换行；tls.connect 的 ca 选项标准形态） */
export function derToPem(der: Buffer): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`;
}
