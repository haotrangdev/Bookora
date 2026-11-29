#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${IMAGE:?}"

dc() { IMAGE_TAG=$1 docker compose "${@:2}"; }

check() {
  curl -fsS --retry 10 --retry-delay 3 --retry-all-errors http://127.0.0.1:3000/health >/dev/null
  curl -fsS http://127.0.0.1:3000/api/books >/dev/null
}

backup() {
  mkdir -p backups
  dc "$1" run --rm -T backup | gzip >"backups/$(date -u +%Y%m%dT%H%M%SZ)-pre-$1.sql.gz"
  ls -t backups/*.gz | tail -n +11 | xargs -r rm
}

restore() {
  [ -s .current ] || { echo "chưa có bản nào chạy trước đó để khôi phục" >&2; exit 1; }
  dc "$(cat .current)" up -d --wait api
  echo "đã khôi phục $(cat .current)"
}

rollback() {
  [ -s .previous ] || { echo "không có bản trước để rollback" >&2; exit 1; }
  prev=$(cat .previous)
  dc "$prev" up -d --wait api
  cp .current .previous
  echo "$prev" >.current
  echo "đã rollback về $prev"
}

case "${1:?deploy|rollback}" in
  deploy)
    tag=${2:?tag}
    migrate=${3:-1}
    dc "$tag" pull api
    if [ "$migrate" = 1 ]; then
      backup "$tag"
      dc "$tag" run --rm migrate
    fi
    if dc "$tag" up -d --wait api && check; then
      [ "$(cat .current 2>/dev/null)" = "$tag" ] || cp .current .previous 2>/dev/null || true
      echo "$tag" >.current
    else
      dc "$tag" logs --tail 100 api || true
      restore
      exit 1
    fi
    ;;
  rollback) rollback ;;
esac
