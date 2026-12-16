#!/bin/sh
set -eu

BACKUP_DIR="${1:-./backups}"
TARGET_ENV="${2:-prod}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-pet-sitting-postgres}"
POSTGRES_USER="${POSTGRES_USER:-postgres}"
INCLUDE_CONVEX_DATA="${INCLUDE_CONVEX_DATA:-true}"
BACKUP_HELPER_IMAGE="${BACKUP_HELPER_IMAGE:-postgres:17-alpine}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"
DB_NAME="pet_sitting_prod"
VOLUME_NAME="pet-sitting-prod_convex_data"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ACTIVE_TMP_FILE=""

if [ "$TARGET_ENV" != "prod" ]; then
  echo "Usage: $0 [backup_dir] [prod]" >&2
  exit 1
fi

case "$RETENTION_DAYS" in
  ''|*[!0-9]*)
    echo "ERROR: RETENTION_DAYS must be a non-negative integer (got '${RETENTION_DAYS}')." >&2
    exit 1
    ;;
esac

cleanup_tmp() {
  if [ -n "$ACTIVE_TMP_FILE" ]; then
    rm -f "$ACTIVE_TMP_FILE"
    ACTIVE_TMP_FILE=""
  fi
}

trap cleanup_tmp EXIT
trap 'cleanup_tmp; exit 130' INT
trap 'cleanup_tmp; exit 143' TERM

mkdir -p "$BACKUP_DIR"

write_atomic() {
  out_file="$1"
  error_msg="$2"
  shift 2

  ACTIVE_TMP_FILE="${out_file}.tmp"
  if ! "$@" > "$ACTIVE_TMP_FILE" || [ ! -s "$ACTIVE_TMP_FILE" ]; then
    cleanup_tmp
    echo "ERROR: ${error_msg}" >&2
    exit 1
  fi
  mv "$ACTIVE_TMP_FILE" "$out_file"
  ACTIVE_TMP_FILE=""
}

dump_db() {
  out_file="${BACKUP_DIR}/${DB_NAME}_${TIMESTAMP}.dump"
  echo "Backing up PostgreSQL database ${DB_NAME} -> ${out_file}"
  write_atomic "$out_file" "Failed to dump PostgreSQL database ${DB_NAME}." \
    docker exec "$POSTGRES_CONTAINER" pg_dump -U "$POSTGRES_USER" -Fc "$DB_NAME"
}

dump_convex_data() {
  out_file="${BACKUP_DIR}/${VOLUME_NAME}_${TIMESTAMP}.tar.gz"

  if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
    echo "ERROR: Docker volume ${VOLUME_NAME} not found (set INCLUDE_CONVEX_DATA=false to skip when using S3)." >&2
    exit 1
  fi

  echo "Backing up Convex data volume ${VOLUME_NAME} -> ${out_file}"
  write_atomic "$out_file" "Failed to archive Docker volume ${VOLUME_NAME}." \
    docker run --rm --entrypoint tar -v "${VOLUME_NAME}:/data:ro" "$BACKUP_HELPER_IMAGE" \
    --exclude=./tmp --exclude=tmp -czf - -C /data .
}

prune_old_backups() {
  if [ "$RETENTION_DAYS" -eq 0 ]; then
    echo "Skipping backup pruning (RETENTION_DAYS=0)."
    return
  fi

  echo "Pruning prod backups older than ${RETENTION_DAYS} days in ${BACKUP_DIR}..."
  find "$BACKUP_DIR" -maxdepth 1 -type f \
    \( -name "${DB_NAME}_*.dump" -o -name "${VOLUME_NAME}_*.tar.gz" \) \
    -mtime +"$RETENTION_DAYS" \
    -exec rm -f -- {} +
}

dump_db
if [ "$INCLUDE_CONVEX_DATA" = "true" ]; then
  dump_convex_data
fi
prune_old_backups

echo "Backup completed."
