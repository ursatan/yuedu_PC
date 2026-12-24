/**
 * **段评补丁**（`#1080`）—— 让「规则源 + jsLib」的段评函数**不再被源包升级冲掉**。
 *
 * ## 背景
 * 七猫这类源的段评只能写成 JS（接口要签名、正文要 AES 解密），而它又不是单文件 JS 源
 * （`mainJs` 为空，改 mainJs 会把它变成 JS 源、搜索/目录全得重写）。`#1079` 的做法是把函数
 * **追加进用户源的 `jsLib`** —— 能用，但**源作者更新/用户重导入时会被整段覆盖**，段评随即消失
 * （这是当时就记下的遗留项）。
 *
 * ## 做法
 * 把这段脚本收进引擎：求值段评动作时，若源的 `jsLib` 里**没有**同名函数，就把补丁代码
 * **拼进本次求值的 lib**（只影响这一次 JS 求值，不写用户数据）。源怎么升级都不影响。
 *
 * ## 判据
 * 按源身份匹配（`bookSourceUrl` / `bookSourceName` 含 `wtzw`）——与 `#1050` 的源身份同源；
 * 命中后还要求 lib 里确实缺函数才拼（用户自己写过同名函数时以用户的为准）。
 */

/** 补丁定义：命中判据 + 代码 + 提供的函数名 */
interface ReviewPatch {
  readonly funcs: readonly string[];
  where: (src: { bookSourceUrl?: string; bookSourceName?: string }) => boolean;
  code: string;
}

/**
 * 七猫（`api-bc.wtzw.com`）：
 *  · `getReviewSummary` —— 用 `api-ks…/chapter/content` 取明文（与源正文规则同一套签名/解密），
 *    再拿 `api-cmnt…/paragraph/bubbles` 的气泡表，把 **段落 md5 前 8 位** 映射回「第几段」；
 *  · `getReviewDetail`  —— `api-cmnt…/paragraph/first` 取热区+时间区评论。
 */
const QM_PATCH = String.raw`
/* ==== #1080 段评补丁（引擎内注入，不写源数据）==== */
function qmR_Ids(chapter, book) {
  var out = { bid: '', cid: '', cmd5: '' };
  try { out.bid = String(java.get('bid') || ''); } catch (e) {}
  var cu = String((chapter && (chapter.url || chapter.chapterUrl)) || '');
  var m = /base64,([^,\s]+)/.exec(cu);
  if (m) {
    try {
      var d = String(java.base64Decode(decodeURIComponent(m[1])));
      var p = d.split('/');
      out.cid = String(p[0] || '');
      out.cmd5 = String(p[1] || '');
    } catch (e1) {}
  }
  if (!out.cid) {
    var p2 = /^([^/@]+)@([^@]*)$/.exec(cu);
    if (p2) { out.cid = String(p2[1] || ''); out.cmd5 = String(p2[2] || ''); }
  }
  if (!out.bid) {
    try {
      var mm = /[?&]id=(\d+)/.exec(String((book && book.bookUrl) || ''));
      if (mm) out.bid = mm[1];
    } catch (e2) {}
  }
  return out;
}
function qmR_ChapterText(bid, cid) {
  function decode(content) {
    var javaImport = new JavaImporter();
    javaImport.importPackage(Packages.java.lang, Packages.javax.crypto.spec, Packages.javax.crypto, Packages.java.util);
    with (javaImport) {
      var ivEncData = Base64.getDecoder().decode(String(content));
      var key = SecretKeySpec(String('242ccb8230d709e1').getBytes(), 'AES');
      var iv = IvParameterSpec(Arrays.copyOfRange(ivEncData, 0, 16));
      var chipher = Cipher.getInstance('AES/CBC/PKCS5Padding');
      chipher.init(2, key, iv);
      return String(chipher.doFinal(Arrays.copyOfRange(ivEncData, 16, ivEncData.length)));
    }
  }
  var headers = buildHeaders(java);
  var params = { id: bid, chapterId: cid };
  signParams(params, java);
  var url = 'https://api-ks.wtzw.com/api/v1/chapter/content?' + urlEncode(params);
  var response = JSON.parse(java.ajax(url + ',' + JSON.stringify({ headers: headers })));
  var content = response.data && response.data.content;
  if (!content) {
    var paramsShort = { id: bid, chapterId: cid, reader_agent: 1 };
    signParams(paramsShort, java);
    var urlShort = 'https://api-ks.wtzw.com/api/v1/chapter/content?' + urlEncode(paramsShort);
    response = JSON.parse(java.ajax(urlShort + ',' + JSON.stringify({ headers: headers })));
    content = response.data && response.data.content;
  }
  if (!content) return { text: '', md5: '' };
  return { text: String(decode(content)), md5: String((response.data && response.data.content_md5) || '') };
}
function getReviewSummary(chapter, book) {
  var out = [];
  try {
    var ids = qmR_Ids(chapter, book);
    if (!ids.bid || !ids.cid) return out;
    var got = qmR_ChapterText(ids.bid, ids.cid);
    var text = String(got.text || '');
    if (!text) return out;
    var cmd5 = String(got.md5 || ids.cmd5 || '');
    var marks = qmC_ParagraphBubbles.call({ java: java }, ids.bid, ids.cid, cmd5);
    var lines = text.split('\n');
    var idx = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = String(lines[i] == null ? '' : lines[i]);
      if (!line.trim()) continue;
      idx++;
      var pid = String(java.md5Encode(line)).slice(0, 8);
      var mk = marks[pid];
      if (mk && Number(mk.count) > 0) out.push({ paraIndex: idx, count: Number(mk.count), paraData: pid });
    }
  } catch (e) {}
  return out;
}
function getReviewDetail(chapter, book, paraIndex, paraData, page) {
  var items = [];
  try {
    var ids = qmR_Ids(chapter, book);
    var pid = String(paraData || '');
    if (!ids.bid || !ids.cid || !pid) return { items: items };
    var resp = qmC_PostForm.call({ java: java }, 'https://api-cmnt.wtzw.com/api/v2/paragraph/first', {
      book_id: ids.bid, chapter_id: ids.cid, paragraph_id: pid, check_cmt_id: '', hot: '0', exposed_ids: '', need_common: '0'
    });
    var data = (resp && resp.data) || {};
    var list = (((data.hot_zone || {}).comment_list) || []).concat(((data.time_zone || {}).comment_list) || []);
    for (var i = 0; i < list.length; i++) {
      var x = list[i] || {};
      var u = x.user_info || x.user || {};
      items.push({
        id: String(x.comment_id || x.id || ('qm' + i)),
        name: String(u.nickname || u.user_name || '七猫用户'),
        avatar: String(u.avatar || u.head_img || u.avatar_url || ''),
        content: String(x.content || ''),
        time: String(x.comment_time || ''),
        badges: x.is_god ? ['神评'] : []
      });
    }
  } catch (e) {}
  return { items: items };
}
`;

const PATCHES: readonly ReviewPatch[] = [
  {
    funcs: ['getReviewSummary', 'getReviewDetail'],
    where: (src) =>
      /wtzw\.com/i.test(String(src.bookSourceUrl ?? '')) ||
      /七猫/.test(String(src.bookSourceName ?? '')),
    code: QM_PATCH,
  },
];

/** 该源是否有能提供 `fn` 的补丁 */
export function hasReviewPatch(
  source: { bookSourceUrl?: string; bookSourceName?: string } | null | undefined,
  fn: string,
): boolean {
  if (!source) return false;
  return PATCHES.some((p) => p.funcs.includes(fn) && p.where(source));
}

/**
 * 求值前把补丁拼进本次 lib：**源里已有同名函数就不拼**（用户/源作者的实现优先）。
 * 只影响这一次 JS 求值，不写回用户数据。
 */
export function reviewPatchLib(
  source: { bookSourceUrl?: string; bookSourceName?: string } | null | undefined,
  fn: string,
  lib: string | undefined,
): string | undefined {
  const text = String(lib ?? '');
  if (!hasReviewPatch(source, fn)) return lib;
  if (new RegExp(`function\\s+${fn}\\s*\\(`).test(text)) return lib;
  return `${text}\n${PATCHES.find((p) => p.funcs.includes(fn) && p.where(source!))!.code}`;
}
