#!/usr/bin/env bash
# 部署到阿里云（生产构建）：shuati.wczzs.cn
#
#   npm run deploy                # 只传代码包（不含 node_modules、不含数据库）
#   npm run deploy -- --with-data # 代码包之外，另传一个数据库快照包覆盖服务器数据（谨慎）
#   npm run deploy -- --db-only   # 只传数据库快照包（换数据但不改代码）
#
# 依赖：本机 `ssh aliyun` 免密可用；服务器有 /www/server/nodejs/v22.21.1 与宝塔 nginx。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

HOST="${DEPLOY_HOST:-aliyun}"
SITE="${DEPLOY_SITE:-shuati.wczzs.cn}"
REMOTE_DIR="${DEPLOY_DIR:-/www/wwwroot/$SITE/app}"
PORT="${DEPLOY_PORT:-8790}"
NODE_PREFIX="${DEPLOY_NODE_PREFIX:-/www/server/nodejs/v22.21.1/bin}"
NGINX_CONF="/www/server/panel/vhost/nginx/$SITE.conf"
CERT_DIR="/www/server/panel/vhost/cert/$SITE"
APP_NAME="shuati"
STAGE="$ROOT/.deploy"
APP_TAR="/tmp/$SITE-app.tar.gz"
DB_TAR="/tmp/$SITE-db.tar.gz"

WITH_DATA=0
DB_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --with-data) WITH_DATA=1 ;;
    --db-only) DB_ONLY=1 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg" >&2; exit 1 ;;
  esac
done

# ── 代码包：只有构建产物 + 运行清单，绝不打包 node_modules / 数据库 ──────────
if [ "$DB_ONLY" = 0 ]; then
  echo "==> 1/5 本地生产构建"
  npm run build >/dev/null
  test -f server/dist/index.js
  test -f client/dist/index.html

  echo "==> 2/5 组装代码包（无 node_modules、无数据库）"
  rm -rf "$STAGE"
  mkdir -p "$STAGE/app/server/dist" "$STAGE/app/client"
  cp -R client/dist "$STAGE/app/client/dist"
  cp server/dist/index.js "$STAGE/app/server/dist/index.js"
  # 账号管理 CLI（手动建号用，没有注册接口）
  cp server/dist/user.js "$STAGE/app/server/dist/user.js"

  cat > "$STAGE/app/package.json" <<'JSON'
{
  "name": "kaoyan-politics-server",
  "private": true,
  "type": "module",
  "dependencies": { "better-sqlite3": "^13.1.1" }
}
JSON

  cat > "$STAGE/app/ecosystem.config.cjs" <<EOF
module.exports = {
  apps: [
    {
      name: '$APP_NAME',
      script: 'server/dist/index.js',
      cwd: __dirname,
      interpreter: '$NODE_PREFIX/node',
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: '$PORT',
        LOG_LEVEL: 'warn',
        SEED_DEMO: '0',
      },
      max_memory_restart: '500M',
      time: true,
      out_file: './logs/out.log',
      error_file: './logs/err.log',
      merge_logs: true,
    },
  ],
};
EOF

  tar czf "$APP_TAR" -C "$STAGE/app" .
  echo "    代码包 $(du -h "$APP_TAR" | cut -f1)：client/dist $(du -sh client/dist | cut -f1) + server/dist/index.js $(du -h server/dist/index.js | cut -f1)"
fi

# ── 数据库包：单独一个 tar，只在首次部署 / --with-data / --db-only 时上传 ──────
REMOTE_HAS_DB="no"
if ssh "$HOST" "test -f '$REMOTE_DIR/data/kaoyan.db'" 2>/dev/null; then REMOTE_HAS_DB="yes"; fi

SEND_DB=0
if [ "$WITH_DATA" = 1 ] || [ "$DB_ONLY" = 1 ]; then
  SEND_DB=1
elif [ "$REMOTE_HAS_DB" = "no" ]; then
  SEND_DB=1
fi

if [ "$SEND_DB" = 1 ]; then
  echo "==> 数据库快照 $(du -h data/kaoyan.db | cut -f1)（远程原本：${REMOTE_HAS_DB}）"
  rm -rf "$STAGE/db"
  mkdir -p "$STAGE/db/data/attachments" "$STAGE/db/data/backups"
  # 快照必须跟线上库文件解耦：先把 db + wal + shm 整体拷到临时目录，
  # 在副本上做 .backup（WAL 会在副本里落定）。直接 cp 主库会漏 WAL 写入，
  # 直接对线上文件开 sqlite 也可能把在跑的库搅坏。
  if command -v sqlite3 >/dev/null 2>&1; then
    SNAP_TMP="$(mktemp -d)"
    cp data/kaoyan.db "$SNAP_TMP/kaoyan.db"
    [ -f data/kaoyan.db-wal ] && cp data/kaoyan.db-wal "$SNAP_TMP/kaoyan.db-wal"
    [ -f data/kaoyan.db-shm ] && cp data/kaoyan.db-shm "$SNAP_TMP/kaoyan.db-shm"
    rm -f "$STAGE/db/data/kaoyan.db"
    sqlite3 "$SNAP_TMP/kaoyan.db" ".backup '$STAGE/db/data/kaoyan.db'"
    rm -rf "$SNAP_TMP"
    sqlite3 "$STAGE/db/data/kaoyan.db" "pragma integrity_check;" | head -1 | grep -qx ok || {
      echo "    数据库快照 integrity_check 未通过，中止部署" >&2; exit 1; }
  else
    cp data/kaoyan.db "$STAGE/db/data/kaoyan.db"
  fi
  if [ -d data/attachments ] && [ -n "$(ls -A data/attachments 2>/dev/null)" ]; then
    cp -R data/attachments/. "$STAGE/db/data/attachments/"
  fi
  tar czf "$DB_TAR" -C "$STAGE/db" .
  echo "    数据库包 $(du -h "$DB_TAR" | cut -f1)"
else
  echo "==> 跳过数据库：服务器已有 data/kaoyan.db（要覆盖加 --with-data）"
fi

# ── 上传与远端落地 ───────────────────────────────────────────────────────────
echo "==> 3/5 上传到 $HOST:/tmp"
if [ "$DB_ONLY" = 0 ]; then scp -q "$APP_TAR" "$HOST:/tmp/$(basename "$APP_TAR")"; fi
if [ "$SEND_DB" = 1 ]; then scp -q "$DB_TAR" "$HOST:/tmp/$(basename "$DB_TAR")"; fi

echo "==> 4/5 远端解包、装依赖、重载进程"
ssh "$HOST" bash -s <<EOF
set -euo pipefail
REMOTE_DIR='$REMOTE_DIR'
mkdir -p "\$REMOTE_DIR/logs" "\$REMOTE_DIR/data/attachments" "\$REMOTE_DIR/data/backups"

if [ '$DB_ONLY' = 0 ]; then
  tar xzf '$APP_TAR' -C "\$REMOTE_DIR"
fi
if [ '$SEND_DB' = 1 ]; then
  tar xzf '$DB_TAR' -C "\$REMOTE_DIR"
fi

cd "\$REMOTE_DIR"
chown -R root:root "\$REMOTE_DIR"

if [ '$DB_ONLY' = 0 ]; then
  # 依赖只在服务器上装，上传包里没有 node_modules
  '$NODE_PREFIX/npm' install --omit=dev --no-audit --no-fund --loglevel=error
  if '$NODE_PREFIX/pm2' describe '$APP_NAME' >/dev/null 2>&1; then
    '$NODE_PREFIX/pm2' reload ecosystem.config.cjs --update-env >/dev/null
  else
    '$NODE_PREFIX/pm2' start ecosystem.config.cjs >/dev/null
  fi
else
  # 只换了数据：重启一次让 SQLite 换库生效
  '$NODE_PREFIX/pm2' restart '$APP_NAME' --update-env >/dev/null
fi
'$NODE_PREFIX/pm2' save >/dev/null
EOF

# ── nginx：缺反向代理时按模板重写（有证书就写成 80 跳转 + 443 反代） ────────
echo "==> 5/5 nginx 反向代理"
HAS_CERT="no"
if ssh "$HOST" "test -f '$CERT_DIR/fullchain.pem' && test -f '$CERT_DIR/privkey.pem'"; then HAS_CERT="yes"; fi

if ssh "$HOST" "grep -q 'proxy_pass http://127.0.0.1:$PORT' '$NGINX_CONF'" 2>/dev/null; then
  echo "    已有反向代理配置，保持不动：$NGINX_CONF"
else
  ssh "$HOST" "test -f '$NGINX_CONF' && cp '$NGINX_CONF' '$NGINX_CONF.bak-\$(date +%y%m%d-%H%M)' || true"
  if [ "$HAS_CERT" = "yes" ]; then
    cat > /tmp/nginx-$SITE.conf <<CONF
# $SITE —— Node（pm2: ${APP_NAME}，127.0.0.1:${PORT}）+ Let's Encrypt 证书
# 证书续期：acme.sh 自带 crontab，install-cert 的 reloadcmd 会重载 nginx
# 本地模板由 tools/deploy.sh 生成，手改完记得同步回脚本

server
{
    listen 80;
    server_name $SITE;
    client_max_body_size 20m;

    # Let's Encrypt 校验目录（续期用），其余一律跳 https
    location ~ \.well-known {
        root $REMOTE_DIR/client/dist;
        allow all;
    }

    location / {
        return 301 https://\$host\$request_uri;
    }

    access_log  /www/wwwlogs/$SITE.log;
    error_log   /www/wwwlogs/$SITE.error.log;
}

server
{
    listen 443 ssl http2;
    server_name $SITE;
    client_max_body_size 20m;

    ssl_certificate    $CERT_DIR/fullchain.pem;
    ssl_certificate_key    $CERT_DIR/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers EECDH+CHACHA20:EECDH+CHACHA20-draft:EECDH+AES128:RSA+AES128:EECDH+AES256:RSA+AES256:!MD5;
    ssl_prefer_server_ciphers on;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 10m;
    add_header Strict-Transport-Security "max-age=31536000" always;

    # 前端静态资源与 API 都交给 Node
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
    }

    access_log  /www/wwwlogs/$SITE.log;
    error_log   /www/wwwlogs/$SITE.error.log;
}
CONF
  else
    cat > /tmp/nginx-$SITE.conf <<CONF
# $SITE —— 还没证书：只跑 80，交给 Node（pm2: ${APP_NAME}，127.0.0.1:${PORT}）
# 申请证书：见 README「部署到服务器」里的二行命令

server
{
    listen 80;
    server_name $SITE;
    client_max_body_size 20m;

    # Let's Encrypt 校验目录
    location ~ \.well-known {
        root $REMOTE_DIR/client/dist;
        allow all;
    }

    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 60s;
    }

    access_log  /www/wwwlogs/$SITE.log;
    error_log   /www/wwwlogs/$SITE.error.log;
}
CONF
  fi
  scp -q /tmp/nginx-$SITE.conf "$HOST:$NGINX_CONF"
  rm -f /tmp/nginx-$SITE.conf
  echo "    已写入 ${NGINX_CONF}（证书：${HAS_CERT}）"
fi
ssh "$HOST" 'nginx -t >/dev/null 2>&1 && nginx -s reload && echo "    nginx 已重载"'

echo "==> 验证"
ssh "$HOST" "curl -s -o /dev/null -w '    进程 127.0.0.1:$PORT  %{http_code}\n' http://127.0.0.1:$PORT/"
curl -s -o /dev/null -w "    https://$SITE  %{http_code}\n" "https://$SITE/" || true
curl -s -o /dev/null -w "    http://$SITE  %{http_code}\n" "http://$SITE/"
echo "完成。代码：$REMOTE_DIR · 数据：$REMOTE_DIR/data"
