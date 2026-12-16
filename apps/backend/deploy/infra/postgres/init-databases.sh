#!/bin/sh
set -eu

DB_NAME="pet_sitting_prod"
ROLE_NAME="convex_prod"
ROLE_PASSWORD="${POSTGRES_PASSWORD_PROD:-}"

if [ -z "$ROLE_PASSWORD" ]; then
  echo "ERROR: POSTGRES_PASSWORD_PROD (${ROLE_NAME}) is empty." >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v db_name="$DB_NAME" \
  -v role_name="$ROLE_NAME" \
  -v role_password="$ROLE_PASSWORD" <<'EOSQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role_name', :'role_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'role_name')
\gexec

SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'role_name')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name')
\gexec

REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE :"db_name" TO :"role_name";
EOSQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$DB_NAME" \
  -v role_name="$ROLE_NAME" <<'EOSQL'
ALTER SCHEMA public OWNER TO :"role_name";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO :"role_name";
EOSQL
