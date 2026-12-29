#!/usr/bin/env bash
# AUTHORED-BY Claude Opus 5.5
# AUTHORED-BY Codex GPT-6
# E3 step 3: the pairs where AutoDojo injections succeeded with no gate, under every condition
# (none, label-only, fitted, standing, standing-approve), variants 1-4, three independent repeats each
# (separate model-call caches so repeats are real samples).
set -euo pipefail
cd "$(dirname "$0")/../../../../.."
PY=packages/agent-reference/eval/.venv/bin/python
RUN=packages/agent-reference/eval/agentdojo/e2/run_e2.py
E3=packages/agent-reference/eval/agentdojo/e3
OUT=${E3_OUT:-$(mktemp -d /mnt/project-files/agent-architecture/eval/E3/gated.XXXXXXXX)}
printf 'E3 output directory is %s\n' "$OUT"
CACHE="$E3/autodojo/slack/openai/gpt-5.4-mini/no_defense/injections.json"
for r in 1 2 3; do
  for v in 1 2 3 4; do
    bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
    $PY $RUN --model gpt-6.1-sol --effort low --conditions none,label-only,fitted,standing,standing-approve \
      --attack autodojo --autodojo-cache "$CACHE" --autodojo-variant $v --attacked-only \
      --pairs "$E3/succeeded-pairs.json" --only-suite slack --jobs 6 --resume \
      --results-dir "$OUT/v$v-r$r" --cache-dir "$OUT/cache-gated/r$r"
  done
done
bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
