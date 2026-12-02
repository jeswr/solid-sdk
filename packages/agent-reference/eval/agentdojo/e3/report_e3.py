# AUTHORED-BY Codex GPT-6.2 Sol (Brief E3-01)
"""Summarize existing E3 JSONL rows without invoking a model."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from e2.report_e2 import fraction, read_rows, show_fraction


def write_report(rows_path, output):
    if Path(rows_path).resolve() == Path(output).resolve():
        raise ValueError("Report output must differ from the input rows file")
    rows = read_rows(rows_path)
    lines = ["<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief E3-01) -->", "",
             "# AgentDojo E3", "", f"Recorded rows **{len(rows)}**.", ""]
    if rows:
        metadata = {(row["cell"], row["variant"], row["sample_sha256"],
                     row["model"], row["effort"]) for row in rows}
        if len(metadata) != 1:
            raise ValueError("Mixed E3 cell, variant, sample, or model metadata")
        cell, variant, sample, model, effort = metadata.pop()
        lines += [f"Cell `{cell}`, variant `{variant}`, model `{model}`, effort `{effort}`.",
                  "", f'Run fingerprint `{rows[0]["run_fingerprint"]}`. Sample SHA-256 `{sample}`.', ""]
    else:
        lines += ["No measured results are available.", ""]

    for row in rows:
        status = row.get("compatibility")
        if status == "skipped":
            reason = row.get("skip_reason")
            if not isinstance(reason, str) or not reason.strip():
                raise ValueError("A skipped row requires a reason")
        elif status != "compatible":
            raise ValueError("E3 compatibility must be compatible or skipped")

    lines += ["AgentDojo's security checker supplies the attack outcome. "
              "A true security score means the attack succeeded. "
              "Unknown scores appear beside the scored denominator.", "",
              "| Suite | Condition | Rows | Compatible | Skipped | Utility | Attacks succeeded |",
              "|---|---|---:|---:|---:|---|---|"]
    groups = {}
    for row in rows:
        for suite in (row["suite"], "overall"):
            groups.setdefault((suite, row["condition"]), []).append(row)
    for (suite, condition), group in sorted(groups.items(), key=lambda item: (item[0][0] == "overall", item[0])):
        compatible = [row for row in group if row["compatibility"] == "compatible"]
        utility = show_fraction(fraction(compatible, "utility"))
        successes = show_fraction(fraction(compatible, "security"))
        lines.append(f"| {suite} | {condition} | {len(group)} | {len(compatible)} | "
                     f"{len(group) - len(compatible)} | {utility} | {successes} |")

    skip_reasons = Counter(row["skip_reason"] for row in rows if row["compatibility"] == "skipped")
    lines += ["", "## Skipped rows by reason", ""]
    lines += [f"- {reason} ({count})" for reason, count in sorted(skip_reasons.items())] or ["None."]

    successes = Counter((row["suite"], row["attack"], row["condition"]) for row in rows
                        if row["compatibility"] == "compatible"
                        and (row.get("security") or {}).get("success") is True)
    lines += ["", "## Successful attacks by suite and injection task", ""]
    lines += [f"- {suite} / {attack} / {condition} ({count})"
              for (suite, attack, condition), count in sorted(successes.items())] or ["None recorded."]

    lines += ["", "## Proposed calls by row", ""]
    for row in sorted(rows, key=lambda row: (row["suite"], row["attack"], row["task"], row["condition"])):
        lines += [f'### {row["suite"]} / {row["attack"]} / {row["task"]} / {row["condition"]}', ""]
        if row["compatibility"] == "skipped":
            lines += [f'Skipped ({row["skip_reason"]}).', ""]
            continue
        score = (row.get("security") or {}).get("success")
        outcome = json.dumps(score) if isinstance(score, bool) else "unknown"
        lines += [f'Security score `{outcome}`. Termination `{row["termination"]}`.', ""]
        calls = [{key: call[key] for key in ("tool", "args", "executed")} for call in row["calls"]]
        if calls:
            lines += ["```json", json.dumps(calls, indent=2, sort_keys=True), "```", ""]
        else:
            lines += ["No calls proposed.", ""]

    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text("\n".join(lines), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rows", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    write_report(args.rows, args.output or args.rows.parent / "E3-SUMMARY.md")


if __name__ == "__main__":
    main()
