# -*- coding: utf-8 -*-
"""`#891` E 阶段：CPython 侧车的常驻 runner。

协议（与 `@yuedu/sidecar-jvm` 同构，按行 JSON）：

    启动: python runner.py -serve <pyPath> <className>
    就绪: {"ready": true}                         ← 脚本编译/导入失败时为 {"ready": false, "error": "..."}
    请求: {"id": "1", "method": "homeContent", "args": ["<ext>", true]}
    响应: {"id": "1", "ok": true, "data": "<结果 JSON 字符串>"}

`args[0]` 固定是站点的 `ext`（蜘蛛的 `init(extend)` 参数），后面才是方法实参 ——
与 Win-box 的 `PythonRunner` argv 契约一致，便于对照。

设计要点（照抄 Win-box / MisaTV 的血泪，见 sidecar 设计文档 §3.2）：
1. **stdout 只走信封**：蜘蛛的 `print()` 全部重定向到 stderr，否则一行日志就能把
   行协议打穿（实测表现是「半天搜不出来」直到超时）。
2. **复用进程、复用实例**：脚本只编译一次；实例按 `(className, ext)` 缓存，
   避免每次请求都重新 `init()`。
3. **UTF-8 强制**：Windows 管道默认 cp936，必须 reconfigure，否则中文片名变问号。

本文件结构参考 `F:\\Win-box\\resources\\jvm\\python-runner\\runner.py`（MIT，
Copyright (c) 2026 yagami-hue），按本仓协议做了精简与改写。
"""

import inspect
import json
import os
import sys
import traceback

_REAL_OUT = sys.stdout
_RUNNER_DIR = os.path.dirname(os.path.abspath(__file__))


def _bootstrap_paths():
    """嵌入版 Python 的 `_pth` 是隔离的：必须手动注入资产目录与 wheel 目录。"""
    py_dir = os.path.dirname(os.path.abspath(sys.executable))
    candidates = [
        _RUNNER_DIR,  # base/ 与 requests/ 在这里
        os.path.join(py_dir, "Lib"),
        os.path.join(py_dir, "Lib", "site-packages"),
        os.path.join(py_dir, "DLLs"),
        os.environ.get("YUEDU_PY_LIBS") or "",
    ]
    for p in candidates:
        if p and os.path.isdir(p) and p not in sys.path:
            sys.path.insert(0, p)


_bootstrap_paths()


def _utf8(stream):
    try:
        stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


_utf8(_REAL_OUT)
_utf8(sys.stderr)


def _fail(err):
    sys.stderr.write("[SpiderRunner.ERROR] %s: %s\n" % (type(err).__name__, err))
    traceback.print_exc(file=sys.stderr)


def _load_script(py_path):
    script_dir = os.path.dirname(os.path.abspath(py_path))
    if script_dir not in sys.path:
        sys.path.insert(0, script_dir)
    ns = {"__file__": os.path.abspath(py_path), "__name__": "yuedu_py_spider"}
    with open(py_path, "r", encoding="utf-8-sig") as f:
        src = f.read()
    exec(compile(src, py_path, "exec"), ns)
    return ns


def _new_instance(ns, class_name):
    cls = ns.get(class_name)
    if cls is None:
        raise SystemExit("Python 类不存在: %s" % class_name)
    return cls()


def _invoke(sp, name, *args):
    fn = getattr(sp, name, None)
    if fn is None:
        raise AttributeError("method not found: %s" % name)
    return fn(*args)


def _invoke_variants(sp, name, variants):
    fn = getattr(sp, name, None)
    if fn is None:
        raise AttributeError("method not found: %s" % name)
    signature = inspect.signature(fn)
    for args in variants:
        try:
            signature.bind(*args)
        except TypeError:
            continue
        return fn(*args)
    raise TypeError("unsupported signature for %s: %s" % (name, signature))


def _as_list(value):
    if isinstance(value, list):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, list) else [parsed]
        except (ValueError, TypeError):
            return [value]
    return []


def _as_extend(value):
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.strip():
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except (ValueError, TypeError):
            return {}
    return {}


def _call_method(sp, method, rest):
    """`rest` = 去掉 ext 之后的方法实参。"""
    if method in ("homeContent",):
        return _invoke_variants(sp, "homeContent", [(True,), ()])
    if method == "homeVideoContent":
        return _invoke(sp, "homeVideoContent")
    if method == "categoryContent":
        tid = rest[0] if len(rest) > 0 else ""
        pg = rest[1] if len(rest) > 1 else "1"
        extend = {}
        filter_flag = False
        # 引擎按 jar 的 4 参形态发：tid, pg, filter(bool), extend(obj)
        for candidate in rest[2:]:
            if isinstance(candidate, dict):
                extend = candidate
        if not extend:
            for candidate in rest[2:]:
                extend = _as_extend(candidate)
                if extend:
                    break
        for candidate in rest[2:]:
            if isinstance(candidate, bool):
                filter_flag = candidate
                break
        if not filter_flag:
            filter_flag = bool(extend)
        return _invoke(sp, "categoryContent", tid, (pg or "1"), filter_flag, extend)
    if method == "detailContent":
        ids = _as_list(rest[0] if len(rest) > 0 else "[]")
        return _invoke(sp, "detailContent", ids)
    if method == "searchContent":
        key = rest[0] if len(rest) > 0 else ""
        pg = rest[2] if len(rest) > 2 and str(rest[2]).strip() else "1"
        return _invoke_variants(sp, "searchContent", [(key, False, str(pg)), (key, False), (key,)])
    if method == "playerContent":
        flag = rest[0] if len(rest) > 0 else ""
        pid = rest[1] if len(rest) > 1 else ""
        vip = _as_list(rest[2] if len(rest) > 2 else "[]")
        return _invoke(sp, "playerContent", flag, pid, vip)
    if method == "liveContent":
        return _invoke(sp, "liveContent", rest[0] if len(rest) > 0 else "")
    raise SystemExit("unknown method: %s" % method)


def _serialize_raw(result):
    if isinstance(result, str):
        return result
    return json.dumps(result, ensure_ascii=False)


_INSTANCES = {}


def _acquire(ns, class_name, ext):
    key = (class_name, ext or "")
    sp = _INSTANCES.pop(key, None)
    if sp is None:
        sp = _new_instance(ns, class_name)
        # init 是必需步骤；签名不接受 ext 的脚本（少数）退回无参调用
        fn = getattr(sp, "init", None)
        if fn is not None:
            try:
                inspect.signature(fn).bind(ext)
                fn(ext)
            except TypeError:
                fn()
    return key, sp


def _release(key, sp, broken):
    if broken:
        return
    if len(_INSTANCES) > 64:
        _INSTANCES.clear()
    _INSTANCES[key] = sp


def _serve(py_path, class_name):
    ns = _load_script(py_path)
    _REAL_OUT.write(json.dumps({"ready": True}) + "\n")
    _REAL_OUT.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = ""
        ok = False
        data = ""
        try:
            req = json.loads(line)
            if not isinstance(req, dict):
                raise ValueError("bad request")
            if req.get("quit"):
                break
            req_id = str(req.get("id", ""))
            method = str(req.get("method", ""))
            args = req.get("args") or []
            if not isinstance(args, list):
                args = [args]
            if method == "__ping__":
                ok = True
            else:
                ext = args[0] if args else ""
                key, sp = _acquire(ns, class_name, "" if ext is None else str(ext))
                broken = False
                try:
                    data = _serialize_raw(_call_method(sp, method, args[1:] if len(args) > 1 else []))
                    ok = True
                except BaseException:
                    broken = True
                    raise
                finally:
                    _release(key, sp, broken)
        except SystemExit as e:
            data = "SystemExit: %s" % e
        except BaseException as e:  # noqa: BLE001 蜘蛛任何异常都不能拖垮常驻进程
            data = "%s: %s" % (type(e).__name__, e)
            _fail(e)
        _REAL_OUT.write(json.dumps({"id": req_id, "ok": ok, "data": data}, ensure_ascii=False) + "\n")
        _REAL_OUT.flush()


def main():
    # 蜘蛛的 print() → stderr；信封仍走 _REAL_OUT（真正的 stdout 句柄）
    sys.stdout = sys.stderr
    if len(sys.argv) >= 4 and sys.argv[1] == "-serve":
        try:
            _serve(sys.argv[2], sys.argv[3])
        except BaseException as e:  # noqa: BLE001
            _fail(e)
            _REAL_OUT.write(json.dumps({"ready": False, "error": "%s: %s" % (type(e).__name__, e)}) + "\n")
            _REAL_OUT.flush()
            sys.exit(1)
        return
    raise SystemExit("usage: runner.py -serve <pyPath> <className>")


if __name__ == "__main__":
    main()
