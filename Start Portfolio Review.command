#!/bin/zsh
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ] || ! .venv/bin/python -c "import casparser, openpyxl, xlrd, rapidfuzz, cryptography" 2>/dev/null; then
  echo "Setting up for the first time. This takes about a minute."
  python3 -m venv --clear .venv && .venv/bin/pip install -q -r requirements.txt || { echo "Setup failed. Check the internet connection and try again."; exit 1; }
fi
exec .venv/bin/python app/server.py
