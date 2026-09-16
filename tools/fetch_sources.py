#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从「阅读 - 源仓库」(https://www.yckceo.com/yuedu/) 批量抓取 书源 / 订阅源 JSON。

── 这个脚本在做什么（0 基础版说明）──────────────────────────────────
源仓库的每个源都有一个「详情页」，比如：
    https://www.yckceo.com/yuedu/shuyuan/content/id/7688.html
页面里有一段 <pre id="jsonpre"> ... </pre>，里面就是 Legado 能直接导入的源 JSON。

所以抓取分两步：
  第 1 步：翻「列表页」，把所有源的 id 收集起来（一页 100 个）
  第 2 步：逐个打开「详情页」，把 <pre id="jsonpre"> 里的 JSON 抠出来存成文件

── 怎么用 ──────────────────────────────────────────────────────────
    # 抓书源，只抓前 3 页（约 300 个），先看看效果
    python tools/fetch_sources.py --type book --pages 3

    # 抓订阅源，全部（330 个）
    python tools/fetch_sources.py --type rss --pages all

    # 抓全部书源（5688 个，会比较慢，约 30~50 分钟）
    python tools/fetch_sources.py --type book --pages all

抓下来的文件在：
    tests/fixtures/sources/book/     （书源，每个源一个 .json 文件）
    tests/fixtures/sources/rss/      （订阅源）
    tests/fixtures/sources/book/_index.json   （汇总索引，方便统计）
"""

import argparse
import html
import json
import re
import sys
import time
import urllib.request
import urllib.error
from pathlib import Path

# Windows 控制台中文乱码问题，强制 UTF-8 输出
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

BASE = "https://www.yckceo.com/yuedu"
# 两个分类的真实路径（已实测确认）
CATEGORY = {
    "book": "shuyuan",   # 书源：5688 个
    "rss": "rss",        # 订阅源：330 个
}
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0"

# 详情页里装 JSON 的容器（已实测确认）
PRE_RE = re.compile(r'<pre[^>]*id=["\']jsonpre["\'][^>]*>(.*?)</pre>', re.S | re.I)
# 列表页里的详情页链接
ID_RE = re.compile(r"content/id/(\d+)\.html")


def get(url: str, timeout: int = 30, retry: int = 3) -> str | None:
    """下载一个网页，失败自动重试几次。"""
    for attempt in range(1, retry + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="ignore")
        except Exception as e:
            if attempt == retry:
                print(f"    [失败] {url} -> {e}")
                return None
            time.sleep(1.5 * attempt)
    return None


def collect_ids(category: str, max_pages) -> list[str]:
    """翻列表页，收集所有源的 id。max_pages 为整数表示只翻前 N 页，'all' 表示全部。"""
    ids: list[str] = []
    page = 1
    while True:
        url = f"{BASE}/{category}/index.html?page={page}"
        text = get(url)
        if not text:
            break
        found = ID_RE.findall(text)
        if not found:
            break
        # 去重（列表页可能有重复链接）
        for i in found:
            if i not in ids:
                ids.append(i)
        print(f"  列表页 {page}: 累计 {len(ids)} 个源")
        # 判断要不要继续翻页
        if max_pages != "all" and page >= int(max_pages):
            break
        # 没有「下一页」的链接就说明到头了
        if f"page={page + 1}" not in text:
            break
        page += 1
        time.sleep(0.4)  # 礼貌抓取，别把人家服务器搞崩
    return ids


def extract_json(page_html: str):
    """从详情页 HTML 里抠出 JSON。返回 (python对象, 原文字符串) 或 (None, None)。"""
    m = PRE_RE.search(page_html)
    if not m:
        return None, None
    raw = m.group(1)
    raw = re.sub(r"<[^>]+>", "", raw)      # 去掉可能混入的 HTML 标签
    raw = html.unescape(raw).strip()        # &quot; &amp; 之类还原成正常字符
    if not raw:
        return None, None
    try:
        return json.loads(raw), raw
    except Exception:
        return None, raw


def build_index_entry(sid: str, dest: Path, obj) -> dict:
    """给抓到的源生成一条索引记录（统计用，挑测试样本时要用）。"""
    if not isinstance(obj, dict):
        return {"id": sid, "file": dest.name, "note": "非对象（数组或字符串）"}
    return {
        "id": sid,
        "file": dest.name,
        "name": obj.get("bookSourceName") or obj.get("sourceName") or "",
        "url": obj.get("bookSourceUrl") or obj.get("sourceUrl") or "",
        "type": obj.get("bookSourceType"),
        "isJsSource": bool(obj.get("mainJs")),
        "hasRuleSearch": bool(obj.get("ruleSearch")),
        "hasRuleExplore": bool(obj.get("ruleExplore")),
        "topKeys": sorted(obj.keys()),
    }


def rebuild_index(out_dir: Path) -> list:
    """扫描目录里所有源文件，重建索引。断点续传也能拿到完整列表。"""
    entries = []
    for p in sorted(out_dir.glob("*.json")):
        if p.name == "_index.json":
            continue
        try:
            obj = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            entries.append({"id": p.stem, "file": p.name, "note": "读取/解析失败"})
            continue
        entries.append(build_index_entry(p.stem, p, obj))
    return entries


def main():
    ap = argparse.ArgumentParser(description="抓取 Legado 书源 / 订阅源")
    ap.add_argument("--type", choices=["book", "rss"], required=True, help="book=书源, rss=订阅源")
    ap.add_argument("--pages", default="3", help="抓前 N 页，或 all 抓全部（默认 3）")
    ap.add_argument("--delay", type=float, default=0.35, help="每个源之间的间隔秒数（默认 0.35）")
    ap.add_argument("--out", default=None, help="输出目录，默认 tests/fixtures/sources/<type>")
    args = ap.parse_args()

    category = CATEGORY[args.type]
    out_dir = Path(args.out) if args.out else Path("tests/fixtures/sources") / args.type
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"[1/2] 收集 {args.type} 源 id（分类: {category}）...")
    ids = collect_ids(category, args.pages)
    print(f"     共收集到 {len(ids)} 个 id\n")

    print(f"[2/2] 逐个下载详情页并提取 JSON -> {out_dir}")
    ok, fail, skipped = 0, 0, 0
    index = []

    for n, sid in enumerate(ids, 1):
        dest = out_dir / f"{sid}.json"
        if dest.exists():          # 已抓过的跳过，方便断点续传
            skipped += 1
            continue

        page = get(f"{BASE}/{category}/content/id/{sid}.html")
        if not page:
            fail += 1
            continue

        obj, raw = extract_json(page)
        if obj is None:
            fail += 1
            if n % 20 == 0:
                print(f"   进度 {n}/{len(ids)}  成功 {ok}  失败 {fail}")
            continue

        dest.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
        ok += 1

        # 顺手记一些统计信息，后面挑测试样本要用
        index.append(build_index_entry(sid, dest, obj))

        if n % 20 == 0 or n == len(ids):
            print(f"   进度 {n}/{len(ids)}  成功 {ok}  失败 {fail}  跳过 {skipped}")
        time.sleep(args.delay)

    # 断点续传时，之前抓过的源被 skip 掉、不会进 index，
    # 所以最后统一从磁盘全量重建一次，保证索引和实际文件一一对应。
    index = rebuild_index(out_dir)

    (out_dir / "_index.json").write_text(
        json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(f"\n完成：成功 {ok}，失败 {fail}，已存在跳过 {skipped}")
    print(f"源目录：{out_dir.resolve()}")
    print(f"汇总索引：{(out_dir / '_index.json').resolve()}")


if __name__ == "__main__":
    main()
