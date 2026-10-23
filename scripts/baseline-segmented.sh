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
#   bash scripts/baseline-segmented.sh                    # 默认：日常档、每批 100 源、auto 链
#   PROFILE=night bash scripts/baseline-segmented.sh      # 闲时档（带宽 60%、并发更高、更快）
#   PER=40 CONC=1 bash scripts/baseline-segmented.sh
#   TAGPREFIX=x ONLY_FILE=tmp/ids.txt bash scripts/baseline-segmented.sh   # 只跑清单里的源
#
# ★ **两档护栏**（2026-10-24 用户拍板）——差别只在「抢多少带宽/并发」，纪律完全相同：
#   | 档位 | 带宽占比 | 客户端并发 CONC | 服务端并发上限 | 单主机 | 目标耗时 |
#   |---|---|---|---|---|---|
#   | `day`   日常档 | 40%（100Mbps 线路 ≈ 5.0MB/s） | 4（可调 4~8）  | 8  | 2 | ~45 分钟 |
#   | `night` 闲时档 | 60%（≈ 7.5MB/s）              | 12（可调 8~16）| 16 | 3 | ~30 分钟 |
#   ⇒ 白天/用户在用机器时跑 `day`；深夜机器空闲跑 `night`。超时风险大就往下调 CONC。
#
# 环境变量：
#   PROFILE     day|night（默认 day）
#   PER         每段源数（默认 100 —— 2026-10-24 用户要求「每批 100」）
#   CONC        客户端并发（档位默认；站点抖动大时往下调）
#   NET_CONC    服务端全局并发上限（档位默认）
#   PER_HOST    服务端单主机并发上限（档位默认）
#   RATIO       带宽占线路百分比（档位默认；40 / 60）
#   LINK_MBPS   线路带宽 Mbps（默认 100）
#   MAX_BPS     直接指定字节/秒上限（默认按 LINK_MBPS×RATIO 算）
#   MAXCATS     发现链最多试几个分类（默认 6）
#   PORT_BASE   起始端口（默认 3570；每段 +1）—— **绝不用 3000，那是用户自己在用的实例**
#   TAGPREFIX   段标签前缀（默认 fb；产物 data/baseline/<前缀>N.json）
#   CHAIN       auto|search|explore|both（默认 auto＝按源自身入口能力选链）
#   ONLY_FILE   只跑这个文件里列出的源 id（每行一个）
#   DATA_DIR    临时数据目录（默认 tmp/e2e-<前缀>；会种入 kv/overlay/cookies 的**副本**）
#   HEARTBEAT   心跳秒（默认 30）
#   STALL       停滞中止秒（默认 300）
# ============================================================================
export PATH="/usr/bin:/bin:$PATH"
cd "$(dirname "$0")/.." || exit 1

PROFILE=${PROFILE:-day}
PORT_BASE=${PORT_BASE:-3570}
PER=${PER:-100}
TAGPREFIX=${TAGPREFIX:-fb}
CHAIN=${CHAIN:-auto}
HEARTBEAT=${HEARTBEAT:-30}
STALL=${STALL:-300}
LINK_MBPS=${LINK_MBPS:-100}
MAXCATS=${MAXCATS:-6}

case "$PROFILE" in
  day)
    RATIO=${RATIO:-40}; NET_CONC=${NET_CONC:-8}; CONC=${CONC:-4}; PER_HOST=${PER_HOST:-2}; TARGET_MIN=${TARGET_MIN:-45}
    ;;
  night)
    RATIO=${RATIO:-60}; NET_CONC=${NET_CONC:-16}; CONC=${CONC:-12}; PER_HOST=${PER_HOST:-3}; TARGET_MIN=${TARGET_MIN:-30}
    ;;
  *)
    echo "❌ PROFILE 只支持 day|night，实得 $PROFILE"; exit 2 ;;
esac
# 带宽上限（字节/秒）= 线路 Mbps × 占比 ÷ 8
MAX_BPS=${MAX_BPS:-$(( LINK_MBPS * 1000000 / 8 * RATIO / 100 ))}
DATA_DIR=${DATA_DIR:-tmp/e2e-$TAGPREFIX}
ONLY_FILE=${ONLY_FILE:-}

echo "===== 全量基线 · 档位 $PROFILE ====="
echo "  护栏：带宽 ${RATIO}%（${MAX_BPS} B/s）· 服务端并发 ${NET_CONC} · 单主机 ${PER_HOST} · 客户端并发 ${CONC} · 每批 ${PER} 源 · 链 ${CHAIN} · 目标 ~${TARGET_MIN} 分钟"
echo "  端口自 $((PORT_BASE + 1)) 起（**绝不用 3000**）· 数据目录 $DATA_DIR"

mkdir -p "$DATA_DIR"
# ★ 必须把**源变量 / 导入源覆盖层 / Cookie** 做副本喂给临时实例：
#   否则依赖源变量或导入源的源会**假失败**（历史上 Linpx 就是这么被误判的）。
cp -f data/kv.json "$DATA_DIR/" 2>/dev/null
cp -f data/imported-sources.json "$DATA_DIR/" 2>/dev/null
cp -f data/cookies.json "$DATA_DIR/" 2>/dev/null

# ★ **支持跨调用续跑**：本机后台进程会随工具调用结束被回收（见 `docs/live/notes-env.md`），
#   一次 Bash 调用最长 10 分钟 ⇒ 45 分钟的全量跑不完。改成「每次调用跑 MAX_SEG 段」，
#   下次用 `SEG_START` 接着跑（offset 由段号算出，端口也由段号决定 ⇒ 可复现、不串台）。
#   SEG_START=1 MAX_SEG=2 bash scripts/baseline-segmented.sh   # 跑第 1~2 段
#   SEG_START=3 MAX_SEG=2 bash scripts/baseline-segmented.sh   # 接着跑第 3~4 段
SEG_START=${SEG_START:-1}
MAX_SEG=${MAX_SEG:-40}
seg=$((SEG_START - 1))
n=0
while [ $n -lt "$MAX_SEG" ] && [ $seg -lt 40 ]; do
  seg=$((seg + 1))
  n=$((n + 1))
  tag="$TAGPREFIX$seg"
  port=$((PORT_BASE + seg))
  # ★ 护栏 env 必须挂在**启动服务**这条命令上（网络请求发生在服务端进程里，不是基线脚本里）
  PORT=$port YUEDU_DATA_DIR="$DATA_DIR" YUEDU_BOOK_DIR=data/sources/book-482 \
    YUEDU_WEB_DIST=apps/web/dist \
    YUEDU_NET_MAX_CONCURRENT=$NET_CONC YUEDU_NET_MAX_PER_HOST=$PER_HOST \
    YUEDU_NET_MAX_BPS=$MAX_BPS \
    node apps/desktop/server-bundle.mjs > "tmp/srv-$tag.log" 2>&1 &
  pid=$!

  # ★ **就绪门**（别用固定 sleep）：日志出现 `server listening` **不等于** `/api/sources` 已可服务。
  #   实测踩过：sleep 6s 后基线拿到 **0 个源**、秒写空结果，看着「跑完了」其实什么都没跑。
  ready=0
  for _ in $(seq 1 60); do
    # ⚠️ 变量名别用 `n` —— 外层段计数器就叫 `n`，会被这里的赋值覆盖（踩过：段预算直接失效）
    cnt=$(curl -s -m 4 --noproxy '*' "http://127.0.0.1:$port/api/sources" 2>/dev/null | python -c "
import json,sys
try: print(len(json.load(sys.stdin).get('sources',[])))
except Exception: print(0)
" 2>/dev/null)
    if [ "${cnt:-0}" -gt 0 ]; then ready=1; echo "  $tag 就绪：$cnt 个源"; break; fi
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
    --chain "$CHAIN" --concurrency "$CONC" --max-cats "$MAXCATS" --quiet \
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
echo "ALL_DONE segs=$SEG_START~$seg（本轮跑 $n 段）$(date +%H:%M:%S)"
if [ "$SEG_START" -le "$seg" ] && [ "$n" -ge "$MAX_SEG" ]; then
  echo "  ⇒ 还有后续段：SEG_START=$((seg + 1)) MAX_SEG=$MAX_SEG bash scripts/baseline-segmented.sh"
fi
