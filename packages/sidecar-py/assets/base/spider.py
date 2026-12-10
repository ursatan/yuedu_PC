# -*- coding: utf-8 -*-
"""`#891` E 阶段：`.py` 蜘蛛的 `base.spider` 宿主桩。

上游 TVBox / Win-box 的 base 桩接口见 `docs/ref/tvbox-sidecar-design-2026-11-28.md`
§1.5：`fetch` / `getdata` / `getProxyUrl` / `setCache` / `getCache` / `gethost` /
`post` / `header` / `url` / `aes` / `md5` / `d64` / `random_str` / `device_id`。

本仓的边界：
- 网络走**本机 CPython 子进程**里的 `requests` 兼容层（纯标准库），不回调 Node；
- `Crypto` 不是随包资产：首次用到 py 源时由宿主下载 wheel 解压到 `YUEDU_PY_LIBS`；
  没装到时 `aes` 如实抛 ImportError，而不是返回空串假装成功；
- `getProxyUrl()` 返回空串：本仓没有实现 py 本地代理路由，给一个能点但 404 的地址
  比空串更难排查（调用方拿空串会走直链或明确失败）。
"""

import base64
import hashlib
import json
import os
import random
import re
import string
import time
import uuid as _uuid

import requests


class Spider:
    #: 部分蜘蛛用 `self.config['filter']` 读宿主下发的筛选项；这里给空 dict 而不是 None
    config = {}

    def __init__(self):
        self.extend = ""
        self._cache = {}

    # ---------------- 生命周期 ----------------
    def init(self, extend=""):
        self.extend = extend or ""

    def homeContent(self, filter):
        return {"class": [], "list": []}

    def homeVideoContent(self):
        return {"list": []}

    def categoryContent(self, tid, pg, filter, extend):
        return {"page": pg, "pagecount": 1, "limit": 0, "total": 0, "list": []}

    def detailContent(self, ids):
        return {"list": []}

    def searchContent(self, key, quick, pg="1"):
        return {"list": [], "page": 1}

    def playerContent(self, flag, id, vipFlags):
        return {}

    def liveContent(self, url):
        return {}

    def localProxy(self, param):
        return None

    def isVideoFormat(self, url):
        return False

    def manualVideoCheck(self):
        return False

    def action(self, action):
        pass

    def destroy(self):
        pass

    def getName(self):
        return ""

    # ---------------- 网络 ----------------
    def fetch(self, url, params=None, cookies=None, headers=None, timeout=10, verify=False,
              stream=False, allow_redirects=True):
        resp = requests.get(url, params=params, cookies=cookies, headers=headers, timeout=timeout,
                            verify=verify, stream=stream, allow_redirects=allow_redirects)
        return resp

    def post(self, url, params=None, data=None, json=None, cookies=None, headers=None, timeout=10,
             verify=False, stream=False, allow_redirects=True):
        resp = requests.post(url, params=params, data=data, json=json, cookies=cookies,
                             headers=headers, timeout=timeout, verify=verify, stream=stream,
                             allow_redirects=allow_redirects)
        return resp

    def getdata(self, url, params=None, headers=None, timeout=10, **kwargs):
        return self.fetch(url, params=params, headers=headers, timeout=timeout, **kwargs).json()

    # ---------------- 工具 ----------------
    def html(self, content):
        from lxml import etree  # noqa: F401  （未随包安装时如实失败）
        return etree.HTML(content.encode("utf-8") if isinstance(content, str) else content)

    def regStr(self, reg, src, group=1):
        # 语料里存在反序写法：`self.regStr(link, '(https?://...)/')`（py_cctv_full/1）。
        # 上游两种 base 的签名历史上分别是 (reg, src) 与 (src, reg)，这里按首参像不像 URL 兜底。
        if isinstance(reg, str) and isinstance(src, str) \
                and re.match(r"^https?://", reg) and not re.match(r"^https?://", src):
            reg, src = src, reg
        m = re.search(reg, src)
        return m.group(group) if m else ""

    def removeHtmlTags(self, src):
        return re.sub("<.*?>", "", src)

    def cleanText(self, src):
        return re.sub(
            "[\U0001F600-\U0001F64F\U0001F300-\U0001F5FF\U0001F680-\U0001F6FF\U0001F1E0-\U0001F1FF]",
            "", src)

    def str2json(self, s):
        return json.loads(s)

    def json2str(self, o):
        return json.dumps(o, ensure_ascii=False)

    def e64(self, text):
        if isinstance(text, str):
            text = text.encode("utf-8")
        return base64.b64encode(text).decode("utf-8")

    def d64(self, text):
        raw = base64.b64decode(text.encode("utf-8") if isinstance(text, str) else text)
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return raw

    def md5(self, text):
        if isinstance(text, str):
            text = text.encode("utf-8")
        return hashlib.md5(text).hexdigest()

    def random_str(self, length=16):
        return "".join(random.choice(string.ascii_letters + string.digits) for _ in range(length))

    def device_id(self):
        return hashlib.md5(str(_uuid.uuid4()).encode("utf-8")).hexdigest()

    def uuid(self):
        return str(_uuid.uuid4())

    def getCache(self, key):
        return self._cache.get(key)

    def setCache(self, key, value):
        self._cache[key] = value

    def getProxyUrl(self, local=True):
        return os.environ.get("YUEDU_PY_PROXY") or ""

    def header(self):  # 子类常见的同名方法；基类给空头
        return {}

    def gethost(self):
        # 多数蜘蛛自己覆盖；基类把 ext 当站点地址兜底
        return self.extend or ""

    def url(self, body=None):
        # 少数蜘蛛（猎手/火车）在子类里覆盖；基类不做签名猜测
        return None

    def aes(self, text, encrypt=True, key=None, iv=None):
        try:
            from Crypto.Cipher import AES
            from Crypto.Util.Padding import pad, unpad
        except ImportError as e:
            raise ImportError(
                "该源依赖 pycryptodome（Crypto），当前 Python 运行时未安装：%s" % e)
        raw_key = (key or "").encode("utf-8")
        raw_iv = (iv or key or "").encode("utf-8")
        if not raw_key or not raw_iv:
            raise ValueError("aes() 需要 key/iv")
        cipher = AES.new(raw_key, AES.MODE_CBC, raw_iv)
        if encrypt:
            data = text.encode("utf-8") if isinstance(text, str) else text
            return base64.b64encode(cipher.encrypt(pad(data, AES.block_size))).decode("utf-8")
        raw = base64.b64decode(text.encode("utf-8") if isinstance(text, str) else text)
        return unpad(cipher.decrypt(raw), AES.block_size).decode("utf-8")

    def log(self, msg):
        print(json.dumps(msg, ensure_ascii=False) if isinstance(msg, (dict, list)) else msg)
