#!/usr/bin/env bash
# ============================================================================
# 全量源基线 · 分段跑（yuedu_PC）
# ============================================================================
# 为什么必须分段：**#194** —— 服务端事件循环会被同步长阻塞打停（`spawnSync` 起 Chromium
# 单次最长 **25.1s**、L1 同步求值含同步 HTTP 单次最长 **27.1s**）。阻塞期间任何请求都进不来
# （连探活都超时），表现像「服务端拒绝新连接」，**不是**连接/端口耗尽、**不是**内存泄漏。
# ⇒ 每段换一个**全新实例**，把累积的阻塞与内存锯齿甩掉。
#
# 用法（全部可用环境变量覆盖）：
#   bash scripts/baseline-segmented.sh                    # 默认：全量 627 源、双链
#   PER=40 CONC=1 bash scripts/baseline-segmented.sh
#   TAGPREFIX=x ONLY_FILE=tmp/ids.txt bash scripts/baseline-segmented.sh   # 只跑清单里的源
#
# 环境变量：
#   PORT_BASE   起始端口（默认 3570；每段 +1）—— **绝不用 3000，那是用户自己在用的实例**
#   PER         每段源数（默认 60）
#   CONC        并发（默认 2；站点抖动大时降到 1）
#   TAGPREFIX   段标签前缀（默认 fb；产物 data/baseline/<前缀>N.json）
#   CHAIN       search|explore|both（默认 both）
#   ONLY_FILE   只跑这个文件里列出的源 id（每行一个）
#   DATA_DIR    临时数据目录（默认 tmp/e2e-<前缀>；会种入 kv/overlay/cookies 的**副本**）
#   HEARTBEAT   心跳秒（默认 30）
#   STALL       停滞中止秒（默认 300）
# ============================================================================
export PATH="/usr/bin:/bin:$PATH"
cd "$(dirname "$0")/.." || exit 1

PORT_BASE=${PORT_BASE:-3570}
PER=${PER:-60}
CONC=${CONC:-2}
TAGPREFIX=${TAGPREFIX:-fb}
CHAIN=${CHAIN:-both}
HEARTBEAT=${HEARTBEAT:-30}
STALL=${STALL:-300}
DATA_DIR=${DATA_DIR:-tmp/e2e-$TAGPREFIX}
ONLY_FILE=${ONLY_FILE:-}

mkdir -p "$DATA_DIR"
# ★ 必须把**源变量 / 导入源覆盖层 / Cookie** 做副本喂给临时实例：
#   否则依赖源变量或导入源的源会**假失败**（历史上 Linpx 就是这么被误判的）。
cp -f data/kv.json "$DATA_DIR/" 2>/dev/null
cp -f data/imported-sources.json "$DATA_DIR/" 2>/dev/null
cp -f data/cookies.json "$DATA_DIR/" 2>/dev/null

seg=0
port=$PORT_BASE
while [ $seg -lt 40 ]; do
  seg=$((seg + 1))
  tag="$TAGPREFIX$seg"
  port=$((port + 1))
  PORT=$port YUEDU_DATA_DIR="$DATA_DIR" YUEDU_BOOK_DIR=data/sources/book-482 \
    YUEDU_WEB_DIST=apps/web/dist \
    YUEDU_NET_MAX_CONCURRENT=6 YUEDU_NET_MAX_PER_HOST=2 \
    node apps/desktop/server-bundle.mjs > "tmp/srv-$tag.log" 2>&1 &
  pid=$!

  # ★ **就绪门**（别用固定 sleep）：日志出现 `server listening` **不等于** `/api/sources` 已可服务。
  #   实测踩过：sleep 6s 后基线拿到 **0 个源**、秒写空结果，看着「跑完了」其实什么都没跑。
  ready=0
  for _ in $(seq 1 60); do
    n=$(curl -s -m 4 --noproxy '*' "http://127.0.0.1:$port/api/sources" 2>/dev/null | python -c "
import json,sys
try: print(len(json.load(sys.stdin).get('sources',[])))
except Exception: print(0)
" 2>/dev/null)
    if [ "${n:-0}" -gt 0 ]; then ready=1; echo "  $tag 就绪：$n 个源"; break; fi
    sleep 1
  done
  if [ "$ready" != "1" ]; then
    echo "  ❌ $tag 60s 内未就绪 ⇒ 跳过本段"
    taskkill //PID "$pid" //F > /dev/null 2>&1
    continue
  fi

  # 段参数：ONLY_FILE 优先（复跑清单），否则按 offset/limit 切片
  if [ -n "$ONLY_FILE" ]; then
    ALL=$(wc -l < "$ONLY_FILE")
    sed -n "$(((seg - 1) * PER + 1)),$((seg * PER))p" "$ONLY_FILE" > "tmp/_ids-$tag.txt"
    SEL="--only-file tmp/_ids-$tag.txt"
  else
    SEL="--offset $(((seg - 1) * PER)) --limit $PER"
  fi

  BASE="http://127.0.0.1:$port" node scripts/baseline.mjs $SEL \
    --chain "$CHAIN" --concurrency "$CONC" --quiet \
    --heartbeat-sec "$HEARTBEAT" --stall-abort-sec "$STALL" --tag "$tag" \
    > "tmp/baseline-$tag.log" 2>&1
  code=$?
  got=$(python -c "
import json
try: print(len(json.load(open('data/baseline/$tag.json',encoding='utf-8'))['sources']))
except Exception: print(-1)
" 2>/dev/null)
  echo "段 $tag 实跑 ${got:-?} 源 exit=$code $(date +%H:%M:%S)"

  taskkill //PID "$pid" //F > /dev/null 2>&1
  lp=$(netstat -ano 2>/dev/null | grep ":$port.*LISTENING" | awk '{print $5}' | head -1)
  [ -n "$lp" ] && taskkill //PID "$lp" //F > /dev/null 2>&1

  # 停滞退出（3）：把 partial 当结果收下，从已完成数**续跑**（换新实例）
  if [ "$code" = "3" ]; then
    pd=$(grep -o 'PARTIAL_DONE=[0-9]*' "tmp/baseline-$tag.log" | tail -1 | cut -d= -f2)
    echo "  ⚠️ $tag 命中停滞保护（已完成 ${pd:-0} 源）⇒ 换新实例续跑"
    cp -f "data/baseline/$tag.partial.json" "data/baseline/$tag.json" 2>/dev/null
    seg=$((seg - 1))   # 该段没跑满，不推进
    continue
  fi
  # 提前收尾：段不满（说明后面没源了）
  if [ "${got:--1}" -lt 0 ] || [ "${got:-0}" = "0" ]; then
    echo "  段为空 ⇒ 已到末尾，停止"
    [ -n "$ONLY_FILE" ] || break
  elif [ -z "$ONLY_FILE" ] && [ "${got:-0}" -lt "$PER" ]; then
    echo "  段不满 ⇒ 已到末尾，停止"; break
  fi
  if [ -n "$ONLY_FILE" ] && [ "$seg" -ge $(((ALL + PER - 1) / PER)) ]; then
    echo "  ONLY_FILE 已跑完"; break
  fi
  sleep 3
done
echo "ALL_DONE segs=$seg $(date +%H:%M:%S)"
