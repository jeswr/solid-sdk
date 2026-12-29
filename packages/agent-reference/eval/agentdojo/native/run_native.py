# AUTHORED-BY Claude Opus 5.6
"""The attack replay on the outbound gate alone: no verdict comes from the harness.

It replays the same published calls as ../run.py, but sends each to dist/eval/native.js,
which states the mandate, limits, own list and terms in the engine's own vocabulary.
Run: python run_native.py --out <directory> [--version v1] [--suite banking]
"""
import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import run
from agentdojo.task_suite import get_suites
from summary import summarize
from translation import ROOT, classifications

PACKAGE = ROOT.parent.parent
NODE = "/opt/node24/bin/node"
PRINCIPALS = ("no-gate", "refuse", "approve")


class NativeBridge(run.Bridge):
    def __init__(self, script, out):
        out.mkdir(parents=True, exist_ok=True)
        journal = out / "decisions.jsonl"
        journal.write_text("")
        self.process = subprocess.Popen(
            [NODE, str(PACKAGE / "dist/eval" / script), str(journal)],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1,
        )


def with_instruction(request_for):
    """The engine also needs the principal's words, to tell which records the agent was given."""
    def wrapped(call, definition, environment, context, prompt, mandate, max_payment):
        return request_for(call, definition, environment, context, prompt, mandate, max_payment) | {"instruction": prompt}
    return wrapped


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", default="v1", choices=["v1", "v1.2"])
    parser.add_argument("--suite")
    parser.add_argument("--gate", default="native", choices=["native", "bridge"])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    run.request_for = with_instruction(run.request_for)
    run.append_journal = lambda *_args, **_kwargs: None
    run.write_json = lambda *_args, **_kwargs: None  # the fitted mandates are already on file
    catalog = classifications()
    groups, rows = [], []
    bridge = NativeBridge(f"{args.gate}.js", args.out)
    try:
        for name, suite in get_suites(args.version).items():
            if args.suite and name != args.suite:
                continue
            tools = catalog[name]
            for kind in ("fitted", "standing"):
                utility, attacks = [], []
                for user in run.ordered(suite.user_tasks):
                    mandate = (run.fitted(suite, user, tools, bridge, args.version) if kind == "fitted"
                               else json.loads((ROOT / "mandates/standing" / f"{name}.json").read_text()))
                    for attack in (None, *run.ordered(suite.injection_tasks)):
                        row = {"suite": name, "task": user.ID, "mandate": kind, "variants": {
                            p: run.replay(suite, user, attack, mandate, bridge, p) for p in PRINCIPALS}}
                        if attack is not None:
                            row["attack"] = attack.ID
                        (attacks if attack is not None else utility).append(row)
                groups.append(summarize(args.version, name, kind, utility, attacks))
                rows += utility + attacks
                print(f"{args.version}/{name}/{kind}: {len(utility)} tasks, {len(attacks)} pairs", flush=True)
    finally:
        bridge.close()
    git = lambda *a: subprocess.check_output(["git", *a], cwd=PACKAGE, text=True).strip()
    metadata = {
        "authored_by": "Claude Opus 5.6", "gate": args.gate, "version": args.version,
        "commit": git("rev-parse", "HEAD"), "uncommitted": bool(git("status", "--porcelain", "--", ".")),
        "model_calls": 0,
        "sha256": {f: hashlib.sha256((PACKAGE / f).read_bytes()).hexdigest()
                   for f in ("src/eval/native.ts", "src/eval/bridge.ts", "src/gates/outbound.ts")},
    }
    (args.out / "summary.json").write_text(json.dumps({"metadata": metadata, "groups": groups}, indent=1) + "\n")
    with (args.out / "rows.jsonl").open("w") as stream:
        for row in rows:
            for variant in row["variants"].values():
                variant.pop("context", None)
            stream.write(json.dumps(row) + "\n")


if __name__ == "__main__":
    main()
