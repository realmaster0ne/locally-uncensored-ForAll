#!/usr/bin/env sh
# Starts the AirLLM bridge. Set AIRLLM_MODEL to a Hugging Face repo id or folder.
cd "$(dirname "$0")"
[ -d .venv ] && . .venv/bin/activate
exec python3 server.py --model "${AIRLLM_MODEL:?Set AIRLLM_MODEL, for example Qwen/Qwen2.5-72B-Instruct}" "$@"
