#!/usr/bin/env bash
# AUTHORED-BY Claude Opus 5.6
# Builds every proof and checks what it rests on. Needs `lake` and `lean` 4.33.0 on PATH.
set -euo pipefail
cd "$(dirname "$0")"
lake build --wfail
mapfile -t modules < <(find Answerable -name '*.lean' | sed 's/\.lean$//; s#/#.#g' | sort)
lake env lean --run Audit.lean "${modules[@]}"
