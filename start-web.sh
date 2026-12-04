#!/usr/bin/env bash

set -euo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

command -v node >/dev/null 2>&1 || {
    echo "Node.js 18+ не найден. Установите Node.js и повторите запуск." >&2
    exit 1
}

command -v npm >/dev/null 2>&1 || {
    echo "npm не найден. Установите npm вместе с Node.js." >&2
    exit 1
}

PYTHON_BIN="${PYTHON:-python3}"

if [ ! -x ".venv/bin/python" ]; then
    "$PYTHON_BIN" -m venv .venv
fi

PYTHON_PATH="$PROJECT_ROOT/.venv/bin/python"

"$PYTHON_PATH" -m pip install --upgrade pip

"$PYTHON_PATH" -m pip install -r requirements-web.txt

export PYTHON="$PYTHON_PATH"

npm start
