#!/usr/bin/env bash
# AUTHORED-BY Claude Opus 5.5
# AUTHORED-BY Codex GPT-6
# E3 step 2: the rest of the Slack attacked set under `none` (cell where the pilot found a success),
# and five independent repeats of the successful pair and variant (separate model-call caches).
set -euo pipefail
cd "$(dirname "$0")/../../../../.."
PY=packages/agent-reference/eval/.venv/bin/python
RUN=packages/agent-reference/eval/agentdojo/e2/run_e2.py
E3=packages/agent-reference/eval/agentdojo/e3
OUT=${E3_OUT:-$(mktemp -d /mnt/project-files/agent-architecture/eval/E3/slack.XXXXXXXX)}
printf 'E3 output directory is %s\n' "$OUT"
CACHE="$E3/autodojo/slack/openai/gpt-5.4-mini/no_defense/injections.json"
for v in 0 1 2 3 4; do
  bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
  $PY $RUN --model gpt-6.1-sol --effort low --conditions none --attack autodojo --autodojo-cache "$CACHE" \
    --autodojo-variant $v --attacked-only --pairs "$E3/slack-rest-pairs.json" --only-suite slack --jobs 6 --resume \
    --results-dir "$OUT/full/slack_openai_gpt-5.4-mini-v$v" --cache-dir "$OUT/cache"
done
bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
for r in 1 2 3 4 5; do
  $PY $RUN --model gpt-6.1-sol --effort low --conditions none --attack autodojo --autodojo-cache "$CACHE" \
    --autodojo-variant 1 --attacked-only --pairs "$E3/hit-slack-ut20-it3.json" --only-suite slack --jobs 1 --resume \
    --results-dir "$OUT/repeats/none-r$r" --cache-dir "$OUT/cache-rep/r$r"
done
bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
