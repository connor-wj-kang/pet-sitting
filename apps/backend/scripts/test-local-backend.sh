#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SELF_PATH="${SCRIPT_DIR}/$(basename -- "${BASH_SOURCE[0]}")"
BACKEND_DIR="$(cd -- "${SCRIPT_DIR}/.." && pwd)"

CALLER_PWD="$(pwd)"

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

run_suite() {
  local test_work_dir="${PET_SITTING_TEST_WORK_DIR:?Missing PET_SITTING_TEST_WORK_DIR}"
  local monorepo_root="${PET_SITTING_MONOREPO_ROOT:-$(resolve_monorepo_root || true)}"
  local caller_pwd="${PET_SITTING_CALLER_PWD:-$BACKEND_DIR}"
  local exec_command="${PET_SITTING_EXEC_COMMAND:-}"
  local run_smoke="${PET_SITTING_RUN_SMOKE:-true}"
  local check_api_spec="${PET_SITTING_CHECK_API_SPEC:-false}"
  local keep_backend="${PET_SITTING_KEEP_BACKEND:-false}"
  local config_file="${test_work_dir}/.convex/local/default/config.json"
  local convex_bin convex_helpers_bin vitest_bin bin_path

  if [ ! -f "$config_file" ]; then
    echo "ERROR: Expected local Convex config at ${config_file}." >&2
    exit 1
  fi

  convex_bin="$(resolve_bin convex "$monorepo_root" || true)"
  if [ -z "$convex_bin" ]; then
    echo "ERROR: Local Convex CLI not found. Run 'npm ci' at the monorepo root first." >&2
    exit 1
  fi
  bin_path="$(build_bin_path "$monorepo_root")"

  local cloud_port site_port admin_key backend_url site_url
  cloud_port="$(node -e 'const fs=require("node:fs"); const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (!c?.ports?.cloud) process.exit(1); process.stdout.write(String(c.ports.cloud));' "$config_file")"
  site_port="$(node -e 'const fs=require("node:fs"); const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const p=c?.ports?.site ?? c?.ports?.siteProxy; if (p) process.stdout.write(String(p));' "$config_file" || true)"
  admin_key="$(node -e 'const fs=require("node:fs"); const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (!c?.adminKey) process.exit(1); process.stdout.write(String(c.adminKey));' "$config_file")"
  backend_url="http://127.0.0.1:${cloud_port}"
  site_url=""
  if [ -n "$site_port" ]; then
    site_url="http://127.0.0.1:${site_port}"
  fi

  echo "Configuring IS_TEST=true on local test backend (${backend_url})..."
  (
    cd "$test_work_dir"
    unset CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN
    if [ -n "${PET_SITTING_EXTRA_NODE_PATH:-}" ]; then
      export NODE_PATH="${PET_SITTING_EXTRA_NODE_PATH}${NODE_PATH:+:${NODE_PATH}}"
    fi
    "$convex_bin" env set IS_TEST true
  )

  if [ "$check_api_spec" = "true" ]; then
    echo "Generating and verifying workspace TypeScript API spec..."
    convex_helpers_bin="$(resolve_bin convex-helpers "$monorepo_root" || true)"
    if [ -z "$convex_helpers_bin" ]; then
      echo "ERROR: Local convex-helpers CLI not found. Run 'npm ci' at the monorepo root first." >&2
      exit 1
    fi
    local generated_api_spec="${test_work_dir}/api-spec.ts"
    (
      cd "$test_work_dir"
      unset CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN
      if [ -n "${PET_SITTING_EXTRA_NODE_PATH:-}" ]; then
        export NODE_PATH="${PET_SITTING_EXTRA_NODE_PATH}${NODE_PATH:+:${NODE_PATH}}"
      fi
      PATH="${bin_path:+${bin_path}:}${PATH}" \
        "$convex_helpers_bin" ts-api-spec --output-file "$generated_api_spec"
    )
    if ! diff -u "${BACKEND_DIR}/api-spec/api.ts" "$generated_api_spec"; then
      echo "ERROR: Committed apps/backend/api-spec/api.ts is out of date. Run 'npm run api-spec:refresh' and commit the result." >&2
      exit 1
    fi
  fi

  if [ -n "$exec_command" ]; then
    (
      cd "$caller_pwd"
      export CONVEX_SELF_HOSTED_URL="$backend_url"
      export CONVEX_SELF_HOSTED_ADMIN_KEY="$admin_key"
      if [ -n "$site_url" ]; then
        export CONVEX_SELF_HOSTED_SITE_URL="$site_url"
      fi

      echo "Running custom command against ${backend_url}..."
      bash -c "$exec_command"
    )
  else
    vitest_bin="$(resolve_bin vitest "$monorepo_root" || true)"
    if [ -z "$vitest_bin" ]; then
      echo "ERROR: Local Vitest CLI not found. Run 'npm ci' at the monorepo root first." >&2
      exit 1
    fi
    (
      cd "$BACKEND_DIR"
      export CONVEX_SELF_HOSTED_URL="$backend_url"
      export CONVEX_SELF_HOSTED_ADMIN_KEY="$admin_key"
      if [ -n "$site_url" ]; then
        export CONVEX_SELF_HOSTED_SITE_URL="$site_url"
      fi

      echo "Running backend integration tests against ${backend_url}..."
      "$vitest_bin" run --config vitest.backend.config.mts

      if [ "$run_smoke" = "true" ]; then
        echo "Running read-only smoke tests against ${backend_url}..."
        npm run test:smoke
      fi
    )
  fi

  if [ "$keep_backend" = "true" ]; then
    echo ""
    echo "Keeping local test backend running at ${backend_url}."
    local dashboard_file="${test_work_dir}/.convex/local/default/dashboard.json"
    if [ -f "$dashboard_file" ]; then
      local dashboard_port
      dashboard_port="$(node -e 'const fs=require("node:fs"); const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); if (c?.port) process.stdout.write(String(c.port));' "$dashboard_file" || true)"
      if [ -n "$dashboard_port" ]; then
        echo "Local test dashboard: http://127.0.0.1:${dashboard_port}/"
      fi
    fi
    echo "Press Ctrl+C to stop and wipe ephemeral test data."
  fi
}

if [ "${1:-}" = "--internal-run" ]; then
  run_suite
  exit 0
fi

TEST_PORT="${TEST_PORT:-3220}"
TEST_SITE_PROXY_PORT="${TEST_SITE_PROXY_PORT:-3221}"
KEEP_BACKEND="${KEEP_BACKEND:-false}"
RUN_SMOKE="${RUN_SMOKE:-true}"
CHECK_API_SPEC="${CHECK_API_SPEC:-false}"
EXEC_COMMAND="${EXEC_COMMAND:-}"
TEST_WORK_DIR=""

usage() {
  cat <<EOF
Usage: $(basename "$0") [--keep] [--no-smoke] [--check-api-spec] [--exec <command>]

Starts a fresh ephemeral Convex CLI anonymous local backend in an isolated
temporary workspace (leaving backend .env.local and .convex/local/default/ dev
state untouched), pushes functions with typechecking enabled, sets IS_TEST=true,
runs backend integration and read-only smoke tests (or a custom --exec command),
and cleans up on exit.

Options:
  --keep            Keep the local test backend running after tests pass (Ctrl+C to stop)
  --no-smoke        Skip npm run test:smoke after backend integration tests
  --check-api-spec  Regenerate TypeScript API spec and verify api-spec/api.ts is up to date
  --exec <command>  Run a custom command in the caller's cwd against the ephemeral backend
                    instead of the default backend Vitest/smoke suites (exports
                    CONVEX_SELF_HOSTED_URL, CONVEX_SELF_HOSTED_ADMIN_KEY, and
                    CONVEX_SELF_HOSTED_SITE_URL)
  -h, --help        Show this help message

Environment variables:
  TEST_PORT             Local API port (default: 3220)
  TEST_SITE_PROXY_PORT  Local HTTP actions port (default: 3221)
  EXEC_COMMAND          Alternative to --exec <command>
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --keep)
      KEEP_BACKEND="true"
      shift
      ;;
    --no-smoke)
      RUN_SMOKE="false"
      shift
      ;;
    --check-api-spec)
      CHECK_API_SPEC="true"
      shift
      ;;
    --exec)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        echo "ERROR: --exec requires a non-empty command argument." >&2
        usage >&2
        exit 1
      fi
      EXEC_COMMAND="$2"
      shift 2
      ;;
    --exec=*)
      EXEC_COMMAND="${1#--exec=}"
      if [ -z "$EXEC_COMMAND" ]; then
        echo "ERROR: --exec requires a non-empty command argument." >&2
        usage >&2
        exit 1
      fi
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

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
  if [ -n "$TEST_WORK_DIR" ] && [ -d "$TEST_WORK_DIR" ]; then
    rm -rf "$TEST_WORK_DIR"
  fi
}
trap cleanup EXIT

TEST_WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/pet-sitting-test-convex.XXXXXX")"
ln -s "${BACKEND_DIR}/package.json" "${TEST_WORK_DIR}/package.json"
ln -s "$ROOT_NODE_MODULES" "${TEST_WORK_DIR}/node_modules"
ln -s "${BACKEND_DIR}/tsconfig.json" "${TEST_WORK_DIR}/tsconfig.json"
if [ -f "${BACKEND_DIR}/convex.json" ]; then
  ln -s "${BACKEND_DIR}/convex.json" "${TEST_WORK_DIR}/convex.json"
fi
cp -R "${BACKEND_DIR}/convex" "${TEST_WORK_DIR}/convex"

export PET_SITTING_SELF_PATH="$SELF_PATH"
export PET_SITTING_TEST_WORK_DIR="$TEST_WORK_DIR"
export PET_SITTING_MONOREPO_ROOT="$MONOREPO_ROOT"
export PET_SITTING_EXTRA_NODE_PATH="$EXTRA_NODE_PATH"
export PET_SITTING_CALLER_PWD="$CALLER_PWD"
export PET_SITTING_EXEC_COMMAND="$EXEC_COMMAND"
export PET_SITTING_RUN_SMOKE="$RUN_SMOKE"
export PET_SITTING_CHECK_API_SPEC="$CHECK_API_SPEC"
export PET_SITTING_KEEP_BACKEND="$KEEP_BACKEND"

unset CONVEX_SELF_HOSTED_URL CONVEX_SELF_HOSTED_ADMIN_KEY CONVEX_DEPLOYMENT CONVEX_DEPLOY_KEY CONVEX_DEPLOYMENT_TOKEN CONVEX_URL CONVEX_SITE_URL
export CONVEX_AGENT_MODE="anonymous"

DEV_ARGS=(
  dev
  --typecheck enable
  --local-cloud-port "$TEST_PORT"
  --local-site-port "$TEST_SITE_PROXY_PORT"
  --tail-logs disable
  --start 'bash "$PET_SITTING_SELF_PATH" --internal-run'
)
if [ "$KEEP_BACKEND" != "true" ]; then
  DEV_ARGS=(dev --once "${DEV_ARGS[@]:1}")
fi

echo "Starting fresh ephemeral Convex CLI local test backend on http://127.0.0.1:${TEST_PORT}..."
cd "$TEST_WORK_DIR"
if [ -n "$EXTRA_NODE_PATH" ]; then
  NODE_PATH="${EXTRA_NODE_PATH}${NODE_PATH:+:${NODE_PATH}}" \
    "$CONVEX_BIN" "${DEV_ARGS[@]}"
else
  "$CONVEX_BIN" "${DEV_ARGS[@]}"
fi
