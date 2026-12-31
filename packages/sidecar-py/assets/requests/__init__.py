# -*- coding: utf-8 -*-
"""`#891` E 阶段：requests 的最小兼容层（纯标准库实现）。

为什么不用真 `requests`：发行包不携带第三方 wheel，而 `import requests` 在
py 蜘蛛语料里是高频依赖（30 个文件里 6 次；Desk 上也不该为了 2 个源装整套
urllib3/idna/certifi）。这里只实现蜘蛛实际用到的调用面：

    get / post / request / Session
    Response: .text .content .json() .headers .status_code .encoding .url .close()

行为口径与 requests 一致的部分：params 合并、data/json 编码、allow_redirects、
gzip/deflate 解压、4xx/5xx 不抛异常（requests 默认也不抛，只有 raise_for_status 抛）。
不做的部分：连接池复用、cookie jar 持久化、流式 iter_content、multipart。
"""

from __future__ import annotations

import gzip
import io
import json as _json
import os
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.cookies import SimpleCookie

from . import exceptions


class CaseInsensitiveDict(dict):
    """响应头大小写不敏感（蜘蛛写 `headers['Location']` 与 `headers.get('location')` 都有）。"""

    def __init__(self, data=None):
        super().__init__()
        if data:
            for k, v in data.items():
                self[k] = v

    def __setitem__(self, key, value):
        super().__setitem__(str(key).lower(), value)

    def __getitem__(self, key):
        return super().__getitem__(str(key).lower())

    def get(self, key, default=None):
        return super().get(str(key).lower(), default)

    def __contains__(self, key):
        return super().__contains__(str(key).lower())


class Response:
    def __init__(self, url, status_code, headers, content, encoding=None):
        self.url = url
        self.status_code = status_code
        self.headers = CaseInsensitiveDict(headers or {})
        self.content = content or b""
        self.encoding = encoding or _charset_of(self.headers) or "utf-8"
        self._closed = False

    @property
    def ok(self):
        return self.status_code < 400

    def iter_content(self, chunk_size=1024):
        """`stream=True` 的源会 `next(r.iter_content(4096), b"")`；这里已整体读入，切片即可。"""
        step = max(1, int(chunk_size or 1024))
        for i in range(0, len(self.content), step):
            yield self.content[i:i + step]

    @property
    def text(self):
        try:
            return self.content.decode(self.encoding or "utf-8", errors="replace")
        except LookupError:
            return self.content.decode("utf-8", errors="replace")

    def json(self, **kwargs):
        return _json.loads(self.text, **kwargs)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise exceptions.HTTPError("HTTP %s" % self.status_code, response=self)

    def close(self):
        self._closed = True

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def __repr__(self):
        return "<Response [%s]>" % self.status_code


def _charset_of(headers):
    ctype = headers.get("content-type", "") if hasattr(headers, "get") else ""
    for part in str(ctype).split(";"):
        part = part.strip()
        if part.lower().startswith("charset="):
            return part.split("=", 1)[1].strip().strip('"') or None
    return None


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: N802
        return None


def _merge_params(url, params):
    if not params:
        return url
    pairs = urllib.parse.urlencode(params, doseq=True)
    if url.endswith("?") or url.endswith("&"):
        sep = ""
    elif "?" in url:
        sep = "&"
    else:
        sep = "?"
    return url + sep + pairs


def _header_dict(headers):
    out = {}
    for k, v in (headers or {}).items():
        if v is None:
            continue
        out[str(k)] = str(v)
    return out


def _encode_body(data, json):
    if json is not None:
        return _json.dumps(json, ensure_ascii=False).encode("utf-8"), "application/json"
    if data is None:
        return None, None
    if isinstance(data, bytes):
        return data, None
    if isinstance(data, str):
        return data.encode("utf-8"), None
    if isinstance(data, dict):
        return urllib.parse.urlencode(data, doseq=True).encode("utf-8"), "application/x-www-form-urlencoded"
    if isinstance(data, (list, tuple)):
        return urllib.parse.urlencode(data, doseq=True).encode("utf-8"), "application/x-www-form-urlencoded"
    return str(data).encode("utf-8"), None


def _decompress(content, headers):
    # ⚠️ 必须大小写不敏感：urllib 给的键是 `Content-Encoding`（首字母大写），
    # 旧实现直接 `headers.get("content-encoding")` 恒为 None ⇒ 返回 gzip 原始字节，
    # 蜘蛛 `r.text` 拿到乱码（红果分类页「有分类没卡片」的根因）。
    enc = (CaseInsensitiveDict(headers or {}).get("content-encoding") or "").lower()
    if not content:
        return content
    try:
        if "gzip" in enc:
            return gzip.GzipFile(fileobj=io.BytesIO(content)).read()
        if "deflate" in enc:
            return zlib.decompress(content)
    except Exception:
        return content
    return content


def _bypass_proxy(url):
    """回环与 NO_PROXY 列表不走系统代理。

    桌面端 `HTTP_PROXY` 很常见（#332 那套加固 dispatcher 也会设），
    urllib 在 Windows 上读注册表而不是 env NO_PROXY ⇒ 本地诊断服务会被代理到外网超时。
    """
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
        return True
    no_proxy = (os.environ.get("NO_PROXY") or os.environ.get("no_proxy") or "").strip()
    if not no_proxy:
        return False
    for item in no_proxy.split(","):
        item = item.strip().lower().lstrip(".")
        if item and (host == item or host.endswith("." + item)):
            return True
    return False


def request(method, url, params=None, data=None, json=None, headers=None, cookies=None,
            timeout=10, verify=False, allow_redirects=True, stream=False, **kwargs):
    url = _merge_params(str(url), params)
    body, ctype = _encode_body(data, json)
    h = {"User-Agent": "okhttp/3.14.9", "Accept-Encoding": "gzip, deflate"}
    h.update(_header_dict(headers))
    if ctype and not any(k.lower() == "content-type" for k in h):
        h["Content-Type"] = ctype
    if cookies:
        jar = SimpleCookie()
        for k, v in cookies.items():
            jar[k] = v
        h["Cookie"] = "; ".join("%s=%s" % (k, m.value) for k, m in jar.items())

    req = urllib.request.Request(url, data=body, headers=h, method=str(method).upper())
    handlers = []
    if _bypass_proxy(url):
        handlers.append(urllib.request.ProxyHandler({}))
    if not verify:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        handlers.append(urllib.request.HTTPSHandler(context=ctx))
    if not allow_redirects:
        handlers.append(_NoRedirect())
    opener = urllib.request.build_opener(*handlers)

    try:
        with opener.open(req, timeout=timeout) as r:
            raw = r.read()
            code = r.status
            rh = dict(r.headers.items())
            final = r.geturl()
    except urllib.error.HTTPError as e:
        raw = e.read()
        code = e.code
        rh = dict(e.headers.items()) if e.headers else {}
        final = e.geturl() if hasattr(e, "geturl") else url
    except (urllib.error.URLError, socket.timeout, TimeoutError) as e:
        raise exceptions.ConnectionError(str(e))

    return Response(final, code, rh, _decompress(raw, rh), _charset_of(CaseInsensitiveDict(rh)))


def get(url, **kwargs):
    return request("GET", url, **kwargs)


def post(url, **kwargs):
    return request("POST", url, **kwargs)


class Session:
    """只保留蜘蛛常见的 `session.get/post` 调用面；不做连接池。

    属性对齐 requests.Session：语料里会直接读 `session.proxies` / `session.verify` /
    `trust_env`（爱美剧 `proxies=self.session.proxies or None` 是高频写法），
    缺属性会抛 AttributeError 被源自己的 try/except 吞掉 ⇒ 表现为「一直空列表」。
    代理本身不实现（与纯标准库 urllib 默认行为一致）。
    """

    def __init__(self):
        self.headers = {}
        self.cookies = {}
        self.params = {}
        self.proxies = {}
        self.verify = True
        self.trust_env = True
        self.cert = None

    def get(self, url, **kwargs):
        return self._request("GET", url, **kwargs)

    def post(self, url, **kwargs):
        return self._request("POST", url, **kwargs)

    def request(self, method, url, **kwargs):
        return self._request(method, url, **kwargs)

    def _request(self, method, url, **kwargs):
        merged = dict(self.headers)
        merged.update(kwargs.pop("headers", None) or {})
        return request(method, url, headers=merged, **kwargs)

    def close(self):
        pass


def __getattr__(name):
    # `requests.sessions` 一类被 import 的子模块，按需暴露最小实现
    if name == "sessions":
        return __import__("requests.sessions", fromlist=["Session"])
    raise AttributeError(name)
