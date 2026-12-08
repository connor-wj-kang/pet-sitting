#!/bin/sh
set -eu

init_env() {
  env_label="$1"
  db_name="$2"
  role_name="$3"
  role_password="$4"

  if [ -z "$role_password" ]; then
    echo "ERROR: Password for ${env_label} (${role_name}) is empty." >&2
    exit 1
  fi

  role_exists=$(psql -v ON_ERROR_STOP=1 -At --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v role_name="$role_name" <<'EOSQL'
SELECT 1 FROM pg_roles WHERE rolname = :'role_name';
EOSQL
  )

  if [ "$role_exists" != "1" ]; then
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
      -v role_name="$role_name" \
      -v role_password="$role_password" <<'EOSQL'
CREATE ROLE :"role_name" LOGIN PASSWORD :'role_password';
EOSQL
  fi

  db_exists=$(psql -v ON_ERROR_STOP=1 -At --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v db_name="$db_name" <<'EOSQL'
SELECT 1 FROM pg_database WHERE datname = :'db_name';
EOSQL
  )

  if [ "$db_exists" != "1" ]; then
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
      -v db_name="$db_name" \
      -v role_name="$role_name" <<'EOSQL'
CREATE DATABASE :"db_name" OWNER :"role_name";
EOSQL
  fi

  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v db_name="$db_name" \
    -v role_name="$role_name" <<'EOSQL'
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE :"db_name" TO :"role_name";
EOSQL

  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$db_name" \
    -v role_name="$role_name" <<'EOSQL'
ALTER SCHEMA public OWNER TO :"role_name";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO :"role_name";
EOSQL
}

init_env "prod" "pet_sitting_prod" "convex_prod" "${POSTGRES_PASSWORD_PROD:-}"
