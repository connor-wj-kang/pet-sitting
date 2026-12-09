#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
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
  if command -v "$bin_name" >/dev/null 2>&1; then
    command -v "$bin_name"
    return 0
  fi
  return 1
}

OUTPUT_FILE="api-spec/api.ts"
USE_PROD="false"
INCLUDE_INTERNAL="false"

usage() {
  cat <<EOF
Usage: $(basename "$0") [--output-file <path>] [--prod] [--include-internal]

Fetches the Convex function spec from the configured deployment in the current
working directory, canonicalizes function and object validator key ordering so
output is deterministic across SQLite and PostgreSQL backends, and writes the
TypeScript API spec via convex-helpers ts-api-spec.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --output-file)
      if [ "$#" -lt 2 ] || [ -z "$2" ]; then
        echo "ERROR: --output-file requires a non-empty path." >&2
        usage >&2
        exit 1
      fi
      OUTPUT_FILE="$2"
      shift 2
      ;;
    --output-file=*)
      OUTPUT_FILE="${1#--output-file=}"
      if [ -z "$OUTPUT_FILE" ]; then
        echo "ERROR: --output-file requires a non-empty path." >&2
        usage >&2
        exit 1
      fi
      shift
      ;;
    --prod)
      USE_PROD="true"
      shift
      ;;
    --include-internal)
      INCLUDE_INTERNAL="true"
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
CONVEX_HELPERS_BIN="$(resolve_bin convex-helpers "$MONOREPO_ROOT" || true)"

if [ -z "$CONVEX_BIN" ]; then
  echo "ERROR: Local Convex CLI not found. Run 'npm ci' at the monorepo root first." >&2
  exit 1
fi

if [ -z "$CONVEX_HELPERS_BIN" ]; then
  echo "ERROR: Local convex-helpers CLI not found. Run 'npm ci' at the monorepo root first." >&2
  exit 1
fi

TMP_SPEC_JSON="$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/convex-function-spec.XXXXXX.json")"
cleanup() {
  rm -f "$TMP_SPEC_JSON"
}
trap cleanup EXIT

FUNCTION_SPEC_ARGS=(function-spec)
if [ "$USE_PROD" = "true" ]; then
  FUNCTION_SPEC_ARGS+=(--prod)
fi

"$CONVEX_BIN" "${FUNCTION_SPEC_ARGS[@]}" >"$TMP_SPEC_JSON"

node -e '
const fs = require("node:fs");
const file = process.argv[1];
const compareCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const canonicalizeValidator = (validator) => {
  if (!validator || typeof validator !== "object") {
    return validator;
  }
  if (
    validator.type === "object" &&
    validator.value &&
    typeof validator.value === "object"
  ) {
    const sortedValue = {};
    for (const key of Object.keys(validator.value).sort(compareCodePoint)) {
      const field = validator.value[key];
      sortedValue[key] =
        field && typeof field === "object"
          ? { ...field, fieldType: canonicalizeValidator(field.fieldType) }
          : field;
    }
    return { ...validator, value: sortedValue };
  }
  if (validator.type === "array") {
    return { ...validator, value: canonicalizeValidator(validator.value) };
  }
  if (validator.type === "union" && Array.isArray(validator.value)) {
    return { ...validator, value: validator.value.map(canonicalizeValidator) };
  }
  if (validator.type === "record") {
    return {
      ...validator,
      keys: canonicalizeValidator(validator.keys),
      values:
        validator.values && typeof validator.values === "object"
          ? {
              ...validator.values,
              fieldType: canonicalizeValidator(validator.values.fieldType),
            }
          : validator.values,
    };
  }
  if (validator.type === "function") {
    return {
      ...validator,
      ...(validator.args !== undefined
        ? { args: canonicalizeValidator(validator.args) }
        : {}),
      ...(validator.returns !== undefined
        ? { returns: canonicalizeValidator(validator.returns) }
        : {}),
    };
  }
  return validator;
};

const spec = JSON.parse(fs.readFileSync(file, "utf8"));
if (!spec || !Array.isArray(spec.functions)) {
  process.stderr.write(
    "ERROR: Unexpected convex function-spec JSON format (missing functions array).\n",
  );
  process.exit(1);
}

spec.functions = [...spec.functions]
  .map((fn) => ({
    ...fn,
    ...(fn.args !== undefined
      ? { args: canonicalizeValidator(fn.args) }
      : {}),
    ...(fn.returns !== undefined
      ? { returns: canonicalizeValidator(fn.returns) }
      : {}),
  }))
  .sort((a, b) => {
    const idCmp = compareCodePoint(
      String(a.identifier ?? ""),
      String(b.identifier ?? ""),
    );
    if (idCmp !== 0) {
      return idCmp;
    }
    return compareCodePoint(
      String(a.functionType ?? ""),
      String(b.functionType ?? ""),
    );
  });

fs.writeFileSync(file, JSON.stringify(spec, null, 2) + "\n", "utf8");
' "$TMP_SPEC_JSON"

mkdir -p "$(dirname -- "$OUTPUT_FILE")"

TS_API_SPEC_ARGS=(ts-api-spec --input-file "$TMP_SPEC_JSON" --output-file "$OUTPUT_FILE")
if [ "$INCLUDE_INTERNAL" = "true" ]; then
  TS_API_SPEC_ARGS+=(--include-internal)
fi

"$CONVEX_HELPERS_BIN" "${TS_API_SPEC_ARGS[@]}"
