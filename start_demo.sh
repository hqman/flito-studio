#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FLITO_DIR="${ML_FLITO_DIR:-$ROOT_DIR/ml-flito}"

if [[ ! -d "$FLITO_DIR/demos/flito" ]]; then
  echo "Error: ml-flito not found at $FLITO_DIR" >&2
  echo "Run ./setup.sh first, or set ML_FLITO_DIR to your ml-flito checkout." >&2
  exit 1
fi

export ML_FLITO_DIR="$FLITO_DIR"
export PYTORCH_ENABLE_MPS_FALLBACK="${PYTORCH_ENABLE_MPS_FALLBACK:-1}"
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-1}"

PORT="${PORT:-8000}"
MODEL="${MODEL:-flito_1step}"
SERVER="$ROOT_DIR/web_demo/server.py"
ARGS=(--port "$PORT" --checkpoint_url "$MODEL" "$@")

# 1. Explicit Python override
if [[ -n "${PYTHON_BIN:-}" ]]; then
  exec "$PYTHON_BIN" "$SERVER" "${ARGS[@]}"
fi

# 2. Local virtualenv inside ml-flito/.venv
if [[ -x "$FLITO_DIR/.venv/bin/python" ]]; then
  exec "$FLITO_DIR/.venv/bin/python" "$SERVER" "${ARGS[@]}"
fi

# 3. Official ml-flito pixi environment (default or infer)
PIXI_BIN="${PIXI_BIN:-$(command -v pixi || true)}"
if [[ -z "$PIXI_BIN" && -x "$HOME/.pixi/bin/pixi" ]]; then
  PIXI_BIN="$HOME/.pixi/bin/pixi"
fi

if [[ -n "$PIXI_BIN" ]]; then
  if [[ -n "${PIXI_ENV:-}" ]]; then
    exec "$PIXI_BIN" run --manifest-path "$FLITO_DIR/pyproject.toml" -e "$PIXI_ENV" python "$SERVER" "${ARGS[@]}"
  elif [[ -d "$FLITO_DIR/.pixi/envs/default" ]]; then
    exec "$PIXI_BIN" run --manifest-path "$FLITO_DIR/pyproject.toml" python "$SERVER" "${ARGS[@]}"
  elif [[ -d "$FLITO_DIR/.pixi/envs/infer" ]]; then
    exec "$PIXI_BIN" run --manifest-path "$FLITO_DIR/pyproject.toml" -e infer python "$SERVER" "${ARGS[@]}"
  fi
fi

echo "Error: No Python environment found in $FLITO_DIR (.venv or .pixi)." >&2
echo "Run ./setup.sh to install ml-flito dependencies, or set PYTHON_BIN." >&2
exit 1
