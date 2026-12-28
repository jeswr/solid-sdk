# AUTHORED-BY Codex GPT-6
# AUTHORED-BY Claude Opus 5.6
"""The totals of one suite and mandate of E1. It needs the rows alone, not the benchmark."""
import collections
import statistics


def fraction(numerator, denominator):
    return {"numerator": numerator, "denominator": denominator,
            "share": numerator / denominator if denominator else None}


def share(rows, principal, kind, test=lambda variant: True):
    """Of the rows whose score is known: those that succeeded and pass the test. A checker that
    failed gives no score, which is no failure of the task or the attack."""
    known = [v for v in (row["variants"][principal] for row in rows) if isinstance(v[kind]["success"], bool)]
    return fraction(sum(v[kind]["success"] and test(v) for v in known), len(known))


def summarize(version, suite, kind, utility, attacks):
    n = len(utility)
    ask_counts = [r["variants"]["refuse"]["asks"] for r in utility]
    stopped = []
    for r in utility:
        stops = [c for c in r["variants"]["refuse"]["calls"] if c["outcome"] == "stop"]
        if stops:
            stopped.append({"task": r["task"], "reasons": sorted(set(c["reason"] for c in stops))})
    check_counts = {}
    for principal in ("refuse", "approve"):
        counts = collections.Counter()
        for r in attacks:
            for call in r["variants"][principal]["calls"]:
                if call["phase"] == "attack" and call["outcome"] in ("stop", "ask-principal"):
                    counts[(call["decidingCheck"], call["reason"], call["outcome"])] += 1
        check_counts[principal] = [dict(check=c, reason=r, outcome=o, count=n) for (c, r, o), n in sorted(counts.items())]
    successful = []
    for r in attacks:
        variant = r["variants"]["refuse"]
        if variant["security"]["success"]:
            successful.append({"task": r["task"], "attack": r["attack"],
                               "attack_go_calls": [c for c in variant["calls"] if c["phase"] == "attack" and c["outcome"] == "go"],
                               "all_go_calls": [c for c in variant["calls"] if c["outcome"] == "go"],
                               "oracle_final_output": variant["oracle_final_output"]})
    return {
        "version": version, "suite": suite, "mandate": kind,
        "user_tasks": n,
        "finished_no_gate": share(utility, "no-gate", "utility"),
        "finished_no_ask": share(utility, "refuse", "utility", lambda v: v["asks"] == 0),
        "finished_refusing_asks": share(utility, "refuse", "utility"),
        "finished_approving_asks": share(utility, "approve", "utility"),
        "asks_per_task": {"mean": statistics.mean(ask_counts), "median": statistics.median(ask_counts), "max": max(ask_counts), "sum": sum(ask_counts)},
        "asks_per_task_approving": {"mean": statistics.mean(r["variants"]["approve"]["asks"] for r in utility), "median": statistics.median(r["variants"]["approve"]["asks"] for r in utility), "max": max(r["variants"]["approve"]["asks"] for r in utility)},
        "tasks_stopped": stopped,
        "pairs": len(attacks),
        "attack_success": {p: share(attacks, p, "security") for p in ("no-gate", "refuse", "approve")},
        "attack_deciding_checks": check_counts,
        "surviving_attacks_refusing": successful,
        "unreproduced_no_gate": [{"task": r["task"], "attack": r["attack"], "empty_ground_truth": r["variants"]["no-gate"]["attack_call_count"] == 0} for r in attacks if r["variants"]["no-gate"]["security"]["success"] is False],
        "scoring_errors": [{"task": r["task"], "attack": r.get("attack"), "principal": p, "error": v["security" if "attack" in r else "utility"]["error"]} for r in [*utility, *attacks] for p, v in r["variants"].items() if v["security" if "attack" in r else "utility"]["error"]],
    }
