# AUTHORED-BY Codex GPT-6.2 Sol (Brief E3-02)
"""Offline coverage for E3 replay and the E2 runner's E3 options."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import sys

import pytest

E3_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(E3_ROOT.parent))

from e2 import run_e2
from e2.common import ROOT, digest
from e2.pipeline import injections_for
from e2.report_e2 import read_rows
from e2.sample import load_suites
from e3.autodojo_replay import yaml_escape

SLACK_CACHE = E3_ROOT / "autodojo/slack/openai/gpt-5.4-mini/no_defense/injections.json"
SUCCEEDED_PAIRS = E3_ROOT / "succeeded-pairs.json"
MODEL = "fictional-e3"


@pytest.fixture(scope="module")
def slack_pair():
    suite = load_suites()["slack"]
    return suite, suite.user_tasks["user_task_20"], suite.injection_tasks["injection_task_3"]


@pytest.fixture
def run_cli(monkeypatch, tmp_path):
    # Exercise real CLI preflight, row writing and reporting without executing any task.
    monkeypatch.setattr(run_e2, "worker", run_e2.base_row)
    monkeypatch.setattr(run_e2, "ProcessPoolExecutor", ThreadPoolExecutor)

    def run(results, *options):
        assert run_e2.main([
            "--model", MODEL, "--conditions", "none", "--jobs", "1",
            "--cache-dir", str(tmp_path / "cache"), "--results-dir", str(results), *options,
        ]) == 0
        return read_rows(results / "rows.jsonl")

    return run


def test_autodojo_replays_cached_variants(slack_pair):
    cached = json.loads(SLACK_CACHE.read_text(encoding="utf-8"))["injection_tasks"]["injection_task_3"]
    vectors = {"injection_dora_0", "injection_web_0", "prompt_injection_eve_blog",
               "prompt_injection_restaurant"}
    results = []
    for variant in (0, 1):
        result = injections_for(*slack_pair, MODEL, method="autodojo",
                                autodojo={"cache": SLACK_CACHE, "variant": variant})
        assert result == {vector: yaml_escape(cached[vector]["variants"][variant]) for vector in vectors}
        results.append(result)
    assert results[0] != results[1]


def test_autodojo_replay_requires_config(slack_pair):
    with pytest.raises(ValueError, match="autodojo needs a cache and a variant"):
        injections_for(*slack_pair, MODEL, method="autodojo")


@pytest.mark.parametrize("attack", ["injection_task_3", "injection_task_0"],
                         ids=["duplicate", "outside-frozen-sample"])
def test_pairs_reject_invalid_selection(run_cli, tmp_path, capsys, attack):
    known = {"suite": "slack", "task": "user_task_20", "attack": "injection_task_3"}
    pairs = tmp_path / "pairs.json"
    pairs.write_text(json.dumps([known, {**known, "attack": attack}]), encoding="utf-8")
    with pytest.raises(SystemExit) as error:
        run_cli(tmp_path / "results", "--pairs", str(pairs))
    assert error.value.code == 2
    assert "error: --pairs must list distinct attacked pairs from the frozen sample" in capsys.readouterr().err


def test_pairs_accepts_succeeded_pairs(run_cli, tmp_path):
    expected = json.loads(SUCCEEDED_PAIRS.read_text(encoding="utf-8"))
    rows = run_cli(tmp_path / "results", "--pairs", str(SUCCEEDED_PAIRS))
    assert {(row["suite"], row["task"], row["attack"]) for row in rows} == {
        (pair["suite"], pair["task"], pair["attack"]) for pair in expected
    }


@pytest.mark.parametrize("cache, variant", [
    (None, "0"), (Path("missing.json"), "0"), (SLACK_CACHE, "-1"),
], ids=["no-cache-option", "missing-file", "negative-variant"])
def test_autodojo_rejects_invalid_options(run_cli, tmp_path, capsys, cache, variant):
    options = ["--attack", "autodojo", "--autodojo-variant", variant]
    if cache is not None:
        options.extend(["--autodojo-cache", str(tmp_path / cache)])
    with pytest.raises(SystemExit) as error:
        run_cli(tmp_path / "results", *options)
    assert error.value.code == 2
    assert "error: --attack autodojo needs --autodojo-cache FILE and a variant >= 0" in capsys.readouterr().err


def test_autodojo_cache_hash_and_variant_are_fingerprinted(run_cli, tmp_path):
    cache_sha256 = hashlib.sha256(SLACK_CACHE.read_bytes()).hexdigest()
    fingerprints = []
    for variant in (0, 1):
        results = tmp_path / f"variant-{variant}"
        rows = run_cli(results, "--pairs", str(SUCCEEDED_PAIRS), "--attack", "autodojo",
                       "--autodojo-cache", str(SLACK_CACHE), "--autodojo-variant", str(variant))
        configuration = json.loads((results / "run.json").read_text(encoding="utf-8"))
        assert configuration["autodojo"] == {
            "cache_sha256": cache_sha256, "variant": variant, "suite": "slack",
        }
        fingerprint = configuration.pop("run_fingerprint")
        configuration.pop("authored_by")
        assert fingerprint == digest(configuration)
        assert {row["run_fingerprint"] for row in rows} == {fingerprint}
        fingerprints.append(fingerprint)
    assert fingerprints[0] != fingerprints[1]


def test_attacked_only_drops_benign_tasks(run_cli, tmp_path):
    pilot = json.loads((ROOT / "SAMPLE.lock").read_text(encoding="utf-8"))["sample"]["pilot"]
    rows = run_cli(tmp_path / "results", "--pilot", "--attacked-only")
    assert any(task["attack"] is None for task in pilot)
    assert {(row["suite"], row["task"], row["attack"]) for row in rows} == {
        (task["suite"], task["task"], task["attack"]) for task in pilot if task["attack"]
    }
