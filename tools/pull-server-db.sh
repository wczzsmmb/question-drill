#!/usr/bin/env bash
# 把线上库整份拉回本地保存（只备份，不动本地 data/kaoyan.db）
#
#   npm run pull:db            # → data/backups/kaoyan-server-<时间>.db
#   npm run pull:db -- --replace-local   # 拉回来后覆盖本地 data/kaoyan.db（本地练习记录会被线上覆盖）
#
# 线上库在 WAL 模式下运行，直接 cp 会漏写入，所以远端用 sqlite3 .backup 做一致快照，
# 再校验 integrity_check 才传回来。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

HOST="${DEPLOY_HOST:-aliyun}"
SITE="${DEPLOY_SITE:-shuati.wczzs.cn}"
REMOTE_DIR="${DEPLOY_DIR:-/www/wwwroot/$SITE/app}"
LOCAL_DIR="$ROOT/data/backups"
TS="$(date +%y%m%d-%H%M%S)"
NAME="kaoyan-server-$TS.db"

REPLACE=0
for arg in "$@"; do
  case "$arg" in
    --replace-local) REPLACE=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg" >&2; exit 1 ;;
  esac
done

mkdir -p "$LOCAL_DIR"

echo "==> 1/3 远端一致快照"
ssh "$HOST" "set -e; cd '$REMOTE_DIR'; sqlite3 data/kaoyan.db \".backup '/tmp/$NAME'\" ; sqlite3 '/tmp/$NAME' 'pragma integrity_check;'"

echo "==> 2/3 拉回本地"
scp -q "$HOST:/tmp/$NAME" "$LOCAL_DIR/$NAME"
ssh "$HOST" "rm -f '/tmp/$NAME'"

echo "==> 3/3 落地清理（WAL 模式读一遍会生成 -wal/-shm，统一收成单文件）"
TMP="$(mktemp -d)"
sqlite3 "$LOCAL_DIR/$NAME" ".backup '$TMP/$NAME'"
rm -f "$LOCAL_DIR/$NAME"* 
mv "$TMP/$NAME" "$LOCAL_DIR/$NAME"
rm -rf "$TMP"
# 快照文件统一改成 rollback 日志模式，避免以后每读一次就冒出 -wal/-shm
sqlite3 "$LOCAL_DIR/${NAME}" "pragma journal_mode=delete;" >/dev/null
rm -f "$LOCAL_DIR/${NAME}-wal" "$LOCAL_DIR/${NAME}-shm"

if [ "$REPLACE" = 1 ]; then
  echo "==> 覆盖本地库 data/kaoyan.db（旧库先留一份 kaoyan-local-before-pull）"
  cp data/kaoyan.db "data/backups/kaoyan-local-before-pull-$TS.db"
  rm -f data/kaoyan.db-wal data/kaoyan.db-shm
  cp "$LOCAL_DIR/$NAME" data/kaoyan.db
fi

echo "==> 完成：data/backups/${NAME}（$(du -h "$LOCAL_DIR/${NAME}" | cut -f1)）"
sqlite3 -header -column "$LOCAL_DIR/$NAME" \
  "select (select count(*) from papers) papers, (select count(*) from questions) qs,
    (select count(*) from practice_sessions) sessions, (select count(*) from question_attempts) attempts,
    (select count(*) from cards) cards, (select count(*) from annotations) annotations;"