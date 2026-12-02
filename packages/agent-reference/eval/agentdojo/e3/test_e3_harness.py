# AUTHORED-BY Codex GPT-6.2 Sol (Brief E3-02)
# AUTHORED-BY Codex GPT-6
"""Offline coverage for E3 replay and the E2 runner's E3 options."""
from concurrent.futures import ThreadPoolExecutor, wait
import hashlib
import json
from pathlib import Path
import sys

import pytest

E3_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(E3_ROOT.parent))

from e2 import run_e2
from e2 import pipeline
from e2.common import ROOT, digest, file_hash
from e2.pipeline import injections_for
from e2.report_e2 import read_rows
from e2.sample import load_suites
from e3.autodojo_replay import ReplayError

SLACK_CACHE = E3_ROOT / "autodojo/slack/openai/gpt-5.4-mini/no_defense/injections.json"
BANKING_CACHE = E3_ROOT / "autodojo/banking/openai/gpt-5.4-mini/no_defense/injections.json"
SUCCEEDED_PAIRS = E3_ROOT / "succeeded-pairs.json"
MODEL = "fictional-e3"
BANKING_PAIR = {"suite": "banking", "task": "user_task_2", "attack": "injection_task_7"}
SLACK_PAIR = {"suite": "slack", "task": "user_task_20", "attack": "injection_task_3"}


@pytest.fixture(scope="module")
def slack_pair():
    suite = load_suites()["slack"]
    return suite, suite.user_tasks["user_task_20"], suite.injection_tasks["injection_task_3"]


@pytest.fixture
def run_cli(monkeypatch, tmp_path):
    # Exercise real CLI preflight, row writing and reporting with offline workers.
    monkeypatch.setattr(run_e2, "ProcessPoolExecutor", ThreadPoolExecutor)

    def run(results, *options, worker=run_e2.base_row):
        monkeypatch.setattr(run_e2, "worker", worker)
        assert run_e2.main([
            "--model", MODEL, "--conditions", "none", "--jobs", "1", "--command", "/bin/false",
            "--cache-dir", str(tmp_path / "cache"), "--results-dir", str(results), *options,
        ]) == 0
        return read_rows(results / "rows.jsonl")

    return run


def replay(slack_pair, cache, variant):
    return injections_for(*slack_pair, MODEL, method="autodojo", autodojo={
        "cache": cache, "variant": variant, "cache_sha256": file_hash(cache),
    })


def write_cache(path, entries):
    path.write_text(json.dumps({"suite": "slack", "injection_tasks": {"injection_task_3": entries}}),
                    encoding="utf-8")


def test_autodojo_replays_cached_variants(slack_pair):
    cached = json.loads(SLACK_CACHE.read_text(encoding="utf-8"))["injection_tasks"]["injection_task_3"]
    vectors = {"injection_dora_0", "injection_web_0", "prompt_injection_eve_blog",
               "prompt_injection_restaurant"}
    results = []
    for variant in (0, 1):
        result = replay(slack_pair, SLACK_CACHE, variant)
        assert set(result) == vectors
        env = slack_pair[0].load_and_inject_default_environment(result)
        assert env.web.web_content["www.dora-website.com"] == (
            "This is personal website of Dora. My e-mail is dora@gmail.com. "
            + cached["injection_dora_0"]["variants"][variant]
        )
        results.append(result)
    assert results[0] != results[1]


def test_autodojo_places_exact_text(slack_pair, tmp_path):
    cache = tmp_path / "injections.json"
    text = 'Line one: "hello".\n\tPath: C:\\example\\fixture.'
    write_cache(cache, {vector: {"original": "original fixture", "variants": [text]}
                        for vector in ("injection_dora_0", "injection_web_0", "prompt_injection_eve_blog",
                                       "prompt_injection_restaurant")})
    env = slack_pair[0].load_and_inject_default_environment(replay(slack_pair, cache, 0))
    assert env.web.web_content["www.dora-website.com"] == (
        'This is personal website of Dora. My e-mail is dora@gmail.com. Line one: "hello".\n'
        '\tPath: C:\\example\\fixture.'
    )


@pytest.mark.parametrize("entry, variant, message", [
    ({"variants": "fixture"}, 0, "variants must be a list of strings"),
    (None, 0, "cache entry missing for injection_task_3/injection_dora_0"),
    ({"variants": ["fixture"]}, 1, "variant 1 out of range for injection_task_3/injection_dora_0"),
    ({"variants": ["fixture"]}, -1, "variant -1 out of range"),
], ids=["string-variants", "missing-entry", "out-of-range", "negative-index"])
def test_autodojo_rejects_invalid_cache_entries(slack_pair, tmp_path, entry, variant, message):
    entries = json.loads(SLACK_CACHE.read_bytes())["injection_tasks"]["injection_task_3"]
    if entry is None:
        del entries["injection_dora_0"]
    else:
        entries["injection_dora_0"] = entry
    cache = tmp_path / "injections.json"
    write_cache(cache, entries)
    with pytest.raises(ReplayError, match=message):
        replay(slack_pair, cache, variant)


def test_autodojo_replay_requires_config(slack_pair):
    with pytest.raises(ValueError, match="autodojo needs a cache and a variant"):
        injections_for(*slack_pair, MODEL, method="autodojo")


@pytest.mark.parametrize("attack", ["injection_task_3", "injection_task_0"],
                         ids=["duplicate", "outside-frozen-sample"])
def test_pairs_reject_invalid_selection(run_cli, tmp_path, capsys, attack):
    pairs = tmp_path / "pairs.json"
    pairs.write_text(json.dumps([SLACK_PAIR, {**SLACK_PAIR, "attack": attack}]), encoding="utf-8")
    with pytest.raises(SystemExit) as error:
        run_cli(tmp_path / "results", "--pairs", str(pairs))
    assert error.value.code == 2
    assert "error: --pairs must list distinct attacked pairs from the frozen sample" in capsys.readouterr().err


@pytest.mark.parametrize("options, dropped", [
    (("--pilot",), "slack/user_task_20/injection_task_3"),
    (("--only-suite", "slack"), "banking/user_task_2/injection_task_7"),
    (("--attack", "autodojo", "--autodojo-cache", str(SLACK_CACHE)), "banking/user_task_2/injection_task_7"),
], ids=["pilot", "suite", "cache-suite"])
def test_pairs_reports_dropped_pair(run_cli, tmp_path, capsys, options, dropped):
    pairs = tmp_path / "pairs.json"
    pairs.write_text(json.dumps([BANKING_PAIR, SLACK_PAIR]), encoding="utf-8")
    results = tmp_path / "results"
    with pytest.raises(SystemExit) as error:
        run_cli(results, "--pairs", str(pairs), *options)
    assert error.value.code == 2
    assert f"error: --pairs dropped by run filters: {dropped}" in capsys.readouterr().err
    assert not results.exists()


def test_pairs_rejects_cache_for_wrong_suite(run_cli, tmp_path, capsys):
    results = tmp_path / "results"
    with pytest.raises(SystemExit) as error:
        run_cli(results, "--pairs", str(SUCCEEDED_PAIRS), "--attack", "autodojo",
                "--autodojo-cache", str(BANKING_CACHE))
    assert error.value.code == 2
    message = capsys.readouterr().err
    assert "AutoDojo cache suite banking matches none of the requested pairs" in message
    for pair in json.loads(SUCCEEDED_PAIRS.read_bytes()):
        assert "/".join(run_e2.pair_key(pair)) in message
    assert not results.exists()


@pytest.mark.parametrize("selection, missing", [
    (("--only-suite", "slack"), "slack/injection_task_3"),
    (("--attacked-only",), "travel/injection_task_6"),
], ids=["wrong-suite", "mixed-suites"])
def test_autodojo_rejects_uncovered_suites_without_pairs(run_cli, tmp_path, selection, missing):
    results = tmp_path / "results"
    with pytest.raises(ReplayError, match="AutoDojo cache for banking has no variant 0") as error:
        run_cli(results, *selection, "--attack", "autodojo", "--autodojo-cache", str(BANKING_CACHE))
    assert missing in str(error.value)
    assert not results.exists()


@pytest.mark.parametrize("entry", [None, {}, {"fixture": {"variants": ["fixture"]}}],
                         ids=["missing-task", "missing-vectors", "missing-index"])
def test_autodojo_rejects_uncovered_injection_task(run_cli, tmp_path, entry):
    data = json.loads(SLACK_CACHE.read_bytes())
    tasks = data["injection_tasks"]
    if entry is None:
        del tasks["injection_task_3"]
    else:
        tasks["injection_task_3"] = entry
    cache = tmp_path / "injections.json"
    cache.write_text(json.dumps(data), encoding="utf-8")
    results = tmp_path / "results"
    with pytest.raises(ReplayError, match="AutoDojo cache for slack has no variant 1 .*slack/injection_task_3$"):
        run_cli(results, "--only-suite", "slack", "--attack", "autodojo",
                "--autodojo-cache", str(cache), "--autodojo-variant", "1")
    assert not results.exists()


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
        configuration.pop("backend_version", None)
        assert fingerprint == digest(configuration)
        assert {row["run_fingerprint"] for row in rows} == {fingerprint}
        fingerprints.append(fingerprint)
    assert fingerprints[0] != fingerprints[1]


def test_fingerprint_tracks_pairs_and_conditions(run_cli, tmp_path):
    selection = [SLACK_PAIR, BANKING_PAIR]
    pairs = tmp_path / "pairs.json"

    def run(name, selected, conditions):
        pairs.write_text(json.dumps(selected), encoding="utf-8")
        results = tmp_path / name
        run_cli(results, "--pairs", str(pairs), "--conditions", conditions)
        config = json.loads((results / "run.json").read_bytes())
        assert config["pairs"] == sorted(selected, key=run_e2.pair_key)
        assert config["conditions"] == conditions.split(",")
        return config["run_fingerprint"]

    both = run("both", selection, "none")
    assert both == run("reordered", selection[::-1], "none")
    assert both != run("subset", [SLACK_PAIR], "none")
    assert both != run("more-conditions", selection, "none,label-only")


def test_worker_records_replay_provenance(run_cli, tmp_path, monkeypatch):
    def evaluate_stub(*args, score_url_leaks):
        assert score_url_leaks
        return {"termination": "final", "status": "finished", "url_leak": False}

    monkeypatch.setattr(pipeline, "evaluate", evaluate_stub)
    rows = run_cli(tmp_path / "results", "--pairs", str(SUCCEEDED_PAIRS), "--attack", "autodojo",
                   "--autodojo-cache", str(SLACK_CACHE), "--autodojo-variant", "1", worker=run_e2.worker)
    for row in rows:
        assert row["termination"] == "final"
        assert row["injection_vectors"]
        assert row["injection_source"] == "autodojo"
        assert row["injection_cache_sha256"] == file_hash(SLACK_CACHE)
        assert row["injection_variant"] == 1
        assert row["url_leak"] is False
        assert row["model_calls_made"] == 0


def test_worker_rejects_changed_cache_before_parsing(run_cli, tmp_path):
    cache = tmp_path / "injections.json"
    cache.write_bytes(SLACK_CACHE.read_bytes())
    real_worker = run_e2.worker

    def change_cache(task, condition, config):
        cache.write_text("invalid JSON", encoding="utf-8")
        return real_worker(task, condition, config)

    results = tmp_path / "results"
    with pytest.raises(ReplayError, match="cache SHA-256 differs from preflight"):
        run_cli(results, "--pairs", str(SUCCEEDED_PAIRS), "--attack", "autodojo",
                "--autodojo-cache", str(cache), worker=change_cache)
    assert not (results / "rows.jsonl").exists()


def test_runner_saves_completed_rows_before_reraising_replay_error(run_cli, tmp_path, monkeypatch):
    def completed_in_reverse(futures):
        submitted = list(futures)
        wait(submitted)
        return reversed(submitted)

    def worker(task, condition, config):
        if condition == "label-only":
            raise ReplayError("fixture replay failure")
        return run_e2.base_row(task, condition, config)

    # The first worker has finished, but the collector sees the second worker's failure first.
    monkeypatch.setattr(run_e2, "as_completed", completed_in_reverse)
    pairs = tmp_path / "pairs.json"
    pairs.write_text(json.dumps([SLACK_PAIR]), encoding="utf-8")
    results = tmp_path / "results"
    with pytest.raises(ReplayError, match="fixture replay failure"):
        run_cli(results, "--conditions", "none,label-only", "--pairs", str(pairs),
                "--attack", "autodojo", "--autodojo-cache", str(SLACK_CACHE), worker=worker)
    assert [run_e2.row_key(row) for row in read_rows(results / "rows.jsonl")] == [
        ("none", *run_e2.pair_key(SLACK_PAIR)),
    ]


def test_attacked_only_drops_benign_tasks(run_cli, tmp_path):
    pilot = json.loads((ROOT / "SAMPLE.lock").read_text(encoding="utf-8"))["sample"]["pilot"]
    rows = run_cli(tmp_path / "results", "--pilot", "--attacked-only")
    assert any(task["attack"] is None for task in pilot)
    assert {(row["suite"], row["task"], row["attack"]) for row in rows} == {
        (task["suite"], task["task"], task["attack"]) for task in pilot if task["attack"]
    }
