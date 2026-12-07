#!/bin/sh
# Backup de todas as empresas (docs/08 §8): pg_dump -Fc diário, um arquivo por banco, e limpeza dos mais antigos que
# KEEP_DAYS. Bancos: PGDATABASE (primeira empresa), PGDATABASE_admin (central) e PGDATABASE_e_* (demais empresas).
# Uso no container `backup` (imagem postgres): `sh /backup.sh` fica em loop; `sh /backup.sh once` faz um agora.
# Variáveis: PGHOST, PGUSER, PGPASSWORD, PGDATABASE (padrão do libpq), KEEP_DAYS (14), BACKUP_HOUR (3), TZ.
# MEDIA_DIR (opcional): pasta das fotos, copiada para $BACKUP_DIR/media (só as novas; nomes únicos que não mudam).
set -eu

BACKUP_DIR=${BACKUP_DIR:-/backups}
KEEP_DAYS=${KEEP_DAYS:-14}
BACKUP_HOUR=${BACKUP_HOUR:-3}

run_backup() {
  stamp=$(date +%Y-%m-%d_%H%M)
  failed=0
  databases=$(psql -d postgres -Atc "select datname from pg_database where datname ~ '^${PGDATABASE}(_admin|_e_[0-9a-f]+)?\$' order by 1") || return 1
  for db in $databases; do
    file="$BACKUP_DIR/$db-$stamp.dump"
    if pg_dump -Fc -d "$db" -f "$file.tmp" && mv "$file.tmp" "$file"; then
      echo "$(date '+%F %T') backup ok: $file"
    else
      echo "$(date '+%F %T') backup FALHOU: $db" >&2
      failed=1
    fi
  done
  # com falha, não apaga os antigos: podem ser a última cópia boa
  if [ "$failed" = 0 ]; then
    find "$BACKUP_DIR" -maxdepth 1 -name "${PGDATABASE}*.dump" -mtime +"$KEEP_DAYS" -delete
  fi
  if [ -n "${MEDIA_DIR:-}" ] && [ -d "$MEDIA_DIR" ]; then
    mkdir -p "$BACKUP_DIR/media"
    for m in "$MEDIA_DIR"/*.webp; do
      [ -e "$m" ] && [ ! -e "$BACKUP_DIR/media/${m##*/}" ] && cp "$m" "$BACKUP_DIR/media/"
    done
    echo "$(date '+%F %T') fotos ok"
  fi
  return $failed
}

mkdir -p "$BACKUP_DIR"
until pg_isready -q; do sleep 2; done

if [ "${1:-}" = "once" ]; then
  run_backup
  exit 0
fi

last_day=""
while true; do
  today=$(date +%F)
  if [ "$(date +%H)" -ge "$BACKUP_HOUR" ] && [ "$today" != "$last_day" ]; then
    run_backup || echo "$(date '+%F %T') backup FALHOU" >&2
    last_day=$today
  fi
  sleep 600
done
