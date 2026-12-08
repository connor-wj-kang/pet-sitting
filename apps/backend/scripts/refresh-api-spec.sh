#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SELF_PATH="${SCRIPT_DIR}/$(basename -- "${BASH_SOURCE[0]}")"
BACKEND_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

resolve_monorepo_root() {
  local dir="$BACKEND_DIR"
  local fallback=""
  while true; do
    if [ -d "${dir}/node_modules" ]; then
      fallback="$dir"
    fi
    if [ -f "${dir}/package.json" ] && grep -q '"workspaces"' "${dir}/package.json" 2>/dev/null; then
      printf '%s\n' "$dir"
      return 0
    fi
    local parent
    parent="$(dirname -- "$dir")"
    if [ "$parent" = "$dir" ]; then
      if [ -n "$fallback" ]; then
        printf '%s\n' "$fallback"
        return 0
      fi
      return 1
    fi
    dir="$parent"
  done
}

resolve_bin() {
  local bin_name="$1"
  local monorepo_root="$2"
  if [ -x "${BACKEND_DIR}/node_modules/.bin/${bin_name}" ]; then
    printf '%s\n' "${BACKEND_DIR}/node_modules/.bin/${bin_name}"
    return 0
  fi
  if [ -n "$monorepo_root" ] && [ -x "${monorepo_root}/node_modules/.bin/${bin_name}" ]; then
    printf '%s\n' "${monorepo_root}/node_modules/.bin/${bin_name}"
    return 0
  fi
  return 1
}

build_bin_path() {
  local monorepo_root="$1"
  local bin_path=""
  if [ -d "${BACKEND_DIR}/node_modules/.bin" ]; then
    bin_path="${BACKEND_DIR}/node_modules/.bin"
  fi
  if [ -n "$monorepo_root" ] && [ -d "${monorepo_root}/node_modules/.bin" ] && [ "$monorepo_root" != "$BACKEND_DIR" ]; then
    bin_path="${bin_path:+${bin_path}:}${monorepo_root}/node_modules/.bin"
  fi
  printf '%s\n' "$bin_path"
}

run_refresh() {
  local work_dir="${PET_SITTING_REFRESH_WORK_DIR:?Missing PET_SITTING_REFRESH_WORK_DIR}"
  local monorepo_root="${PET_SITTING_MONOREPO_ROOT:-$(resolve_monorepo_root || true)}"
  local generated_api_spec="${work_dir}/api-spec.ts"
  local convex_helpers_bin bin_path

  convex_helpers_bin="$(resolve_bin convex-helpers "$monorepo_root" || true)"
  if [ -z "$convex_helpers_bin" ]; then
    echo "ERROR: Local convex-helpers CLI not found. Run 'npm ci' at the monorepo root first." >&2
    exit 1
  fi
  bin_path="$(build_bin_path "$monorepo_root")"

  (
    cd "$work_dir"
    unset CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN
    if [ -n "${PET_SITTING_EXTRA_NODE_PATH:-}" ]; then
      export NODE_PATH="${PET_SITTING_EXTRA_NODE_PATH}${NODE_PATH:+:${NODE_PATH}}"
    fi
    PATH="${bin_path:+${bin_path}:}${PATH}" \
      "$convex_helpers_bin" ts-api-spec --output-file "$generated_api_spec"
  )

  rm -rf "${BACKEND_DIR}/convex/_generated"
  cp -R "${work_dir}/convex/_generated" "${BACKEND_DIR}/convex/_generated"
  mkdir -p "${BACKEND_DIR}/api-spec"
  cp "$generated_api_spec" "${BACKEND_DIR}/api-spec/api.ts"

  echo "Updated apps/backend/convex/_generated/ and apps/backend/api-spec/api.ts."
}

if [ "${1:-}" = "--internal-run" ]; then
  run_refresh
  exit 0
fi

REFRESH_PORT="${REFRESH_PORT:-3225}"
REFRESH_SITE_PROXY_PORT="${REFRESH_SITE_PROXY_PORT:-3226}"
WORK_DIR=""

usage() {
  cat <<EOF
Usage: $(basename "$0")

Starts a fresh ephemeral Convex CLI anonymous local backend in an isolated
temporary workspace (leaving backend .env.local and .convex/local/default/ dev
state untouched), regenerates convex/_generated/ and api-spec/api.ts, copies
them back into apps/backend, and cleans up on exit.

Environment variables:
  REFRESH_PORT             Local API port (default: 3225)
  REFRESH_SITE_PROXY_PORT  Local HTTP actions port (default: 3226)
EOF
}

if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

if [ "$#" -gt 0 ]; then
  echo "ERROR: Unknown option: $1" >&2
  usage >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed or not in PATH." >&2
  exit 1
fi

MONOREPO_ROOT="$(resolve_monorepo_root || true)"
CONVEX_BIN="$(resolve_bin convex "$MONOREPO_ROOT" || true)"

if [ -z "$CONVEX_BIN" ]; then
  echo "ERROR: Local Convex CLI not found under ${BACKEND_DIR}/node_modules/.bin/convex or ${MONOREPO_ROOT:-<monorepo-root>}/node_modules/.bin/convex. Run 'npm ci' at the monorepo root first." >&2
  exit 1
fi

if [ -n "$MONOREPO_ROOT" ] && [ -d "${MONOREPO_ROOT}/node_modules" ]; then
  ROOT_NODE_MODULES="${MONOREPO_ROOT}/node_modules"
elif [ -d "${BACKEND_DIR}/node_modules" ]; then
  ROOT_NODE_MODULES="${BACKEND_DIR}/node_modules"
else
  echo "ERROR: node_modules directory not found. Run 'npm ci' at the monorepo root first." >&2
  exit 1
fi

EXTRA_NODE_PATH=""
if [ -d "${BACKEND_DIR}/node_modules" ] && [ "${BACKEND_DIR}/node_modules" != "$ROOT_NODE_MODULES" ]; then
  EXTRA_NODE_PATH="${BACKEND_DIR}/node_modules:${ROOT_NODE_MODULES}"
fi

cleanup() {
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then
    rm -rf "$WORK_DIR"
  fi
}
trap cleanup EXIT

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pet-sitting-refresh-convex.XXXXXX")"
ln -s "${BACKEND_DIR}/package.json" "${WORK_DIR}/package.json"
ln -s "$ROOT_NODE_MODULES" "${WORK_DIR}/node_modules"
ln -s "${BACKEND_DIR}/tsconfig.json" "${WORK_DIR}/tsconfig.json"
if [ -f "${BACKEND_DIR}/convex.json" ]; then
  ln -s "${BACKEND_DIR}/convex.json" "${WORK_DIR}/convex.json"
fi
cp -R "${BACKEND_DIR}/convex" "${WORK_DIR}/convex"

export PET_SITTING_SELF_PATH="$SELF_PATH"
export PET_SITTING_REFRESH_WORK_DIR="$WORK_DIR"
export PET_SITTING_MONOREPO_ROOT="$MONOREPO_ROOT"
export PET_SITTING_EXTRA_NODE_PATH="$EXTRA_NODE_PATH"

unset CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_DEPLOYMENT CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_URL CONVEX_SITE_URL
export CONVEX_AGENT_MODE="anonymous"

echo "Refreshing convex/_generated/ and api-spec/api.ts via ephemeral Convex backend on http://127.0.0.1:${REFRESH_PORT}..."
cd "$WORK_DIR"
if [ -n "$EXTRA_NODE_PATH" ]; then
  NODE_PATH="${EXTRA_NODE_PATH}${NODE_PATH:+:${NODE_PATH}}" \
    "$CONVEX_BIN" dev --once \
      --typecheck disable \
      --local-cloud-port "$REFRESH_PORT" \
      --local-site-port "$REFRESH_SITE_PROXY_PORT" \
      --tail-logs disable \
      --start 'bash "$PET_SITTING_SELF_PATH" --internal-run'
else
  "$CONVEX_BIN" dev --once \
    --typecheck disable \
    --local-cloud-port "$REFRESH_PORT" \
    --local-site-port "$REFRESH_SITE_PROXY_PORT" \
    --tail-logs disable \
    --start 'bash "$PET_SITTING_SELF_PATH" --internal-run'
fi
