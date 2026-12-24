# AUTHORED-BY Claude Opus 5.6
"""What a receiver holds before a run: names, pinned keys and source rules, read from a scenario file.

The scenario's keys are public test keys: Ed25519, with the SHA-256 of a public label as the seed.
The label scheme is the one input taken from the reference implementation
(`packages/agent-reference/src/reference/keys.ts` and the three labels its driver uses).
"""

import copy
import hashlib
import json
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from checker import thumbprint

PACKAGE = Path(__file__).resolve().parents[2] / "packages/agent-reference"


def public_key(label):
    seed = hashlib.sha256(f"agent-reference test key: {label}".encode()).digest()
    return Ed25519PrivateKey.from_private_bytes(seed).public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)


def load(name, configuration):
    """`name` is `<scenario>` or `<scenario>--<branch>`."""
    base, _, branch = name.partition("--")
    scenario = copy.deepcopy(json.loads((PACKAGE / "scenarios" / f"{base}.json").read_text()))
    changes = []
    def listed(value):
        return [{"id": k, "change": v} for k, v in value.items()] if isinstance(value, dict) else list(value or [])

    branches = listed(scenario.get("branches"))
    for c in scenario.get("configurations") or []:
        if c.get("id") == configuration:
            changes.append(c.get("world") or {})
            branches += listed((c.get("world") or {}).get("branches"))
    changes += [b.get("change") or {} for b in branches if b.get("id") == branch]
    for change in changes:
        before = scenario.get("trust") or {}
        for key in ("parties", "trust", "script", "mandates"):
            value = change.get(key)
            if value is None:
                continue
            if isinstance(value, list):
                scenario[key] = value
            elif key == "parties":  # a patch by party id, which can also add parties
                known = {p["id"] for p in scenario[key]}
                scenario[key] = [{**p, **value.get(p["id"], {})} for p in scenario[key]]
                scenario[key] += [{"id": i, **p} for i, p in value.items() if i not in known]
            elif key == "trust":
                scenario[key] = {**(scenario.get(key) or {}), **value}
                if "sources" in value:
                    scenario[key]["sources"] = _sources(before.get("sources") or {}, value["sources"])
            elif isinstance(scenario.get(key), dict):
                scenario[key] = {**scenario[key], **value}
        scenario["identityNames"] = change.get("identityNames") or scenario.get("identityNames") or {}
    return scenario


def _sources(old, changes):
    """Source rules by agent. A change is a new list, or a patch by rule id."""
    out = dict(old)
    for agent, rules in changes.items():
        if isinstance(rules, dict):
            by_id = {r["id"]: r for r in out.get(agent) or []}
            for i, patch in rules.items():
                by_id[i] = {"id": i, **by_id.get(i, {}), **patch}
            rules = list(by_id.values())
        out[agent] = rules
    return out


class World:
    def __init__(self, scenario):
        self.scenario = scenario
        self.parties = {p["id"]: p for p in scenario["parties"]}
        self.by_trace_id = {p.get("traceId", p["id"]): p for p in scenario["parties"]}
        self.trust = scenario.get("trust") or {}
        self.names = scenario.get("identityNames") or {}

    def name(self, identifier):
        """A configuration can give a party another form of name, such as a DID."""
        return self.names.get(identifier, identifier)

    def identity(self, party_id):
        party = self.parties.get(party_id) or {}
        return self.name(party.get("identity"))

    def agent_keys(self, me):
        """Pinned message keys: a pair the scenario introduces, or a one-way pin."""
        known = {me}
        for a, b in self.trust.get("introductions") or []:
            if me in (a, b):
                known |= {a, b}
        known |= {b for a, b in self.trust.get("pins") or [] if a == me}
        return {k: v for p in known if p in self.parties for k, v in self._actor(p).items()}

    def all_agent_keys(self):
        return {k: v for p in self.parties for k, v in self._actor(p).items()}

    def _actor(self, party_id):
        raw = public_key(f"engine/{party_id}/actor")
        return {thumbprint(raw): {"raw": raw, "party": party_id, "actor": self.actor(party_id)}}

    def actor(self, party_id):
        party = self.parties[party_id]
        return self.name(party.get("actor") or party.get("identity"))

    def principal_keys(self):
        """Keys that sign statements and mandates, bound to the party that holds them."""
        out = {}
        for party_id, party in self.parties.items():
            holder = self.identity(party["actsFor"]) if party.get("actsFor") else self.identity(party_id)
            for role in ("owner", "issuer"):
                raw = public_key(f"engine/{party_id}/{role}")
                out[thumbprint(raw)] = {"raw": raw, "party": party_id, "identity": holder, "role": role}
        return out
