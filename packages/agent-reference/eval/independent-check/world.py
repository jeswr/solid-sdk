# AUTHORED-BY Claude Opus 5.6
"""What a receiver holds before a run: names, pinned keys, accepted configurations and source rules.

All of it is read from a scenario file, except the way the public test keys are derived: Ed25519, with
the SHA-256 of a public label as the seed. That label scheme is the one input taken from the source of
the reference implementation (`packages/agent-reference/src/reference/keys.ts` and the three labels its
driver uses).

No document describes how a scenario's configurations and branches change it. The reading here is an
inference from the files: see `patch` and `load`.
"""

import copy
import hashlib
import json
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from checker import BASELINE, CONFIG, ENTRY_EMAIL, PUBLIC_READ, thumbprint

PACKAGE = Path(__file__).resolve().parents[2]
HEADER = {"baseline": BASELINE, "public-read": PUBLIC_READ, "entry-email": ENTRY_EMAIL}


def private_key(label):
    return Ed25519PrivateKey.from_private_bytes(hashlib.sha256(f"agent-reference test key: {label}".encode()).digest())


def public_key(label):
    return private_key(label).public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


def patch(old, change):
    """A list or a plain value replaces. An object changes member by member, and a list of objects by their `id` (or `kind`)."""
    if not isinstance(change, dict):
        return copy.deepcopy(change)
    if isinstance(old, list):
        name = "kind" if old and "kind" in old[0] else "id"
        members = {member[name]: member for member in old}
        for key, value in change.items():
            members[key] = patch({name: key, **members.get(key, {})}, value)
        return list(members.values())
    old = old if isinstance(old, dict) else {}
    return {**old, **{key: patch(old.get(key), value) for key, value in change.items()}}


def _listed(value):
    return [{"id": k, **v} for k, v in value.items()] if isinstance(value, dict) else list(value or [])


def _items(parties):
    return [(p["id"], p) for p in parties] if isinstance(parties, list) else list((parties or {}).items())


def load(name, configuration="baseline"):
    """The scenario `<scenario>` or `<scenario>--<branch>` as it stands under a configuration."""
    base, _, branch = name.partition("--")
    scenario = json.loads((PACKAGE / "scenarios" / f"{base}.json").read_text())
    path = PACKAGE / "profiles" / f"{scenario['profile']}.json"
    claims = json.loads(path.read_text()).get("claims") or []
    by_id = {c["id"]: c for c in scenario.get("configurations") or []}
    branches, changes = _listed(scenario.get("branches")), [{"profileChange": scenario.get("profileChange")}]

    def apply(identifier, open_=()):
        """`requires` and `extends` each name a configuration this one builds on, so it is applied first."""
        if identifier in open_:
            raise ValueError(f"{base}: configurations that build on each other: {open_}")
        c = by_id[identifier]
        for below in (c.get("requires"), c.get("extends")):
            if below:
                apply(below, (*open_, identifier))
        world = c.get("world") or {}
        changes.append({**world, "profileChange": c.get("profileChange")})
        branches.extend(_listed(world.get("branches")))

    if configuration in by_id:
        apply(configuration)
    if branch:
        found = [b for b in branches if b["id"] == branch]
        if not found:
            raise KeyError(f"{base} has no branch {branch} under {configuration}")
        changes.append({"profileChange": found[-1].get("profileChange"), **(found[-1].get("change") or {})})
    own_lists = {p["id"] for p in scenario["parties"] if "configurations" in p}
    for change in changes:
        own_lists -= {k for k, p in _items(change.get("parties")) if isinstance(p, dict) and "configurations" in p}
        for key in ("parties", "trust", "identityNames"):
            if change.get(key) is not None:
                scenario[key] = patch(scenario.get(key), change[key])
        if (change.get("profileChange") or {}).get("claims") is not None:
            claims = patch(claims, change["profileChange"]["claims"])
    # What a scenario lists for all its runs does not name the configuration of this one.
    for party in scenario["parties"]:
        if party["id"] in own_lists and configuration not in party["configurations"]:
            party["configurations"] = [configuration, *party["configurations"]]
    scenario["claims"] = claims
    return scenario


class World:
    def __init__(self, scenario):
        self.scenario = scenario
        self.parties = {p["id"]: p for p in scenario["parties"]}
        self.by_trace_id = {p.get("traceId", p["id"]): p for p in scenario["parties"]}
        self.trust = scenario.get("trust") or {}
        self.names = scenario.get("identityNames") or {}
        self.claims = scenario["claims"]

    def name(self, identifier):
        """A configuration can give a party another form of name, such as a DID."""
        return self.names.get(identifier, identifier)

    def identity(self, party_id):
        """The name of the party itself or, for an agent, of the party it acts for."""
        party = self.parties[party_id]
        return self.name(self.parties[party["actsFor"]]["identity"] if party.get("actsFor") else party["identity"])

    def agent_keys(self, me):
        """Pinned message keys: a pair the scenario introduces, or a one-way pin."""
        known = {me}
        for a, b in self.trust.get("introductions") or []:
            if me in (a, b):
                known |= {a, b}
        known |= {b for a, b in self.trust.get("pins") or [] if a == me}
        return {k: v for p in known if p in self.parties for k, v in self._key(p, "actor").items()}

    def _key(self, party_id, role):
        raw = public_key(f"engine/{party_id}/{role}")
        kid = thumbprint(raw)
        return {kid: {"kid": kid, "raw": raw, "actor": self.actor(party_id), "identity": self.identity(party_id)}}

    def actor(self, party_id):
        party = self.parties[party_id]
        return self.name(party.get("actor") or party.get("identity"))

    def principal_keys(self):
        """Keys that sign statements and mandates, bound to the party that holds them."""
        return {k: v for p in self.parties for role in ("owner", "issuer") for k, v in self._key(p, role).items()}

    def accepts(self, party_id, configuration, authenticity):
        """The configurations an agent accepts: the list its party entry gives or, without one, the run's own and
        the baseline (BL-2). A run names its own configuration `<id>/0.1` in the header.

        That an agent accepts the configuration of the run it is in, unless that run's own changes list
        others, is this program's assumption. Without it nearly every such message would be refused."""
        listed = self.parties[party_id].get("configurations") or [configuration, "baseline"]
        under = "data-integrity" if authenticity == "data-integrity" else "jws"
        return {HEADER.get(c, f"{CONFIG}{c}/0.1"): under if c == configuration else "jws" for c in listed}

    def source_trust(self, party_id, profile):
        """The receiver's arguments of `checker.source`, or None for a trust framework this program does not cover.

        The scenario has one root. Every agent is taken to accept it, and to ask each register it delegates to.
        """
        if profile not in ("register-chain", "pinned-list"):
            return None
        registers = (self.trust.get("root") or {}).get("delegates") or []
        entries = [[{**e, "party": self.name(e["party"])} for e in r["entries"]] for r in registers]
        return {
            "rules": [{**r, "source": self.name(r["source"]),
                       "subjects": r["subjects"] if r["subjects"] == "any" else [self.name(s) for s in r["subjects"]]}
                      for r in (self.trust.get("sources") or {}).get(party_id) or []],
            "blocked": {self.name(e["party"]) for e in (self.trust.get("ownLists") or {}).get(party_id) or [] if e.get("block")},
            "registers": entries if profile == "register-chain" else [],
        }
