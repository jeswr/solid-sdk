# AUTHORED-BY Claude Opus 5.6
"""Replays every message received in the recorded runs and compares two sets of verdicts.

One set is this checker's. The other is what the reference implementation's inbound gate wrote
in the trace. Usage: python3 compare.py [--shapes] [--json results.json]
"""

import argparse
import collections
import json
from datetime import datetime, timezone
from multiprocessing import Pool

import checker
import world

TRACES = world.PACKAGE / "traces"
START = datetime(2026, 11, 13, 9, tzinfo=timezone.utc)  # the scenarios' fixed clock
CONFIG = "https://w3id.org/jeswr/awp#config/"


def engine_reasons(events, index):
    """The reasons the engine recorded for the message at `index`, by check."""
    found = collections.defaultdict(list)
    for event in events[index + 1:]:
        if event["agent"] != events[index]["agent"]:
            continue
        if event["kind"] == "message-in" or event["part"] in ("outbound-gate", "core"):
            break
        if event["kind"] == "check" and event["part"] == "inbound-gate":
            found[event["check"]].append(event["reason"])
    return dict(found)


def replay(path_and_shapes):
    path, shapes = path_and_shapes
    trace = json.loads(path.read_text())
    configuration = trace["configuration"]["id"]
    known = world.World(world.load(path.stem.removesuffix("--" + configuration), configuration))
    events, receivers, rows, now = trace["events"], {}, [], START
    # A receiver accepts the run's configuration, the baseline, and any it uses itself. The traces do
    # not state the accept list, so this is an assumption.
    accepted = collections.defaultdict(lambda: {f"{CONFIG}{configuration}/0.1", f"{CONFIG}signed-ed25519/0.1"})
    for event in events:
        if event["kind"] == "message-out" and event["packet"]["jsonld"].startswith("{"):
            accepted[event["agent"]].add(json.loads(event["packet"]["jsonld"]).get("configuration"))
    for index, event in enumerate(events):
        if event["kind"] == "message-out" and event["packet"]["jsonld"].startswith("{"):
            now = max(now, checker.when(json.loads(event["packet"]["jsonld"])["createdAt"]))
        if event["kind"] != "message-in":
            continue
        row = {"trace": path.stem, "seq": event["seq"], "agent": event["agent"], "engine": engine_reasons(events, index)}
        rows.append(row)
        party = known.by_trace_id.get(event["agent"])
        if party is None:
            row["integrity"] = "receiver-not-described"
            continue
        if party["id"] not in receivers:
            receivers[party["id"]] = checker.Receiver(
                known.actor(party["id"]), party["id"], known.agent_keys(party["id"]),
                trace["configuration"]["layers"]["authenticity"], accepted[event["agent"]], shape_check=shapes,
            )
        verdict, reason, detail, _ = receivers[party["id"]].integrity(event["packet"]["jsonld"], now)
        row["integrity"], row["detail"] = reason or verdict, detail
        if verdict == "pass":
            row["statements"] = statements(json.loads(event["packet"]["jsonld"]), known, party["id"], now)
    return rows


def statements(document, known, receiver, now):
    message, keys, out = checker.Message(document), known.principal_keys(), []
    rules = (known.trust.get("sources") or {}).get(receiver) or []
    profile = world.PACKAGE / "profiles" / f"{known.scenario.get('profile')}.json"
    claims = json.loads(profile.read_text()).get("claims") or [] if profile.exists() else []
    for role, form, jws, _ in message.statements():
        if form != "jws-compact" or jws is None:
            out.append([role, "not-covered", None])
        elif role == "representation":
            out.append([role, checker.check_representation(jws, keys, message, now)[0], None])
        elif role == "credential":
            out.append([role, *checker.check_claim(jws, keys, rules, claims, now)])
    return out


def main():
    options = argparse.ArgumentParser()
    options.add_argument("--shapes", action="store_true", help="also run the SHACL shapes (slower)")
    options.add_argument("--json", help="write every row here")
    options = options.parse_args()
    paths = [p for p in sorted(TRACES.glob("*.json")) if p.name != "index.json"]
    with Pool() as pool:
        rows = [row for part in pool.imap(replay, [(p, options.shapes) for p in paths]) for row in part]
    if options.json:
        with open(options.json, "w") as file:
            json.dump(rows, file, indent=1)
    integrity, authority = collections.Counter(), collections.Counter()
    signed, fitness = collections.Counter(), collections.Counter()
    for row in rows:
        engine = row["engine"]
        integrity[row["integrity"], (engine.get("integrity") or ["no verdict"])[0]] += 1
        for role, reason, fit in row.get("statements", []):
            if role == "credential" and reason != "not-covered":
                signed["signature refused" if reason in ("bad-signature", "unknown-key", "issuer-differs") else "signature verified"] += 1
        mine = {s[1] for s in row.get("statements", []) if s[0] == "representation"}
        if len(mine) == 1 and engine.get("authority"):
            authority[mine.pop(), engine["authority"][0]] += 1
        mine = [s[2] for s in row.get("statements", []) if s[0] == "credential"]
        if mine and all(mine) and engine.get("fitness"):
            fitness[" ".join(sorted(set(mine))), " ".join(sorted(set(engine["fitness"])))] += 1
    print(f"{len(paths)} runs, {len(rows)} received messages")
    for title, table in (("Integrity", integrity), ("Representation", authority), ("Fitness", fitness)):
        print(f"\n{title} (this checker, reference engine)")
        for (a, b), n in table.most_common():
            print(f"{n:6} {'  ' if a == b else '≠ '}{a}, {b}")
    print("\nSource statements", dict(signed))


if __name__ == "__main__":
    main()
