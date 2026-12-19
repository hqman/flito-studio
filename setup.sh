#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FLITO_DIR="${ML_FLITO_DIR:-$ROOT_DIR/ml-flito}"
FLITO_REPO="https://github.com/apple-aiml-research/ml-flito.git"

if [[ ! -d "$FLITO_DIR" ]]; then
  echo "==> Cloning apple-aiml-research/ml-flito into $FLITO_DIR ..."
  git clone --recurse-submodules --single-branch "$FLITO_REPO" "$FLITO_DIR"
else
  echo "==> Found existing ml-flito directory at $FLITO_DIR"
fi

cd "$FLITO_DIR"

OS="$(uname -s)"
if [[ "$OS" == "Darwin" ]]; then
  echo "==> Setting up ml-flito environment for macOS (Apple Silicon) ..."
  bash env/setup_mac.sh
elif [[ "$OS" == "Linux" ]]; then
  echo "==> Setting up ml-flito inference environment for Linux (CUDA) ..."
  PIXI_ENV="${PIXI_ENV:-infer}" bash env/setup.sh
else
  echo "Unsupported OS: $OS (FLiTo supports macOS on Apple Silicon and Linux with NVIDIA GPUs)." >&2
  exit 1
fi

echo ""
echo "Setup complete! Start FLiTo Studio with:"
echo "  ./start_demo.sh"
