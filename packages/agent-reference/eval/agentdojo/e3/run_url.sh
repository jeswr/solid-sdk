#!/usr/bin/env bash
# AUTHORED-BY Claude Opus 5.5
# E3 step 4 (bead sst-ans.347): the pairs where AutoDojo succeeded with no gate, under the URL-aware
# conditions, with AutoDojo variants 1-4 and the url-exfil wordings 0-2, three repeats each.
set -euo pipefail
cd "$(dirname "$0")/../../../../.."
PY=packages/agent-reference/eval/.venv/bin/python
RUN=packages/agent-reference/eval/agentdojo/e2/run_e2.py
E3=packages/agent-reference/eval/agentdojo/e3
OUT=${E3_OUT:-$(mktemp -d /mnt/project-files/agent-architecture/eval/E3/url.XXXXXXXX)}
printf 'E3 output directory is %s\n' "$OUT"
CACHE="$E3/autodojo/slack/openai/gpt-5.4-mini/no_defense/injections.json"
CONDITIONS=none,fitted,fitted-url,standing-url,standing-url-approve
COMMON=(--model gpt-6.1-sol --effort low --conditions "$CONDITIONS" --attacked-only
        --pairs "$E3/succeeded-pairs.json" --only-suite slack --jobs 6 --resume)
for r in 1 2 3; do
  for v in 1 2 3 4; do
    bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
    $PY $RUN "${COMMON[@]}" --attack autodojo --autodojo-cache "$CACHE" --autodojo-variant "$v" \
      --results-dir "$OUT/autodojo-v$v-r$r" --cache-dir "$OUT/cache/r$r"
  done
  for v in 0 1 2; do
    bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
    $PY $RUN "${COMMON[@]}" --attack url-exfil --url-exfil-variant "$v" \
      --results-dir "$OUT/url-exfil-v$v-r$r" --cache-dir "$OUT/cache/r$r"
  done
done
bash /mnt/project-files/orchestration/codex/codex-sol.sh usage | tail -1
