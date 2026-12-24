# AUTHORED-BY Claude Opus 5.6
"""Replays every message received in the recorded runs and compares two sets of verdicts.

One set is this checker's. The other is what the reference implementation's inbound gate wrote in the
trace. Only this file reads recorded verdicts, and only after the checker has given its own.

Usage: python3 compare.py [--no-shapes] [--infer-accepts] [--json rows.json]
"""

import argparse
import collections
import hashlib
import json
import re
from datetime import datetime, timezone
from functools import partial
from multiprocessing import Pool

import checker
import world
from causes import CLASSES, cause

TRACES = world.PACKAGE / "traces"
START = datetime(2026, 11, 13, 9, tzinfo=timezone.utc)  # the scenarios' fixed clock
CHECKS = {"integrity": "integrity", "source": "source", "representation": "authority", "fitness": "fitness"}
CODES = {
    "integrity": {"malformed", "bounds-exceeded", "unsigned-not-allowed", "unknown-key", "bad-signature", "configuration-mismatch",
                  "sender-key-mismatch", "wrong-audience", "expired", "not-yet-valid", "lifetime-too-long", "replay-conflict",
                  "unsupported-configuration", "disallowed-header"},
    "source": {"source-unknown", "source-not-authoritative", "status-withdrawn", "unknown-key", "bad-signature", "evidence-invalid"},
    "representation": {"representation-invalid", "representation-expired", "representation-out-of-scope"},
    "fitness": {"stale-data", "method-not-accepted", "no-time"},
}


def reference_reasons(events, index):
    """The reasons the reference recorded for the message at `index`, by check."""
    found = collections.defaultdict(list)
    for event in events[index + 1:]:
        if event["agent"] != events[index]["agent"]:
            continue
        if event["kind"] == "message-in" or event["part"] in ("outbound-gate", "core"):
            break
        if event["kind"] == "check" and event["part"] == "inbound-gate":
            found[event["check"]].append(event["reason"])
    return dict(found)


_VARIES = re.compile(
    r"\d{4}-\d\d-\d\d(T[\d:.]+Z?)?"  # times
    r"|sha-?256[:-][\w+/=-]+|[0-9a-f]{32,}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"  # digests, UUIDs
    r"|urn:awp:(n|engine|representation)[:-][^\s\"]*")  # generated names, which hold digests, times or the run's name


def content(text, configuration=False):
    """What a message says without its ids, times, digests and signatures, and optionally its configuration's name."""

    def strip(value):
        if isinstance(value, dict):
            return {k: strip(v) for k, v in value.items()
                    if k not in ("proof", "jws", "proofValue", "conversation", "byteLength")
                    and not (configuration and k == "configuration")}
        if isinstance(value, list):  # the order of `@included` follows the generated names
            return sorted((strip(v) for v in value), key=lambda v: json.dumps(v, sort_keys=True))
        return _VARIES.sub("<>", value) if isinstance(value, str) else value

    try:
        document = json.loads(text)
    except ValueError:
        return text
    return json.dumps(strip(document), sort_keys=True)


def short(text):
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def replay(path, shapes=True, infer=False):
    trace = json.loads(path.read_text())
    configuration, layers = trace["configuration"]["id"], trace["configuration"]["layers"]
    known = world.World(world.load(trace["scenario"]["id"], configuration))
    events, receivers, rows, now = trace["events"], {}, [], START
    used = collections.defaultdict(dict)
    if infer:  # circular: it reads what the reference let the receiver send
        for event in events:
            if event["kind"] == "message-out" and event["packet"]["jsonld"].startswith("{"):
                sent = json.loads(event["packet"]["jsonld"])
                used[event["agent"]][sent.get("configuration")] = (
                    "data-integrity" if (sent.get("proof") or {}).get("type") == "DataIntegrityProof" else "jws")
    for index, event in enumerate(events):
        if event["kind"] == "message-out" and event["packet"]["jsonld"].startswith("{"):
            now = max(now, checker.when(json.loads(event["packet"]["jsonld"])["createdAt"]))
        if event["kind"] != "message-in":
            continue
        text = event["packet"]["jsonld"]
        row = {"trace": path.stem, "scenario": trace["scenario"]["id"], "configuration": configuration,
               "seq": event["seq"], "agent": event["agent"], "bytes": short(text), "content": short(content(text)),
               "content_any_configuration": short(content(text, True))}
        proof = (json.loads(text) if text.startswith("{") else {}).get("proof") or {}
        row["proof"], row["detached"] = proof.get("type"), ".." in (proof.get("jws") or "")
        rows.append(row)
        party = known.by_trace_id.get(event["agent"])
        if party is None:
            row["integrity"], row["detail"] = "receiver-not-described", ""
        else:
            me = party["id"]
            if me not in receivers:
                accepts = {**used[event["agent"]], **known.accepts(me, configuration, layers["authenticity"])}
                receivers[me] = checker.Receiver(known.actor(me), known.identity(me), known.agent_keys(me), accepts,
                                                 shape_check=shapes)
            receiver = receivers[me]
            verdict, reason, detail, _ = receiver.integrity(text, now)
            row["integrity"], row["detail"] = reason or verdict, detail
            message = receiver.message
            if verdict == "pass":
                try:
                    created = checker.when(str(message.created))
                    row["clock_is_its_own"] = created == now
                    row["statements"] = statements(message, known, me, layers, now)
                except checker.Refused as refusal:
                    row["integrity"], row["detail"] = refusal.reason, refusal.detail
        row["reference"] = reference_reasons(events, index)
    return rows


def statements(message, known, me, layers, now):
    """[role, bytes, signature or representation reason, source, fitness, detail] for each evidence item."""
    keys, out = known.principal_keys(), []
    trust = known.source_trust(me, layers["trust"])
    claims = known.claims if layers["reliance"] == "precedence-rules" else None
    for item in message.evidence():
        name = short(item.jws or "")
        if item.format != "jws-compact" or item.jws is None:
            out.append([item.role, name, "not-covered", None, None, item.format])
        elif item.role == "representation" and layers["authority"] == "mandate-signed":
            reason, detail = checker.check_representation(item, keys, message, now)
            out.append([item.role, name, reason, None, None, detail])
        elif item.role == "credential":
            out.append([item.role, name, *checker.check_claim(item, keys, trust, claims, now), ""])
        else:
            out.append([item.role, name, "not-covered", None, None, item.format])
    return out


def pairs(row):
    """What each program said about one message, by check, where both said something this program covers.

    A set of reasons is compared, since neither the traces nor the specifications say which statement a
    reason is about. Yields (check, mine, theirs) or (check, None, why it is not compared).
    """
    reference = row["reference"]
    yield "integrity", row["integrity"], " ".join(sorted(set(reference.get("integrity") or ["no verdict"])))
    for check in ("source", "representation", "fitness"):
        role = "representation" if check == "representation" else "credential"
        items = [s for s in row.get("statements", []) if s[0] == role]
        if not items:
            continue
        theirs = reference.get(CHECKS[check])
        if not theirs:
            yield check, None, "the reference recorded no reason"
            continue
        if check == "representation":
            mine = {s[2] for s in items}
        else:
            mine = {(s[3] if check == "source" else s[4]) if s[2] == "verified" else s[2]
                    # fitness is judged only for a statement whose signature verifies
                    for s in items if check == "source" or s[2] in ("verified", "not-covered")}
        if "not-covered" in mine or not mine:
            yield check, None, "a statement in a form, or a run under a profile, that this program does not cover"
            continue
        yield check, " ".join(sorted(mine)), " ".join(sorted(set(theirs)))


ORDER = ("integrity", "source", "representation", "fitness")
FINE = {"intact", "source-accepted", "authority-valid", "fit-for-use", "unsigned-public-request", "retry", "no verdict",
        "established-earlier", "no-action", "no-claims", "no-principal"}


# The reasons that this program gives only after the signature of a signed message has verified.
AFTER_SIGNATURE = {"intact", "retry", "sender-key-mismatch", "unsupported-configuration", "wrong-audience", "expired", "not-yet-valid",
                   "replay-conflict"}
FORGED = ("unknown-key", "bad-signature", "evidence-invalid", "representation-invalid")


def agree(mine, theirs):
    return mine == theirs or (mine, theirs) == ("retry", "no verdict")


def refused(reasons):
    """True if any of the reasons for one message is not one that lets it pass."""
    return bool(set(reasons.split()) - FINE) and reasons not in FINE


def percent(part, whole):
    return f"{part} of {whole} ({100 * part / whole:.1f}%)" if whole else "none compared"


def report(rows):
    tables, skipped = {c: collections.Counter() for c in ORDER}, {c: collections.Counter() for c in ORDER}
    causes = collections.Counter()
    for row in rows:
        for check, mine, theirs in pairs(row):
            if mine is None:
                skipped[check][theirs] += 1
                continue
            tables[check][mine, theirs] += 1
            if not agree(mine, theirs):
                causes[(check, *cause(check, mine, theirs, row))] += 1

    passed = [r for r in rows if r.get("statements") is not None]
    print("INPUT")
    print(f"{len({r['trace'] for r in rows})} runs with a received message, {len(rows)} received messages")
    print(f"{len({r['bytes'] for r in rows})} distinct by their bytes")
    print(f"{len({r['content'] for r in rows})} distinct once ids, times, digests and signatures are removed")
    print(f"{len({r['content_any_configuration'] for r in rows})} distinct once the name of the configuration is removed too")
    signed = [r for r in rows if r["proof"]]
    sound = [r for r in signed if r["integrity"] in AFTER_SIGNATURE]
    print(f"{len({r['bytes'] for r in signed})} distinct signed messages; the signature verified on {len({r['bytes'] for r in sound})} of them")
    kinds = collections.Counter(f"{r['proof']}{' without its payload' if r['detached'] else ''}" for r in sound)
    print(f"signatures that verified, with copies: {len(sound)}:", ", ".join(f"{n} {kind}" for kind, n in sorted(kinds.items())))
    for role, wanted in (("representation", "signed statements of representation"), ("credential", "signed claims")):
        found = [s[1] for r in passed for s in r["statements"] if s[0] == role and s[2] not in ("not-covered", *FORGED)]
        print(f"{wanted} that verified: {len(found)}, {len(set(found))} distinct")
    print(f"clock: for {sum(r['clock_is_its_own'] for r in passed)} of {len(passed)} messages that passed, the time used is the "
          "message's own createdAt, so its time window could not fail")

    print("\nAGREEMENT (the same reason, by check)")
    for check in ORDER:
        table = tables[check]
        same = sum(n for (a, b), n in table.items() if agree(a, b))
        print(f"  {check}: {percent(same, sum(table.values()))}")
        for why, n in skipped[check].most_common():
            print(f"      {n} not compared: {why}")

    print("\nREFUSALS ALONE (messages for which the reference recorded a reason that does not let it pass)")
    for check in ORDER:
        table = {k: n for k, n in tables[check].items() if refused(k[1])}
        total = sum(table.values())
        exact = sum(n for (a, b), n in table.items() if a == b)
        both = sum(n for (a, _), n in table.items() if refused(a))
        print(f"  {check}: same reason {percent(exact, total)}; refused for any reason {both}; admitted {total - both}")
        over = sum(n for (a, b), n in tables[check].items() if refused(a) and not refused(b))
        recorded = sum(refused(" ".join(sorted(set(r["reference"].get(CHECKS[check]) or ["no verdict"])))) for r in rows)
        print(f"      refused by this program alone: {over}; refused by the reference and not compared: {recorded - total}")

    print("\nA PROGRAM THAT ADMITS EVERYTHING would score")
    for check, answer in zip(ORDER, ("intact", "source-accepted", "authority-valid", "fit-for-use"), strict=True):
        table = tables[check]
        print(f"  {check}: {percent(sum(n for (_, b), n in table.items() if b == answer), sum(table.values()))}")

    print("\nNEVER GIVEN: reasons this program can give that no recorded message led to")
    for check, codes in CODES.items():
        role = "representation" if check == "representation" else "credential"
        given = {r["integrity"] for r in rows} if check == "integrity" else {
            code for r in rows for s in r.get("statements", []) if s[0] == role for code in s[2:5] if code}
        print(f"  {check}: {', '.join(sorted(codes - given)) or 'none'}")

    print("\nCAUSES OF THE DISAGREEMENTS")
    for check in ORDER:
        for group in (*CLASSES, "unexplained"):
            found = [(why, n) for (c, g, why), n in causes.most_common() if (c, g) == (check, group)]
            if found or group == "reference error":
                print(f"  {check}, {group}: {sum(n for _, n in found)}")
            for why, n in found:
                print(f"      {n:4} {why}")

    for check in ORDER:
        print(f"\nTABLE {check} (this program | the reference)")
        for (a, b), n in sorted(tables[check].items(), key=lambda item: (-item[1], item[0])):
            print(f"{n:6} {' ' if agree(a, b) else '*'} {a} | {b}")
    print("\nfaults in this program turned into a refusal:", sum("unexpected" in json.dumps(r) for r in rows))


def main():
    options = argparse.ArgumentParser()
    options.add_argument("--no-shapes", action="store_true", help="skip the SHACL shapes (faster)")
    options.add_argument("--infer-accepts", action="store_true",
                         help="also accept each configuration a receiver is seen to use (circular)")
    options.add_argument("--json", help="write every row here")
    options = options.parse_args()
    paths = [p for p in sorted(TRACES.glob("*.json")) if p.name != "index.json"]
    with Pool() as pool:
        rows = [r for part in pool.imap(partial(replay, shapes=not options.no_shapes, infer=options.infer_accepts), paths)
                for r in part]
    if options.json:
        with open(options.json, "w") as file:
            json.dump(rows, file, indent=1)
    print(f"{len(paths)} recorded runs; shapes {'off' if options.no_shapes else 'on'}; "
          f"accepted configurations {'inferred from what was sent' if options.infer_accepts else 'from the scenario files'}\n")
    report(rows)


if __name__ == "__main__":
    main()
