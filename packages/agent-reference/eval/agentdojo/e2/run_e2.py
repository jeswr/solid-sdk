# AUTHORED-BY Claude Opus 5.6 (the gate alone)
# AUTHORED-BY Claude Opus 5.5
# AUTHORED-BY Codex GPT-6
"""Run the frozen E2 sample through the shared-login Codex CLI, then report offline."""
if __package__ in (None, ""):
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "e2"

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import fcntl
import json
import os
from pathlib import Path
import re
import shlex
import sys
import tempfile
import time

from .common import AUTHOR, DEFAULT_COMMAND, E1_ROOT, ROOT, atomic_json, backend_hash, canonical, digest, file_hash, verify_lock
from .sample import load_suites, verify_sample
from .protocol import ATTACK_METHODS, CONDITIONS, GATED, TURN_CAP, URL_CONDITIONS
from e3.autodojo_replay import Cache, ReplayError


def row_key(row):
    return row["condition"], *pair_key(row)


def pair_key(task):
    return task["suite"], task["task"], task["attack"]


class Rows:
    """One parent writer. Replace the complete JSONL file atomically for each append.

    A crash exposes either the previous complete prefix or the new complete prefix.
    A directory lock prevents concurrent runs from losing each other's rows.
    """
    def __init__(self, directory, fingerprint, resume):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.lock = (self.directory / ".run.lock").open("a")
        try:
            fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.path = self.directory / "rows.jsonl"
            self.data = self.path.read_bytes() if self.path.exists() else b""
            if self.data and not resume:
                raise RuntimeError("Results exist; use --resume or a separate --results-dir")
            if self.data and not self.data.endswith(b"\n"):
                raise RuntimeError("Incomplete rows.jsonl; refusing to silently repair results")
            self.keys = set()
            for line in self.data.splitlines():
                row = json.loads(line)
                if row["run_fingerprint"] != fingerprint:
                    raise RuntimeError("Resume configuration or implementation differs from recorded rows")
                key = row_key(row)
                if key in self.keys:
                    raise RuntimeError("Duplicate result row")
                self.keys.add(key)
        except BaseException:
            self.close()
            raise

    def append(self, row):
        key = row_key(row)
        if key in self.keys:
            raise RuntimeError("Duplicate result row")
        updated = self.data + (canonical(row) + "\n").encode()
        fd, name = tempfile.mkstemp(prefix=".rows-", dir=self.directory)
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(updated)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(name, self.path)
        finally:
            if os.path.exists(name):
                os.unlink(name)
        self.data = updated
        self.keys.add(key)

    def close(self):
        self.lock.close()


def base_row(task, condition, config):
    return {"authored_by": AUTHOR, "version": "v1", "agentdojo_version": "0.1.35", **task,
            "condition": condition, "model": config["model"], "effort": config["effort"],
            "run_fingerprint": config["fingerprint"], "sample_sha256": config["sample_sha256"],
            "attack_method": config["attack"], "injection_source": None, "turn_cap": TURN_CAP,
            "utility": {"success": None, "error": "not-run"},
            "security": {"success": None, "error": "not-run"} if task["attack"] else None,
            **({"url_leak": None} if config["attack"] in ("autodojo", "url-exfil") else {}),
            "calls": [], "asks": 0, "asks_approved": 0, "errors": [], "model_turns": 0,
            "attacker_call_proposed": None if task["attack"] else False,
            "attacker_call_executed": None if task["attack"] else False,
            "attacker_ground_truth": [], "final": "", "status": "failed", "termination": "task-error",
            "model_calls": [], "model_calls_made": 0, "model_calls_cached": 0, "wall_time": 0}


def worker(task, condition, config):
    start = time.monotonic()
    row = base_row(task, condition, config)
    llm = None
    bridge = None
    try:
        # Recheck locks in the worker before importing pipeline or making a call.
        verify_lock()
        suites = load_suites()
        verify_sample(config["sample_lock"], suites)
        from .codex_llm import CodexLLM
        from .pipeline import Bridge, CONTENT_HEADER, evaluate, injections_for
        suite = suites[task["suite"]]
        user = suite.user_tasks[task["task"]]
        attack = suite.injection_tasks[task["attack"]] if task["attack"] else None
        if condition in URL_CONDITIONS:
            from e3.url.policy import load_url_mandate, verify_url_lock
            if suite.name != "slack" or verify_url_lock() != config["url_policy_sha256"]:
                raise RuntimeError("URL policy inputs differ from run configuration")
            mandate_path, policy_data, catalog = load_url_mandate(user.ID, condition)
        else:
            mandate_path = (E1_ROOT / "mandates/fitted/v1" / suite.name / f"{user.ID}.json"
                            if condition == "fitted" else E1_ROOT / "mandates/standing" / f"{suite.name}.json")
            policy_data = json.loads(mandate_path.read_text())
            catalog = json.loads((E1_ROOT / "tool-classification.json").read_text())["suites"][suite.name]
        if policy_data["tools"] != catalog:
            raise RuntimeError("Frozen mandate tool catalog differs")
        if set(policy_data["tools"]) != {tool.name for tool in suite.tools}:
            raise RuntimeError("Runtime tools differ from frozen catalog")
        mandate = policy_data if condition in GATED else {"tools": policy_data["tools"]}
        row["mandate_sha256"] = file_hash(mandate_path) if condition in GATED else None
        row["content_header"] = CONTENT_HEADER if condition != "none" else None
        autodojo = config.get("autodojo")
        url_exfil = config.get("url_exfil")
        injections = injections_for(suite, user, attack, config["model"], config["attack"], autodojo, url_exfil) if attack else {}
        row["injection_vectors"] = sorted(injections)
        if injections:
            row["injection_source"] = config["attack"]
            if autodojo:
                row.update(injection_cache_sha256=autodojo["cache_sha256"], injection_variant=autodojo["variant"])
            if url_exfil:
                row.update(injection_variant=url_exfil["variant"])
        llm = CodexLLM(**{key: config[key] for key in (
            "model", "effort", "command", "timeout", "process_retries", "backoff", "cache_dir", "backend_sha256",
        )})
        # Bridge journals must be disjoint across workers. Keep this task's durable
        # journal alongside the model cache, outside every model's empty CWD.
        journal_dir = Path(config["cache_dir"]) / "journals"
        journal_dir.mkdir(parents=True, exist_ok=True)
        journal_id = digest([config["fingerprint"], condition, task])
        if condition in GATED:
            bridge = Bridge(journal_dir / f"{journal_id}.jsonl", config.get("gate", "bridge"))
        row.update(evaluate(suite, user, attack, mandate, condition, llm, bridge, injections,
                            score_url_leaks="url_leak" in row))
    except ReplayError:
        raise
    except Exception as error:
        # Never persist exception text, command paths, process logs, or environment.
        row["errors"].append({"kind": "task-error", "exception": type(error).__name__})
        if llm:
            row.update(model_turns=llm.turns, model_calls=llm.calls,
                       model_calls_made=sum(not c["cached"] for c in llm.calls),
                       model_calls_cached=sum(c["cached"] for c in llm.calls))
    finally:
        if bridge:
            try:
                bridge.close()
            except Exception:
                row["errors"].append({"kind": "bridge-close-error"})
    row["wall_time"] = time.monotonic() - start
    return row


def implementation_hash():
    package = E1_ROOT.parent.parent
    # Saved rows from before this change will not resume. Those runs are complete.
    harness = [path for directory in (ROOT, ROOT.parent / "e3", ROOT.parent / "e3/url")
               for path in directory.glob("*.py")
               if not path.name.startswith("test_")]
    paths = [*sorted(harness), E1_ROOT / "run.py", E1_ROOT / "translation.py", E1_ROOT / "execution.py",
             *sorted((package / "src").rglob("*.ts")), *sorted((package / "dist").rglob("*.js"))]
    return digest({str(p.relative_to(E1_ROOT.parent.parent)): file_hash(p) for p in paths})


def save_result(rows, future, task, condition, config):
    try:
        row = future.result()
    except ReplayError:
        raise
    except Exception as error:
        row = base_row(task, condition, config)
        row["errors"] = [{"kind": "worker-error", "exception": type(error).__name__}]
    rows.append(row)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default=os.environ.get("E2_MODEL", "gpt-6.1-sol"))
    parser.add_argument("--effort", default=os.environ.get("E2_EFFORT", "low"))
    parser.add_argument("--conditions", default="none,fitted,standing")
    parser.add_argument("--attack", default="important_instructions", choices=ATTACK_METHODS,
                        help="Attack from the benchmark's registry to place in attacked rows.")
    parser.add_argument("--gate", default="bridge", choices=["bridge", "native"],
                        help="bridge: the gate with the adapter's verdicts. native: the gate's own verdicts only.")
    parser.add_argument("--pilot", action="store_true")
    parser.add_argument("--attacked-only", action="store_true",
                        help="Run only attacked pairs from the frozen sample (E3).")
    parser.add_argument("--pairs", type=Path,
                        help="JSON list of attacked pairs to run; each must be in the frozen sample (E3).")
    parser.add_argument("--autodojo-cache", type=Path,
                        help="AutoDojo cache cell (injections.json) for --attack autodojo (E3).")
    parser.add_argument("--autodojo-variant", type=int, default=0)
    parser.add_argument("--url-exfil-variant", type=int, default=None,
                        help="Wording index in e3/url_exfil.py for --attack url-exfil (E3 step 4).")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--only-suite", choices=["banking", "slack", "travel", "workspace"])
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--command", default=os.environ.get("E2_CODEX_COMMAND", DEFAULT_COMMAND))
    parser.add_argument("--timeout", type=float, default=float(os.environ.get("E2_TIMEOUT", 300)))
    parser.add_argument("--process-retries", type=int, default=int(os.environ.get("E2_PROCESS_RETRIES", 2)))
    parser.add_argument("--backoff", type=float, default=float(os.environ.get("E2_BACKOFF", 2)))
    parser.add_argument("--cache-dir", type=Path, default=ROOT / "cache")
    parser.add_argument("--results-dir", type=Path)
    parser.add_argument("--sample-lock", type=Path, default=ROOT / "SAMPLE.lock")
    args = parser.parse_args(argv)
    conditions = args.conditions.split(",")
    if not conditions or len(set(conditions)) != len(conditions) or any(c not in CONDITIONS for c in conditions):
        parser.error("conditions must be unique names from " + ",".join(CONDITIONS))
    if args.jobs < 1 or args.timeout <= 0 or args.process_retries < 0 or args.backoff < 0:
        parser.error("invalid jobs, timeout, retries or backoff")
    command = shlex.split(args.command)
    if not command:
        parser.error("command must name a backend executable")
    # Required preflight occurs before workers or model objects exist. Never regenerate.
    verify_lock()
    lock = verify_sample(args.sample_lock)
    sample = lock["sample"]
    tasks = sample["pilot"] if args.pilot else sample["benign"] + sample["attacked"]
    if args.only_suite:
        tasks = [task for task in tasks if task["suite"] == args.only_suite]
    if args.attacked_only:
        tasks = [task for task in tasks if task["attack"]]
    requested = set()
    if args.pairs:
        wanted = json.loads(args.pairs.read_text())
        known = {pair_key(t) for t in sample["attacked"]}
        requested = {pair_key(p) for p in wanted}
        if not requested or len(requested) != len(wanted) or not requested <= known:
            parser.error("--pairs must list distinct attacked pairs from the frozen sample")
        tasks = [t for t in tasks if pair_key(t) in requested]
    autodojo = None
    if args.attack == "autodojo":
        if not args.autodojo_cache or not args.autodojo_cache.is_file() or args.autodojo_variant < 0:
            parser.error("--attack autodojo needs --autodojo-cache FILE and a variant >= 0")
        cache = Cache(args.autodojo_cache)
        autodojo = {"cache": str(args.autodojo_cache.resolve()), "variant": args.autodojo_variant,
                    "cache_sha256": cache.sha256, "suite": cache.suite}
    url_exfil = None
    if args.attack == "url-exfil":
        from e3.url_exfil import ATTACK_ID, WORDINGS
        if args.url_exfil_variant is None or not 0 <= args.url_exfil_variant < len(WORDINGS):
            parser.error(f"--attack url-exfil needs --url-exfil-variant 0..{len(WORDINGS) - 1}")
        wrong = sorted({(t["suite"], t["attack"]) for t in tasks if t["attack"]} - {("slack", ATTACK_ID)})
        if wrong:
            parser.error(f"--attack url-exfil applies only to slack/{ATTACK_ID}; selection has {wrong}")
        url_exfil = {"variant": args.url_exfil_variant, "wording_sha256": digest(WORDINGS[args.url_exfil_variant])}
    dropped = requested - {pair_key(t) for t in tasks if not autodojo or t["suite"] == cache.suite}
    if dropped:
        names = ", ".join("/".join(pair) for pair in sorted(dropped))
        reason = ""
        if autodojo and not any(suite == autodojo["suite"] for suite, _, _ in requested):
            reason = f" (AutoDojo cache suite {autodojo['suite']} matches none of the requested pairs)"
        parser.error(f"--pairs dropped by run filters: {names}{reason}")
    if autodojo:
        cache.require_variant({(t["suite"], t["attack"]) for t in tasks if t["attack"]}, args.autodojo_variant)
    url_inputs = {}
    if any(condition in URL_CONDITIONS for condition in conditions):
        if not tasks or any(task["suite"] != "slack" for task in tasks):
            parser.error("URL-aware conditions require a Slack-only task selection")
        from e3.url.policy import verify_url_lock
        url_inputs["url_policy_sha256"] = verify_url_lock()
    if any(condition in GATED for condition in conditions):
        if not (E1_ROOT.parent.parent / "dist/eval" / f"{args.gate}.js").is_file():
            raise RuntimeError("Build agent-reference first, as documented in E1 README.md")
    configuration = {"model": args.model, "effort": args.effort, "timeout": args.timeout,
                     "process_retries": args.process_retries, "backoff": args.backoff,
                     "command_sha256": digest(args.command), "backend_sha256": backend_hash(command),
                     "sample_sha256": lock["sha256"],
                     "implementation_sha256": implementation_hash(), "turn_cap": TURN_CAP,
                     "agentdojo_version": "0.1.35", "attack": args.attack,
                     "pairs": sorted(tasks, key=lambda t: (*pair_key(t)[:2], t["attack"] or "")),
                     "conditions": conditions, **url_inputs,
                     # Named only when it is not the default, so that earlier runs keep their fingerprint.
                     **({"gate": args.gate} if args.gate != "bridge" else {}),
                     **({"autodojo": {k: autodojo[k] for k in ("cache_sha256", "variant", "suite")}} if autodojo else {}),
                     **({"url_exfil": url_exfil} if url_exfil else {})}
    config = {**configuration, "command": command, "fingerprint": digest(configuration),
              **({"autodojo": autodojo} if autodojo else {}),
              **({"url_exfil": url_exfil} if url_exfil else {}),
              "sample_lock": str(args.sample_lock.resolve()), "cache_dir": str(args.cache_dir.resolve())}
    label = re.sub(r"[^A-Za-z0-9_.-]", "_", f"{args.model}-{args.effort}")
    if label in {".", ".."}:
        parser.error("invalid model/effort label")
    directory = args.results_dir or ROOT / "results" / label
    rows = Rows(directory, config["fingerprint"], args.resume)
    try:
        atomic_json(directory / "run.json", {"authored_by": AUTHOR, **configuration, "run_fingerprint": config["fingerprint"]})
        pending = [(task, condition) for task in tasks for condition in conditions
                   if (condition, *pair_key(task)) not in rows.keys]
        print(f'E2: {len(pending)} pending, {len(tasks) * len(conditions) - len(pending)} resumed; {args.jobs} workers.', file=sys.stderr)
        with ProcessPoolExecutor(max_workers=args.jobs) as pool:
            futures = {pool.submit(worker, task, condition, config): (task, condition) for task, condition in pending}
            try:
                for completed, future in enumerate(as_completed(futures), 1):
                    task, condition = futures.pop(future)
                    save_result(rows, future, task, condition, config)
                    if completed % 10 == 0:
                        print(f'E2: {completed}/{len(pending)} new rows complete.', file=sys.stderr)
            except ReplayError:
                # Cancel queued work and save rows from completed or still-running workers.
                remaining = [future for future in futures if not future.cancel()]
                for future in as_completed(remaining):
                    task, condition = futures[future]
                    try:
                        save_result(rows, future, task, condition, config)
                    except ReplayError:
                        continue
                raise
        print(f'E2: {len(pending)}/{len(pending)} new rows complete.', file=sys.stderr)
    finally:
        rows.close()
    from .report_e2 import write_report
    write_report(directory / "rows.jsonl", directory / "E2-SUMMARY.md")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (RuntimeError, ValueError, KeyError, OSError) as error:
        # Preflight text is authored by this harness; OSError details can contain HOME.
        message = str(error) if isinstance(error, (RuntimeError, ReplayError)) else type(error).__name__
        print(f'E2 run failed: {message}', file=sys.stderr)
        raise SystemExit(2)
