# AUTHORED-BY Claude Opus 5.6
"""Every refusal this program can give, on messages altered and signed again. Run: python3 -m unittest

Most cases are the attacks of the review of 24 December 2026. They sign with the public test keys, so
a refusal shows the check named and not only a broken signature. `mutate.py` removes each check in
turn and reports whether a test here fails.
"""

import base64
import copy
import hashlib
import json
import unittest
from datetime import datetime, timedelta, timezone

from pyld import jsonld

import checker
import compare
import reader
import world
from checker import BASELINE, CONFIG, ENTRY_EMAIL, PUBLIC_READ
from jcs import canonical_bytes

NOW = datetime(2026, 11, 13, 9, tzinfo=timezone.utc)
SAM = "engine/sam-agent/actor"
AWP = "https://w3id.org/jeswr/awp#"
KNOWN = world.World(world.load("mortgage-main"))
KEYS = KNOWN.principal_keys()


def u64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def jws(payload, label, header=None, detached=False):
    head = {"alg": "EdDSA", "kid": checker.thumbprint(world.public_key(label)), "typ": "awp-jsonld+jws"}
    head = u64(json.dumps({**head, **header} if isinstance(header, dict) else header or head).encode())
    signature = u64(world.private_key(label).sign(f"{head}.{u64(payload)}".encode()))
    return f"{head}.{'' if detached else u64(payload)}.{signature}"


def seal(document, label=SAM, header=None, detached=False):
    unsigned = {k: v for k, v in document.items() if k != "proof"}
    return {**unsigned, "proof": {"type": "JwsProof", "jws": jws(canonical_bytes(unsigned), label, header, detached)}}


def base58(data):
    alphabet, number, out = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz", int.from_bytes(data, "big"), ""
    while number:
        number, rest = divmod(number, 58)
        out = alphabet[rest] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def prove(document, label=SAM, **options):
    """A Data Integrity proof made with PyLD alone, not with the code under test."""
    unsigned = {k: v for k, v in document.items() if k != "proof"}
    options = {"type": "DataIntegrityProof", "cryptosuite": "eddsa-rdfc-2022", "proofPurpose": "assertionMethod",
               "created": "2026-11-13T09:00:00Z",
               "verificationMethod": checker.KEY_NAME + checker.thumbprint(world.public_key(label)), **options}
    form = {"algorithm": "URDNA2015", "format": "application/n-quads"}
    graphs = [jsonld.normalize(g, form).encode() for g in ({**options, "@context": document["@context"]}, unsigned)]
    signature = world.private_key(label).sign(b"".join(hashlib.sha256(g).digest() for g in graphs))
    return {**unsigned, "proof": {**options, "proofValue": "z" + base58(signature)}}


def recorded(kind, trace="mortgage-main--baseline", agent="lender"):
    events = json.loads((world.PACKAGE / f"traces/{trace}.json").read_text())["events"]
    for event in events:
        if event["kind"] == "message-in" and event["agent"] == agent:
            document = json.loads(event["packet"]["jsonld"])
            if document["kind"] == kind:
                return document
    raise AssertionError(kind)


def node(document, identifier):
    return next(n for n in document["@included"] if n.get("id") == identifier)


def receiver(actor=None, keys=None, accepts=None, party=None, **options):
    return checker.Receiver(actor or KNOWN.actor("north-agent"), party or KNOWN.identity("north-agent"),
                            KNOWN.agent_keys("north-agent") if keys is None else keys, accepts or {BASELINE: "jws"}, **options)


PROPOSE, DESCRIBE = recorded("propose"), recorded("describe")


class Case(unittest.TestCase):
    def check(self, document, expected, now=NOW, by=None, detail=None):
        text = document if isinstance(document, (str, bytes)) else json.dumps(document)
        result = (by or receiver()).integrity(text, now)
        self.assertEqual(result[1] if result[0] == "fail" else result[0], expected, result)
        self.assertNotIn("unexpected", result[2])
        if detail:
            self.assertIn(detail, result[2])

    def altered(self, change, expected, **options):
        document = copy.deepcopy(PROPOSE)
        self.check(seal(change(document) or document), expected, **options)


class Integrity(Case):
    def test_recorded_and_resealed_messages_pass(self):
        self.check(PROPOSE, "pass")
        self.check(seal(PROPOSE), "pass")
        self.check(seal(PROPOSE, detached=True), "pass")
        by = receiver()
        self.check(PROPOSE, "pass", by=by)
        self.check({**PROPOSE, "id": PROPOSE["id"] + "x"}, "bad-signature", by=by)
        self.assertIsNone(by.message)

    def test_a_change_breaks_the_signature(self):
        for name in ("id", "conversation", "createdAt", "expiresAt"):
            with self.subTest(name):
                self.check({**PROPOSE, name: PROPOSE[name] + "x"}, "bad-signature")
        self.check({**PROPOSE, "kind": "describe"}, "bad-signature")
        other = {**seal({**PROPOSE, "id": PROPOSE["id"] + "x"}), "id": PROPOSE["id"]}
        self.check(other, "bad-signature")  # a sound signature over another document

    def test_the_key(self):
        self.check(PROPOSE, "unknown-key", by=receiver(keys={}))
        self.check(seal(PROPOSE, label="engine/harbour-agent/actor"), "unknown-key")
        self.check(seal(PROPOSE, label="engine/valuer-agent/actor"), "sender-key-mismatch",
                   by=receiver(keys=KNOWN.agent_keys("sam-agent")))

    def test_the_header(self):
        for name in ("jwk", "jku", "x5u", "x5c", "x5t", "x5t#S256", "crit"):
            with self.subTest(name):
                self.check(seal(PROPOSE, header={name: "x"}), "disallowed-header")
        self.check(seal(PROPOSE, header={"alg": "none"}), "configuration-mismatch")
        self.check(seal(PROPOSE, header={"kid": [1]}), "unknown-key")
        self.check(seal(PROPOSE, header=[1]), "malformed")

    def test_the_audience(self):
        self.check(PROPOSE, "wrong-audience", by=receiver(actor="https://other.example/#agent"))
        self.check(PROPOSE, "wrong-audience", by=receiver(party="https://other.example/#org"))
        self.altered(lambda d: node(d, d["to"]["id"]).update(actor="https://other.example/#agent"), "wrong-audience")
        self.altered(lambda d: node(d, d["to"]["id"]).update(party="https://other.example/#org"), "wrong-audience")

    def test_no_audience(self):
        without = receiver(shape_check=False)
        self.altered(lambda d: d.pop("to") and None, "malformed", by=without, detail="no intended recipient")

        def to_no_agent(d):
            node(d, d["to"]["id"]).pop("actor")
        self.altered(to_no_agent, "wrong-audience", by=without)
        self.altered(to_no_agent, "malformed", detail="Conform")  # awp:AudienceRefShape, a nested part

    def test_two_values_where_one_is_allowed(self):
        for name, value in (("actor", "https://other.example/#agent"), ("party", "https://other.example/#org")):
            def add(d, name=name, value=value):
                d["@included"].append({**node(d, d["to"]["id"]), name: value})
            for first in (False, True):
                with self.subTest(name, first=first):
                    def change(d):
                        add(d)
                        if first:
                            d["@included"].insert(0, d["@included"].pop())
                    self.altered(change, "malformed", by=receiver(shape_check=False), detail="more than one")

    def test_the_time_window(self):
        self.check(PROPOSE, "expired", now=NOW + timedelta(days=9))
        self.check(PROPOSE, "not-yet-valid", now=NOW - timedelta(days=9))
        self.check(PROPOSE, "lifetime-too-long", by=receiver(max_lifetime=timedelta(minutes=5)))
        for value in ("2026-11-13T15:00:00", "not a date", "2026-13-13T15:00:00Z", "2026-11-13", "0001-01-01T00:00:00+23:00"):
            for name in ("createdAt", "expiresAt"):
                with self.subTest(name, value=value):
                    self.check(seal({**PROPOSE, name: value}), "malformed", by=receiver(shape_check=False))

    def test_the_configuration(self):
        for name in (PUBLIC_READ, "https://evil.example/public-readonly", CONFIG + "signed-ed25519/0.10", ENTRY_EMAIL):
            with self.subTest(name):
                self.check(seal({**PROPOSE, "configuration": name}), "unsupported-configuration")
        self.check(PROPOSE, "configuration-mismatch", by=receiver(accepts={BASELINE: "data-integrity"}))
        # A signed message relabeled as public does not escape the proof its receiver asks for.
        self.check(seal({**PROPOSE, "configuration": PUBLIC_READ}), "configuration-mismatch",
                   by=receiver(accepts={PUBLIC_READ: "data-integrity"}))

    def test_a_step_down_within_a_conversation(self):
        by = receiver(accepts={BASELINE: "jws", ENTRY_EMAIL: "jws"})
        self.check(PROPOSE, "pass", by=by)
        weaker = {**PROPOSE, "id": PROPOSE["id"] + "x", "configuration": ENTRY_EMAIL}
        self.check(seal(weaker), "unsupported-configuration", by=by, detail="weaker")
        self.check(seal({**weaker, "conversation": "urn:awp:another"}), "pass", by=by)
        self.check(seal(weaker), "pass", by=receiver(accepts={BASELINE: "jws", ENTRY_EMAIL: "jws"}))

    def test_a_retry_and_a_reused_identifier(self):
        by = receiver()
        self.check(PROPOSE, "pass", by=by)
        self.check(PROPOSE, "retry", by=by)
        self.check(seal({**PROPOSE, "expiresAt": "2026-11-13T14:00:00.000Z"}), "replay-conflict", by=by)

    def test_missing_header_fields(self):
        for name in ("createdAt", "expiresAt", "id", "kind", "configuration", "@context"):
            for shapes in (True, False):
                with self.subTest(name, shapes=shapes):
                    self.altered(lambda d: d.pop(name) and None, "malformed", by=receiver(shape_check=shapes))

    def test_the_kind_and_the_type_of_the_root(self):
        for change in ({"kind": "made-up"}, {"kind": "accept"}, {"type": ["Message", "Accept"]}, {"type": ["Propose"]}):
            with self.subTest(change):
                self.check(seal({**PROPOSE, **change}), "malformed")


class Public(Case):
    REQUEST = recorded("invoke", agent="index")

    def by(self, accepts=None):
        return receiver(KNOWN.actor("index-agent"), {}, accepts or {PUBLIC_READ: "jws"}, KNOWN.identity("index-agent"))

    def refused(self, change, expected="unsigned-not-allowed"):
        document = copy.deepcopy(self.REQUEST)
        change(document)
        self.check(document, expected, by=self.by())

    def test_a_public_request(self):
        self.assertEqual(self.by().integrity(json.dumps(self.REQUEST), NOW)[1], "unsigned-public-request")
        self.check(self.REQUEST, "unsupported-configuration", by=self.by({BASELINE: "jws"}))
        self.check({k: v for k, v in PROPOSE.items() if k != "proof"}, "unsigned-not-allowed")

    def test_only_the_published_name_is_public(self):
        for name in ("https://evil.example/not-public-readonly-at-all", PUBLIC_READ + "/x", BASELINE):
            with self.subTest(name):
                self.check({**self.REQUEST, "configuration": name}, "unsigned-not-allowed", by=self.by({name: "jws"}))

    def test_only_a_read_is_public(self):
        self.refused(lambda d: d.update(kind="propose", type=["Message", "Propose"]))

    def test_it_names_no_one(self):
        for name in ("actor", "operator", "onBehalfOf"):
            with self.subTest(name):
                self.refused(lambda d: node(d, d["from"]["id"]).update({name: "https://sam.example/#me"}))
        self.refused(lambda d: d["@included"].append({"id": "urn:x:1", "type": "ParticipantRef", "operator": "https://sam.example/#me"}))
        self.refused(lambda d: d["@included"].append({"id": "urn:x:1", "type": "VerifiableCredential"}))
        self.refused(lambda d: d["@included"].append({"id": "urn:x:1", "type": "EvidenceItem", "embeddedCredential": {"id": "urn:x:2"}}))
        self.refused(lambda d: d.update(evidence=[{"id": "urn:x:1", "type": "EvidenceItem"}]))
        self.refused(lambda d: next(n for n in d["@included"] if n["type"] == "RequestBasis").update(basisKind="represented"))

    def test_a_full_name_for_the_sender(self):
        self.refused(lambda d: d.update({AWP + "from": [{"@id": "urn:x:9"}]}), "malformed")


class DataIntegrity(Case):
    NAME = CONFIG + "authenticity-data-integrity/0.1"

    def proof(self, expected, now=NOW, label=SAM, **options):
        self.check(prove({**PROPOSE, "configuration": self.NAME}, label, **options), expected, now=now, by=self.receiver())

    def receiver(self):
        return receiver(accepts={self.NAME: "data-integrity"})

    def test_proofs_that_pass(self):
        self.check(recorded("propose", "mortgage-main--authenticity-data-integrity"), "pass", by=self.receiver())
        self.proof("pass")
        self.proof("pass", id="urn:x:proof", expires="2026-11-14T09:00:00Z")

    def test_a_jws_does_not_do(self):
        self.check(seal({**PROPOSE, "configuration": self.NAME}), "configuration-mismatch", by=self.receiver())

    def test_signed_options_that_are_refused(self):
        self.proof("configuration-mismatch", cryptosuite="ecdsa-rdfc-2019")
        self.proof("configuration-mismatch", type=["DataIntegrityProof", "CompactJwsProof"])
        self.proof("bad-signature", proofPurpose="authentication")
        self.proof("bad-signature", expires="2020-01-01T00:00:00Z")
        self.proof("unknown-key", label="engine/harbour-agent/actor")
        self.proof("unknown-key", verificationMethod="https://evil.example/doc#" + checker.thumbprint(world.public_key(SAM)))

    def test_a_proof_changed_after_signing(self):
        good = prove({**PROPOSE, "configuration": self.NAME})
        value = good["proof"]["proofValue"]
        for change, expected in (
            ({"id": "urn:evil:1"}, "bad-signature"), ({"created": "2026-11-13T09:00:01Z"}, "bad-signature"),
            ({"proofValue": "Q" + value[1:]}, "malformed"), ({"proofValue": "z0OIl"}, "malformed"),
            ({"proofValue": "z" + "2" * 200}, "malformed"), ({"proofValue": 3}, "malformed"),
            ({"proofValue": "z"}, "bad-signature"), ({"verificationMethod": ["urn:a"]}, "unknown-key"),
            ({"type": "AnotherProof"}, "malformed"),
        ):
            with self.subTest(change):
                self.check({**good, "proof": {**good["proof"], **change}}, expected, by=self.receiver())
        self.check({**good, "createdAt": "2026-11-13T08:59:00.000Z"}, "bad-signature", by=self.receiver())


class Malformed(Case):
    """Finding 7: a verdict, never an exception. `check` also fails on any that this program did not foresee."""

    def test_proofs(self):
        good = seal(PROPOSE)["proof"]["jws"]
        head, body, signature = good.split(".")
        for proof in ("x", 5, None, [], [{"type": "JwsProof", "jws": good}], {"type": "JwsProof"},
                      {"type": "JwsProof", "jws": 5}, {"type": "JwsProof", "jws": f"{head}.{body}"},
                      {"type": "JwsProof", "jws": f"{head}.{body}.!"}, {"type": "JwsProof", "jws": good + "="},
                      {"type": "JwsProof", "jws": f"{head}.{body}.{signature[:-4]}\n*{signature[-4:]}"},
                      {"type": "JwsProof", "jws": f"{u64(b'{')}.{body}.{signature}"}):
            with self.subTest(proof):
                self.check({**PROPOSE, "proof": proof}, "malformed")
        self.check({**PROPOSE, "proof": {"type": "JwsProof", "jws": f"{head}.{body}.{u64(b'short')}"}}, "bad-signature")
        self.check({**PROPOSE, "proofGraph": "urn:x:1"}, "malformed", detail="not one proof")

    def test_an_exception_becomes_a_refusal(self):
        by = receiver(accepts=5)  # a fault, not an input
        self.assertEqual(by.integrity(json.dumps(PROPOSE), NOW)[:2], ("fail", "malformed"))

    def test_text(self):
        good = json.dumps(seal(PROPOSE))[:-1]
        for text in ("", "[1]", "{", "null", '{"a": 1, "a": 2}', good + ',"round":NaN}', good + ',"round":1e400}',
                     good + ',"x":"\\ud800"}', good + ',"id":"urn:x:1"}', b"\xff{}"):
            with self.subTest(text[-20:]):
                self.check(text, "malformed")

    def test_limits(self):
        self.check('{"a":' * 101 + "1" + "}" * 101, "bounds-exceeded", detail="depth")
        self.check("[" * 100_000 + "]" * 100_000, "bounds-exceeded", detail="depth")
        self.check("[" + ",".join(["{}"] * 10_001) + "]", "bounds-exceeded", detail="nodes")
        self.check('"' + "x" * (4 * 1024 * 1024) + '"', "bounds-exceeded", detail="octets")
        self.altered(lambda d: d["@included"].extend({"type": "PropertyValue"} for _ in range(80)), "malformed",
                     by=receiver(shape_check=False), detail="too-many-blank-nodes")

    def test_a_graph_that_is_slow_to_canonicalize(self):
        ring = [{"id": f"_:n{i}", "type": "Policy", "target": [{"id": f"_:n{j}"} for j in range(12) if j != i]} for i in range(12)]
        with self.assertRaises(reader.Refused) as caught:
            reader.canonical_graph({"@context": "https://w3id.org/jeswr/awp/context/v1", "@graph": ring})
        self.assertEqual(caught.exception.reason, "bounds-exceeded")


class Reading(Case):
    def test_contexts(self):
        for context in ("https://evil.example/context", [{"to": AWP + "from"}], {"x": "urn:x"}, 5, None):
            with self.subTest(context):
                self.check(seal({**PROPOSE, "@context": context}), "malformed", detail="context-not-accepted")
        self.altered(lambda d: d.pop("@context") and None, "malformed", detail="context-not-accepted")
        self.altered(lambda d: d["@included"][0].update({"@context": {"actor": "urn:x"}}), "malformed", detail="context-not-accepted")
        with self.assertRaises(reader.Refused):
            reader._load("https://evil.example/context")

    def test_names_that_the_context_does_not_define(self):
        for change in ({"surprise": 1}, {AWP + "to": "x"}, {"awp:to": "x"}, {"@surprise": 1}, {"@default": "x"}, {"type": 5}, {"@included": "x"},
                       {"type": ["Message", "Propose", "NoSuch"]}, {"type": ["Message", "Propose", "urn:a b"]}):
            with self.subTest(change):
                self.check(seal({**PROPOSE, **change}), "malformed", detail="undefined-term")
        self.altered(lambda d: node(d, d["body"]["id"]).update(type="NoSuchBody"), "malformed", detail="undefined-term")
        self.altered(lambda d: d["@included"].append({"id": "relative", "type": "PropertyValue"}), "malformed", detail="undefined-term")

    def test_a_text_where_an_identifier_belongs(self):
        self.check(seal({**PROPOSE, "configuration": {"@value": BASELINE}}), "malformed", by=receiver(shape_check=False),
                   detail="not an identifier")

    def test_the_root(self):
        for roots in ([], [{"id": "urn:x:1", "type": "PropertyValue"}, {"id": "urn:x:2", "type": "PropertyValue"}], [{"type": "PropertyValue"}]):
            with self.subTest(len(roots)), self.assertRaises(reader.Refused):
                reader.expand({"@context": PROPOSE["@context"], "@graph": roots})
        self.check(seal({"@context": PROPOSE["@context"], "@graph": [PROPOSE, {**PROPOSE, "id": "urn:x:2"}]}), "malformed")

    def test_a_time_is_kept_as_written_after_the_shapes_have_run(self):
        for _ in range(2):  # pySHACL switches a setting of rdflib back on
            by = receiver()
            self.check(PROPOSE, "pass", by=by)
            self.assertEqual(str(by.message.created), PROPOSE["createdAt"])

    def test_canonical_json(self):
        for value, text in (({"b": 1.0, "a": "é\n"}, '{"a":"é\\n","b":1}'), ([True, False, None, -0.0, 0], "[true,false,null,0,0]"),
                            ({"\U0001f600": 1, "\ufb33": 1e21, "€": 1e-7}, '{"€":1e-7,"\U0001f600":1,"\ufb33":1e+21}'),
                            ([333333333.33333329, 4.5, 2e-3, 1e-27, 100], "[333333333.3333333,4.5,0.002,1e-27,100]")):
            with self.subTest(text):
                self.assertEqual(canonical_bytes(value), text.encode())
        for value in (float("nan"), float("inf")):
            with self.assertRaisesRegex(ValueError, "not a JSON number"):
                canonical_bytes(value)


class Representation(unittest.TestCase):
    def setUp(self):
        by = receiver()
        by.integrity(json.dumps(PROPOSE), NOW)
        self.message = by.message
        self.item = next(i for i in self.message.evidence() if i.role == "representation")
        self.signed = json.loads(checker.b64(self.item.jws.split(".")[1]))

    def judge(self, expected, item=None, keys=KEYS, message=None, now=NOW, label="engine/sam/owner", **change):
        item = item or self.item
        if change:
            payload = {k: v for k, v in {**self.signed, **change}.items() if v is not None}
            item = item._replace(jws=jws(json.dumps(payload).encode(), label))
        reason, detail = checker.check_representation(item, keys, message or self.message, now)
        self.assertEqual(reason, expected, detail)
        self.assertNotIn("unexpected", detail)

    def test_a_good_statement(self):
        self.judge("authority-valid")
        self.judge("authority-valid", nonce="signed again")

    def test_the_operation_is_the_one_in_the_body(self):
        other = copy.deepcopy(PROPOSE)
        operation = node(other, other["body"]["id"])["operation"]
        node(other, operation["id"])["id"] = operation["id"] = "urn:op:something-else"
        by = receiver()
        self.assertEqual(by.integrity(json.dumps(seal(other)), NOW)[0], "pass")
        self.judge("representation-out-of-scope", message=by.message)
        self.judge("representation-out-of-scope", operations=["urn:op:something-else"])
        for value in (None, "https://w3id.org/jeswr/awp#op/mortgage-prequalification and more", [5], {}):
            with self.subTest(value):
                self.judge("representation-out-of-scope", operations=value)

    def test_a_recorded_refusal(self):
        trace = world.PACKAGE / "traces/mortgage-conversation-refusals--operation-not-offered--baseline.json"
        row = next(r for r in compare.replay(trace, shapes=False) if r["seq"] == 41)
        self.assertEqual(row["statements"][0][2], "representation-out-of-scope")

    def test_two_proofs_for_one_statement(self):
        document = copy.deepcopy(PROPOSE)
        graph = next(n for n in document["@included"] if "@graph" in n)["@graph"]
        graph.append({**graph[0], "id": "urn:x:other"})
        by = receiver(shape_check=False)
        self.assertEqual(by.integrity(json.dumps(seal(document)), NOW)[0], "pass")
        with self.assertRaises(checker.Refused):
            list(by.message.evidence())

    def test_who_signed_it_and_for_whom(self):
        self.judge("representation-invalid", keys={})
        self.judge("representation-invalid", label="engine/north/owner", nonce="another party's key")
        for change in ({"party": "https://other.example/#me"}, {"actor": "https://other.example/#agent"},
                       {"actorKid": "another"}, {"actorKid": None}, {"operator": "https://other.example/#org"},
                       {"type": "AnotherStatement"}, {"type": None}, {"party": None}, {"actor": None}):
            with self.subTest(change):
                self.judge("representation-invalid", **change)
        self.judge("representation-invalid", item=self.item._replace(jws="x.y"))
        self.judge("representation-invalid", item=self.item._replace(jws=jws(b"[1]", "engine/sam/owner")))
        self.message.party = "https://other.example/#me"
        self.judge("representation-invalid")

    def test_what_is_shown_is_what_was_signed(self):
        for name, value in (("issuer", "https://other.example/#me"), ("validUntil", "2030-01-01T00:00:00.000Z"),
                            ("validFrom", "2020-01-01T00:00:00.000Z"), ("issuedAt", "2020-01-01T00:00:00.000Z")):
            with self.subTest(name):
                self.judge("representation-invalid", item=self.item._replace(shown={**self.item.shown, name: value}))
        self.judge("representation-invalid", item=self.item._replace(shown={}))

    def test_its_time(self):
        self.judge("representation-expired", now=NOW + timedelta(days=900))
        self.judge("representation-expired", now=NOW - timedelta(days=900))
        bare = self.item._replace(shown={"issuer": self.item.shown["issuer"]})
        for name in ("validFrom", "validUntil"):
            with self.subTest(name):
                self.judge("representation-invalid", item=bare, **{name: None})


class Claims(unittest.TestCase):
    PAYROLL = {"claimType": "income.gross.monthly-series", "issuer": "https://sam.example/#me", "subject": "https://sam.example/#me",
               "method": "recorded-by-authority", "asOf": "2026-11-01T00:00:00Z"}
    ME = "https://sam.example/#me"
    CLAIMS = [{"kind": "income.*", "methods": ["recorded-by-authority"], "maxAgeDays": 92}]
    RULE = {"source": ME, "claimTypes": ["income.*"], "subjects": "any"}

    def judge(self, statement=None, label="engine/sam/owner", shown=None, rules=(RULE,), blocked=(), registers=(), claims=CLAIMS):
        payload = jws(json.dumps({**self.PAYROLL, **(statement or {})}).encode(), label)
        item = checker.Evidence("credential", "jws-compact", payload, {"issuer": self.ME} if shown is None else shown)
        return checker.check_claim(item, KEYS, {"rules": rules, "blocked": blocked, "registers": registers}, claims, NOW)

    def test_the_signature_and_the_issuer(self):
        self.assertEqual(self.judge(), ("verified", "source-accepted", "fit-for-use"))
        self.assertEqual(self.judge(label="engine/north/owner")[0], "evidence-invalid")
        self.assertEqual(self.judge(label="engine/nobody/owner")[0], "unknown-key")
        self.assertEqual(self.judge(shown={"issuer": "https://other.example/#me"})[0], "evidence-invalid")
        self.assertEqual(self.judge(shown={"issuer": self.ME, "validUntil": "2030-01-01T00:00:00Z"})[0], "evidence-invalid")
        for change in ({"claimType": 5}, {"claimType": None}):
            self.assertEqual(self.judge(change)[0], "evidence-invalid")
        self.assertEqual(self.judge({"issuer": None}, shown={})[0], "evidence-invalid")

    def test_the_own_list(self):
        for rules, expected in (
            ((), "source-unknown"),
            ([{**self.RULE, "source": "urn:other"}], "source-unknown"),
            ([{**self.RULE, "claimTypes": ["identity.*", "income", "income.gross"]}], "source-not-authoritative"),
            ([{**self.RULE, "claimTypes": ["incom.*"]}], "source-not-authoritative"),
            ([{**self.RULE, "subjects": ["urn:other"]}], "source-not-authoritative"),
            ([{**self.RULE, "subjects": [self.ME]}], "source-accepted"),
            ([{**self.RULE, "validFrom": "2027-01-01T00:00:00Z"}], "source-not-authoritative"),
            ([{**self.RULE, "validUntil": "2026-01-01T00:00:00Z"}], "source-not-authoritative"),
        ):
            with self.subTest(rules):
                self.assertEqual(self.judge(rules=rules)[1], expected)

    def test_an_exact_kind(self):
        self.assertEqual(self.judge(rules=[{**self.RULE, "claimTypes": ["income.gross.monthly-series"]}])[1], "source-accepted")

    def test_the_registers_and_the_block(self):
        entry = {"party": self.ME, "claimTypes": ["income.*"], "status": "authorized"}
        for registers, expected in (
            ([[entry]], "source-accepted"),
            ([[{**entry, "status": "withdrawn"}]], "status-withdrawn"),
            ([[entry], [{**entry, "status": "suspended"}]], "status-withdrawn"),
            ([[{**entry, "party": "urn:other"}]], "source-unknown"),
            ([[{**entry, "claimTypes": ["identity.*"]}]], "source-not-authoritative"),
            ([[{"party": self.ME, "status": "authorized"}]], "source-not-authoritative"),
        ):
            with self.subTest(registers):
                self.assertEqual(self.judge(rules=(), registers=registers)[1], expected)
        self.assertEqual(self.judge(blocked={self.ME}, registers=[[entry]])[1], "source-not-authoritative")

    def test_fitness(self):
        for change, expected in (
            ({"method": "estimated"}, "method-not-accepted"), ({"method": None}, "method-not-accepted"),
            ({"asOf": "2026-01-01T00:00:00Z"}, "stale-data"), ({"asOf": None}, "no-time"),
            ({"asOf": None, "issuedAt": "2026-01-01T00:00:00Z"}, "stale-data"),
            ({"asOf": "yesterday"}, "malformed"), ({"claimType": "identity.name"}, "no-rule"),
        ):
            with self.subTest(change):
                self.assertEqual(self.judge(change, shown={"issuer": self.ME})[2], expected)

    def test_a_profile_that_is_not_covered(self):
        item = checker.Evidence("credential", "jws-compact", jws(json.dumps(self.PAYROLL).encode(), "engine/sam/owner"), {"issuer": self.ME})
        self.assertEqual(checker.check_claim(item, KEYS, None, None, NOW), ("verified", "not-covered", "not-covered"))


class Loader(unittest.TestCase):
    def test_a_patch(self):
        old = {"a": 1, "l": [1, 2], "p": [{"id": "x", "n": 1, "m": 2}], "d": {"k": 1}}
        self.assertEqual(world.patch(old, {"l": [3], "p": {"x": {"n": 5}, "y": {"n": 6}}, "d": {"j": 2}}),
                         {"a": 1, "l": [3], "p": [{"id": "x", "n": 5, "m": 2}, {"id": "y", "n": 6}], "d": {"k": 1, "j": 2}})

    def test_requires_and_extends_are_followed(self):
        for name in ("identity-anonymous", "accountability-regulator-claim", "accountability-reputation-post"):
            with self.subTest(name):
                known = world.World(world.load("mortgage-main", name))
                self.assertIn("lender-register-agent", known.parties)
        self.assertNotIn("lender-register-agent", KNOWN.parties)

    def test_a_branch(self):
        with self.assertRaises(KeyError):
            world.load("mortgage-main--no-such-branch")
        known = world.World(world.load("mortgage-selection-refusals--blocked-though-registered"))
        self.assertTrue(any(known.source_trust(p, "register-chain")["blocked"] for p in known.parties))

    def test_accepted_configurations(self):
        run = CONFIG + "transport-email/0.1"
        known = world.World(world.load("mortgage-main", "transport-email"))
        self.assertEqual(known.accepts("sam-agent", "transport-email", "jws"), {run: "jws", BASELINE: "jws", PUBLIC_READ: "jws"})
        self.assertEqual(known.accepts("harbour-agent", "transport-email", "jws"), {BASELINE: "jws"})
        known = world.World(world.load("mortgage-main", "authenticity-data-integrity"))
        self.assertEqual(known.accepts("north-agent", "authenticity-data-integrity", "data-integrity"),
                         {CONFIG + "authenticity-data-integrity/0.1": "data-integrity", BASELINE: "jws"})

    def test_registers_only_under_register_chain(self):
        self.assertTrue(KNOWN.source_trust("north-agent", "register-chain")["registers"])
        self.assertFalse(KNOWN.source_trust("north-agent", "pinned-list")["registers"])
        self.assertIsNone(KNOWN.source_trust("north-agent", "federation"))


class Comparison(unittest.TestCase):
    def test_what_counts_as_agreement(self):
        self.assertTrue(compare.agree("retry", "no verdict"))
        self.assertFalse(compare.agree("unsigned-public-request", "intact"))
        self.assertTrue(compare.refused("fit-for-use stale-data"))
        self.assertFalse(compare.refused("authority-valid no-action"))
        self.assertFalse(compare.refused("no verdict"))

    def test_content(self):
        again = json.loads(json.dumps(PROPOSE).replace("2026-11-13", "2026-11-14").replace("sam-agent:0002", "sam-agent:0009"))
        self.assertEqual(compare.content(json.dumps(PROPOSE)), compare.content(json.dumps(again)))
        self.assertNotEqual(compare.content(json.dumps(PROPOSE)), compare.content(json.dumps(DESCRIBE)))


if __name__ == "__main__":
    unittest.main()
