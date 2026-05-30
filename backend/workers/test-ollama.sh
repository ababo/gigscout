#!/usr/bin/env bash
set -euo pipefail

# Default variables
MODE="generate"
SHOW_REQUEST=0

usage() {
  cat <<EOF
Usage:
  $0 [options] <worker.ncl> <input.json>

Options:
  -m, --mode <mode>      Set mode: 'generate' (default) or 'embedding'
  -s, --show-request     Print the generated JSON request before calling the API
  -h, --help             Show this help message
EOF
}

# Parse command-line arguments
while [[ $# -gt 0 ]]; do
  case $1 in
    -m|--mode)
      MODE="$2"
      shift 2
      ;;
    -s|--show-request)
      SHOW_REQUEST=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Error: Unknown option $1" >&2
      usage
      exit 1
      ;;
    *)
      if [[ -z "${WORKER_FILE:-}" ]]; then
        WORKER_FILE="$1"
      elif [[ -z "${INPUT_FILE:-}" ]]; then
        INPUT_FILE="$1"
      else
        echo "Error: Too many arguments provided." >&2
        usage
        exit 1
      fi
      shift
      ;;
  esac
done

if [[ -z "${WORKER_FILE:-}" ]] || [[ -z "${INPUT_FILE:-}" ]]; then
  usage
  exit 1
fi

if [[ "$MODE" != "generate" && "$MODE" != "embedding" ]]; then
  echo "Error: Mode must be 'generate' or 'embedding'" >&2
  exit 1
fi

# 1. Export the worker config as raw structured JSON
CFG="$(nickel export --format json "$WORKER_FILE")"

# 2. Extract configuration values
BASE_URL="$(echo "$CFG" | jq -r '.url')"
PROMPT_TEMPLATE="$(echo "$CFG" | jq -r '.prompt_template')"
# The `// empty` ensures it returns an empty string instead of "null" if the key is missing
AUTH_BEARER="$(echo "$CFG" | jq -r '.auth_bearer // empty')"

# 3. Render the template using minijinja-cli
RENDERED_PROMPT="$(
  echo "$PROMPT_TEMPLATE" | minijinja-cli --format json - <(jq '{data: .}' "$INPUT_FILE")
)"

# 4. Assemble the final request payload
BODY="$(
  echo "$CFG" | jq -c --arg prompt "$RENDERED_PROMPT" '
    .request | .prompt = $prompt
  '
)"

# 5. Output the request payload if the flag was passed
if [[ $SHOW_REQUEST -eq 1 ]]; then
  echo -e "\n=== GENERATED REQUEST PAYLOAD ===" >&2
  echo "$BODY" | jq . >&2
  echo -e "=================================\n" >&2
fi

# 6. Prepare dynamic curl arguments
CURL_OPTS=(
  "-s"
  "-H" "Content-Type: application/json"
)

# Inject auth header if the token exists in the config
if [[ -n "$AUTH_BEARER" ]]; then
  CURL_OPTS+=("-H" "Authorization: Bearer $AUTH_BEARER")
fi

# 7. Call your matching endpoints and catch errors safely
if [[ "$MODE" == "generate" ]]; then
  # Notice how we unpack the array with "${CURL_OPTS[@]}"
  RESPONSE="$(curl "${CURL_OPTS[@]}" "${BASE_URL}/api/generate" -d "$BODY")"

  if echo "$RESPONSE" | jq -e '.error' >/dev/null; then
    echo "Error from backend: $(echo "$RESPONSE" | jq -r '.error')" >&2
    exit 1
  fi
  echo "$RESPONSE" | jq -r '.response'

elif [[ "$MODE" == "embedding" ]]; then
  RESPONSE="$(curl "${CURL_OPTS[@]}" "${BASE_URL}/api/embeddings" -d "$BODY")"

  if echo "$RESPONSE" | jq -e '.error' >/dev/null; then
    echo "Error from backend: $(echo "$RESPONSE" | jq -r '.error')" >&2
    exit 1
  fi

  echo "$RESPONSE" | jq -c '.embedding'
fi
