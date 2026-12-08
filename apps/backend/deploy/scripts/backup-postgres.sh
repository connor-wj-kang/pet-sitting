#!/bin/sh
set -eu

BACKUP_DIR="${1:-./backups}"
TARGET_ENV="${2:-prod}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-pet-sitting-postgres}"
POSTGRES_USER="${POSTGRES_USER:-postgres}"
INCLUDE_CONVEX_DATA="${INCLUDE_CONVEX_DATA:-true}"
BACKUP_HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-postgres:17-alpine}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

case "$RETENTION_DAYS" in
  ''|*[!0-9]*)
    echo "ERROR: RETENTION_DAYS must be a non-negative integer (got '${RETENTION_DAYS}')." >&2
    exit 1
    ;;
esac

mkdir -p "$BACKUP_DIR"

dump_db() {
  db_name="$1"
  out_file="${BACKUP_DIR}/${db_name}_${TIMESTAMP}.dump"
  tmp_file="${out_file}.tmp"
  echo "Backing up PostgreSQL database ${db_name} -> ${out_file}"
  if ! docker exec "$POSTGRES_CONTAINER" pg_dump -U "$POSTGRES_USER" -Fc "$db_name" > "$tmp_file" || [ ! -s "$tmp_file" ]; then
    rm -f "$tmp_file"
    echo "ERROR: Failed to dump PostgreSQL database ${db_name}." >&2
    exit 1
  fi
  mv "$tmp_file" "$out_file"
}

dump_convex_data() {
  env_name="$1"
  volume_name="pet-sitting-${env_name}_convex_data"
  out_file="${BACKUP_DIR}/${volume_name}_${TIMESTAMP}.tar.gz"
  tmp_file="${out_file}.tmp"

  if ! docker volume inspect "$volume_name" >/dev/null 2>&1; then
    echo "ERROR: Docker volume ${volume_name} not found (set INCLUDE_CONVEX_DATA=false to skip when using S3)." >&2
    exit 1
  fi

  echo "Backing up Convex data volume ${volume_name} -> ${out_file}"
  if ! docker run --rm --entrypoint tar -v "${volume_name}:/data:ro" "$BACKUP_HELPER_IMAGE" --exclude=./tmp --exclude=tmp -czf - -C /data . > "$tmp_file" || [ ! -s "$tmp_file" ]; then
    rm -f "$tmp_file"
    echo "ERROR: Failed to archive Docker volume ${volume_name}." >&2
    exit 1
  fi
  mv "$tmp_file" "$out_file"
}

prune_old_backups() {
  env_name="$1"
  db_name="pet_sitting_${env_name}"
  volume_name="pet-sitting-${env_name}_convex_data"

  if [ "$RETENTION_DAYS" -eq 0 ]; then
    echo "Skipping backup pruning (RETENTION_DAYS=0)."
    return
  fi

  echo "Pruning ${env_name} backups older than ${RETENTION_DAYS} days in ${BACKUP_DIR}..."
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name "${db_name}_*.dump" -o -name "${volume_name}_*.tar.gz" \) \
    -mtime +"$RETENTION_DAYS" \
    -exec rm -f -- {} +
}

backup_env() {
  env_name="$1"
  db_name="pet_sitting_${env_name}"
  dump_db "$db_name"
  if [ "$INCLUDE_CONVEX_DATA" = "true" ]; then
    dump_convex_data "$env_name"
  fi
  prune_old_backups "$env_name"
}

case "$TARGET_ENV" in
  prod)
    backup_env "prod"
    ;;
  *)
    echo "Usage: $0 [backup_dir] [prod]" >&2
    exit 1
    ;;
esac

echo "Backup completed."
