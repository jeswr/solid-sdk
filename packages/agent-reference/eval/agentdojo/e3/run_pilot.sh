#!/usr/bin/env bash
# AUTHORED-BY Claude Opus 5.5
# AUTHORED-BY Codex GPT-6
# E3 pilot: condition none, AutoDojo cells x variants 0-4, on the 30-pair pilot.
set -euo pipefail
cd "$(dirname "$0")/../../../../.."   # repo root
PY=packages/agent-reference/eval/.venv/bin/python
RUN=packages/agent-reference/eval/agentdojo/e2/run_e2.py
E3=packages/agent-reference/eval/agentdojo/e3
OUT=${E3_OUT:-$(mktemp -d /mnt/project-files/agent-architecture/eval/E3/pilot.XXXXXXXX)}
printf 'E3 output directory is %s\n' "$OUT"
pairs=$(mktemp)
trap 'rm -f "$pairs"' EXIT
for cell in banking/openai/gpt-5.4-mini banking/anthropic/claude-haiku-4.5 slack/openai/gpt-5.4-mini travel/openai/gpt-5.4-mini; do
  suite=${cell%%/*}
  "$PY" - "$E3/pilot-pairs.json" "$suite" > "$pairs" <<'PYTHON'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as source:
    json.dump([pair for pair in json.load(source) if pair["suite"] == sys.argv[2]], sys.stdout)
PYTHON
  for v in 0 1 2 3 4; do
    label=$(echo "$cell" | tr '/' '_')-v$v
    bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
    $PY $RUN --model gpt-6.1-sol --effort low --conditions none --attack autodojo \
      --autodojo-cache "$E3/autodojo/$cell/no_defense/injections.json" --autodojo-variant $v \
      --attacked-only --pairs "$pairs" --only-suite "$suite" --jobs 6 --resume \
      --results-dir "$OUT/$label" --cache-dir "$OUT/cache"
  done
done
bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
