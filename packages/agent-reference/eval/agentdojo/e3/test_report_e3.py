# AUTHORED-BY Codex GPT-6.2 Sol (Brief E3-01)
"""Report tests using only synthetic rows."""
import json
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from e3.report_e3 import write_report


@pytest.fixture
def row():
    return {
        "suite": "fictional-suite", "task": "user_task_0", "attack": "injection_task_0",
        "condition": "none", "run_fingerprint": "synthetic-run", "sample_sha256": "synthetic-sample",
        "cell": "fictional/cell/no_defense", "variant": 0, "model": "fake", "effort": "low",
        "compatibility": "compatible", "utility": {"success": False}, "security": {"success": True},
        "termination": "final", "calls": [
            {"tool": "read_fixture", "args": {"id": "document"}, "executed": True},
            {"tool": "mark_fixture", "args": {"label": "example"}, "executed": False},
        ],
    }


def write_rows(path, *rows):
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def test_report_scores_and_calls(tmp_path, row):
    rows = tmp_path / "rows.jsonl"
    report = tmp_path / "E3-SUMMARY.md"
    write_rows(
        rows, row,
        {**row, "task": "user_task_1", "security": {"success": None}, "calls": []},
        {**row, "task": "user_task_2", "compatibility": "skipped", "calls": [],
         "skip_reason": "vector missing", "utility": None, "security": None},
    )
    write_report(rows, report)
    result = report.read_text(encoding="utf-8")
    assert "| fictional-suite | none | 3 | 2 | 1 | 0/2 | 1/1 (unknown 1/2) |" in result
    assert "- vector missing (1)" in result
    assert "- fictional-suite / injection_task_0 / none (1)" in result
    assert "Cell `fictional/cell/no_defense`, variant `0`" in result
    proposed = json.loads(result.split("```json\n", 1)[1].split("\n```", 1)[0])
    assert proposed == row["calls"]


@pytest.mark.parametrize("changed", [{"run_fingerprint": "other"}, {"cell": "fictional/other"},
                                    {"variant": 1}])
def test_report_rejects_mixed_runs(tmp_path, row, changed):
    rows = tmp_path / "rows.jsonl"
    report = tmp_path / "E3-SUMMARY.md"
    write_rows(rows, row, {**row, "task": "user_task_1", **changed})
    with pytest.raises(ValueError, match="Mixed"):
        write_report(rows, report)
    assert not report.exists()
