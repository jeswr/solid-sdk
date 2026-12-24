# AUTHORED-BY Claude Opus 5.6
"""A check of a received Answerable message, written from the draft specifications.

Integrity: CORE-IN-1, CORE-IN-2, CORE-IN-2a, CORE-M-1 to CORE-M-3, CORE-M-13, CORE-E-1a, BL-9, MW-15, MW-16.
Statements inside the message: the authenticity profiles, CORE-IN-7 for a representation, and
CORE-IN-4 (`register-chain`) and CORE-IN-13 (`precedence-rules`) for a claim.
"""

import base64
import hashlib
import json
import re
from collections import namedtuple
from datetime import datetime, timezone

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from rdflib import Literal, Namespace, URIRef
from rdflib.namespace import RDF

import reader
from jcs import canonical_bytes
from reader import AWP, Refused

CREDENTIALS = Namespace("https://www.w3.org/2018/credentials#")
PROV = Namespace("http://www.w3.org/ns/prov#")
POSITION = URIRef("https://schema.org/position")

# The published configurations, by the identifier a header carries (`ans:carriedAs` in
# answerable-profiles.ttl), with the authenticity profile each selects.
CONFIG = "https://w3id.org/jeswr/awp#config/"
BASELINE = CONFIG + "signed-ed25519/0.1"
PUBLIC_READ = CONFIG + "public-readonly-ed25519/0.1"
ENTRY_EMAIL = CONFIG + "entry-email/0.1"
PUBLISHED = {BASELINE: "jws", PUBLIC_READ: "jws", ENTRY_EMAIL: "jws"}
PUBLIC_KINDS = {"describe", "invoke"}  # BL-14
WEAKER = {(ENTRY_EMAIL, BASELINE)}  # "Moving up", the only order the documents give

# `jws`: "Header fields that would let the message supply its own key are refused." RFC 7515 adds `crit`.
KEY_SUPPLYING_HEADERS = {"jwk", "jku", "x5u", "x5c", "x5t", "x5t#S256", "crit"}

Evidence = namedtuple("Evidence", "role format jws shown")

_TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)")


def when(text):
    """MW-8: a time is an xsd:dateTime. One without a zone names no single instant, so it decides nothing (CORE-E-8)."""
    if not isinstance(text, str) or not _TIME.fullmatch(text):
        raise Refused("malformed", f"not a time with a zone: {text}")
    try:
        return datetime.fromisoformat(text).astimezone(timezone.utc)
    except (ValueError, OverflowError) as error:
        raise Refused("malformed", error) from error


def b64(text):
    """Base64url as RFC 7515 writes it: no padding, no other character, no stray bits."""
    try:
        data = base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))
    except (ValueError, TypeError) as error:
        raise Refused("malformed", "not base64url") from error
    if base64.urlsafe_b64encode(data).rstrip(b"=").decode() != text:
        raise Refused("malformed", "not base64url")
    return data


def digest(data):
    return "sha-256:" + hashlib.sha256(data).hexdigest()


def thumbprint(raw_public_key):
    """RFC 7638 for an Ed25519 key."""
    x = base64.urlsafe_b64encode(raw_public_key).rstrip(b"=").decode()
    jwk = json.dumps({"crv": "Ed25519", "kty": "OKP", "x": x}, separators=(",", ":"), sort_keys=True)
    return base64.urlsafe_b64encode(hashlib.sha256(jwk.encode()).digest()).rstrip(b"=").decode()


def _signed_by(binding, signature, data):
    try:
        Ed25519PublicKey.from_public_bytes(binding["raw"]).verify(signature, data)
    except InvalidSignature as error:
        raise Refused("bad-signature", "signature") from error


def verify_jws(jws, keys, detached=None):
    """A compact JWS under the `jws` profile. Returns the payload bytes and the key's binding.

    `detached` is the payload to use when the JWS carries none (RFC 7515, appendix F). The
    specification does not say that a proof may be detached: see FINDINGS.md, finding 1.
    """
    if not isinstance(jws, str) or jws.count(".") != 2:
        raise Refused("malformed", "not a compact JWS")
    head, payload, signature = jws.split(".")
    header = reader.parse(b64(head))
    if payload == "" and detached is not None:
        payload = base64.urlsafe_b64encode(detached).rstrip(b"=").decode()
    if KEY_SUPPLYING_HEADERS & set(header):  # the published definition of this code
        raise Refused("disallowed-header", "the header supplies its own key")
    if header.get("alg") != "EdDSA":  # AY-2, and the baseline's signature-algorithm parameter
        raise Refused("configuration-mismatch", header.get("alg"))
    if not isinstance(header.get("kid"), str) or header["kid"] not in keys:  # CORE-IN-1
        raise Refused("unknown-key", header.get("kid"))
    binding = keys[header["kid"]]
    _signed_by(binding, b64(signature), f"{head}.{payload}".encode())
    return b64(payload), binding


KEY_NAME = "urn:awp:key:"  # the form the recorded messages use; the specifications do not give one


def verify_data_integrity(document, keys, now):
    """MW-16, with the cryptosuite eddsa-rdfc-2022: SHA-256 of the canonical proof options, then of the document.

    The checks on type, suite, purpose, expiry and encoding are those of W3C Data Integrity 1.0,
    which the `data-integrity` profile builds on.
    """
    proof = document["proof"]
    if proof.get("type") != "DataIntegrityProof" or proof.get("cryptosuite") != "eddsa-rdfc-2022":  # AY-2
        raise Refused("configuration-mismatch", proof.get("cryptosuite"))
    if proof.get("proofPurpose") != "assertionMethod":
        raise Refused("bad-signature", "the proof was made for another purpose")
    if "expires" in proof and now > when(proof["expires"]):
        raise Refused("bad-signature", "the proof has expired")
    method, value = proof.get("verificationMethod"), proof.get("proofValue")
    if not isinstance(value, str) or value[:1] != "z":  # base58btc
        raise Refused("malformed", "proofValue")
    if not isinstance(method, str) or method.removeprefix(KEY_NAME) not in keys:
        raise Refused("unknown-key", method)
    binding = keys[method.removeprefix(KEY_NAME)]
    options = {**{k: v for k, v in proof.items() if k != "proofValue"}, "@context": document["@context"]}
    unsigned = reader.canonical_graph({k: v for k, v in document.items() if k != "proof"})
    data = hashlib.sha256(reader.canonical_graph(options)).digest() + hashlib.sha256(unsigned).digest()
    _signed_by(binding, _base58(value[1:]), data)
    return unsigned, binding


def _base58(text):
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    if len(text) > 100 or set(text) - set(alphabet):
        raise Refused("malformed", "proofValue is not base58btc")
    number = 0
    for c in text:
        number = number * 58 + alphabet.index(c)
    return b"\0" * (len(text) - len(text.lstrip("1"))) + number.to_bytes((number.bit_length() + 7) // 8, "big")


class Message:
    """What a message says, read from its graph (MW-19)."""

    def __init__(self, document):
        d, root = document, document.root
        self.document, self.id = d, str(root)
        self.configuration, self.conversation = d.iri(root, AWP.configuration), d.iri(root, AWP.conversation)
        self.kind = (d.iri(root, AWP.kind) or "").removeprefix(str(AWP) + "kind/")
        self.created, self.expires = d.one(root, AWP.createdAt), d.one(root, AWP.expiresAt)
        sender, self.audience = d.one(root, AWP["from"]), d.one(root, AWP.to)
        self.actor, self.operator = d.iri(sender, AWP.actor), d.iri(sender, AWP.operator)
        self.party = d.iri(sender, PROV.actedOnBehalfOf)
        self.to_actor, self.to_party = d.iri(self.audience, AWP.actor), d.iri(self.audience, AWP.party)
        body = d.one(root, AWP.body)
        # The operation a message is about is carried in its body, as a reference (`awp:OperationRef`).
        self.operation = d.iri(body, AWP.operation)
        self.basis = d.iri(d.one(body, AWP.basis), AWP.basisKind)
        self.key = None  # the thumbprint of the key that signed it, once verified

    def names_someone(self):
        """CORE-M-13: a sender, a principal or an operator, an authority part, or evidence, anywhere in it."""
        graph = self.document.graph
        parts = (PROV.actedOnBehalfOf, AWP.operator, AWP.evidence, AWP.authorship, CREDENTIALS.verifiableCredential)
        return bool(self.actor or any((None, p, None) in graph for p in parts)
                    or (None, RDF.type, CREDENTIALS.VerifiableCredential) in graph
                    or self.basis not in (None, str(AWP) + "basis/public"))

    def evidence(self):
        """Each evidence item, in the order the message gives them."""
        d = self.document
        items = list(d.graph.objects(d.root, AWP.evidence))
        for item in sorted(items, key=lambda i: (int(d.one(i, POSITION) or 0), str(i))):
            role = (d.iri(item, AWP.role) or "").removeprefix(str(AWP) + "evidence-role/")
            form, credential = d.one(item, AWP["format"]), d.one(item, CREDENTIALS.verifiableCredential)
            holder, jws = d.one(credential, URIRef(reader.SECURITY_PROOF)), None
            if holder is not None:
                proofs = d.proof_graph(holder)
                nodes = list(proofs.subjects(RDF.type, AWP.CompactJwsProof))
                if len(nodes) > 1:
                    raise Refused("malformed", "more than one proof for one statement")
                # A proof held in an attachment is not in the trace, so it cannot be checked here.
                value = d.one(nodes[0], AWP.jws, proofs) if nodes else None
                jws = str(value) if isinstance(value, Literal) else None
            names = {"issuer": CREDENTIALS.issuer, "issuedAt": PROV.generatedAtTime,
                     "validFrom": CREDENTIALS.validFrom, "validUntil": CREDENTIALS.validUntil}
            values = {k: d.one(credential, v) for k, v in names.items()}
            yield Evidence(role, str(form), jws, {k: str(v) for k, v in values.items() if v is not None})


def fail_closed(check):
    """A check that cannot be carried out does not pass (CORE-E-8, AY-7). `unexpected` marks a fault in this program."""

    def run(*arguments, **options):
        try:
            return check(*arguments, **options)
        except Refused as refusal:
            return "fail", refusal.reason, refusal.detail, None
        except Exception as error:  # noqa: BLE001
            return "fail", "malformed", f"unexpected {type(error).__name__}: {error}"[:300], None

    return run


class Receiver:
    """One receiving agent: its names, the keys it already holds, what it accepts, and what it has seen.

    `accepts` maps the identifier of each configuration it accepts to that configuration's
    authenticity profile. `max_lifetime` is a timedelta; the specifications require one and give no
    number, so without it `lifetime-too-long` is never given.
    """

    def __init__(self, actor, party, keys, accepts, shape_check=True, max_lifetime=None):
        self.actor, self.party, self.keys, self.accepts = actor, party, keys, accepts
        self.shape_check, self.max_lifetime = shape_check, max_lifetime
        self.seen = {}  # replay key: (digest, conversation, configuration)
        self.message = None
        self.integrity = fail_closed(self._integrity)

    def _integrity(self, text, now):
        """Returns (verdict, reason, detail, digest). The order is that of MW's table, then CORE-IN-2a."""
        self.message = None
        source = reader.parse(text)
        reader.check_names(source)
        expanded = reader.expand(source)
        if "proofGraph" in source or "proof" in source and not isinstance(source["proof"], dict):
            raise Refused("malformed", "the proof is not one proof")
        proof, binding = source.get("proof"), None
        jws = proof is not None and proof.get("type") == "JwsProof"
        if jws:  # stage 5, before the graph is built (MW-15)
            signed = canonical_bytes({k: v for k, v in source.items() if k != "proof"})
            payload, binding = verify_jws(proof.get("jws"), self.keys, detached=signed)
            if payload != signed:
                raise Refused("bad-signature", "the signed bytes are not this document")
        document = reader.Document(expanded)  # stage 6
        if proof is not None and not jws:  # stage 7
            signed, binding = verify_data_integrity(source, self.keys, now)
        message = Message(document)
        if None in (message.configuration, message.created, message.expires) or not message.kind:
            raise Refused("malformed", "the header lacks a field of CORE-M-2 or CORE-M-3")
        if proof is None:  # CORE-E-1a: a reading error first, then this
            if message.configuration != PUBLIC_READ or message.kind not in PUBLIC_KINDS or message.names_someone():
                raise Refused("unsigned-not-allowed")
            signed = canonical_bytes(source)
        if self.shape_check:
            document.check_shape()  # stage 8
        if message.audience is None and message.configuration != PUBLIC_READ:
            # CORE-M-2, and the published `awp:AudienceRef`: "Absent only for public responses."
            raise Refused("malformed", "no intended recipient")
        if binding and binding["actor"] != message.actor:
            raise Refused("sender-key-mismatch", f"{binding['actor']} signed for {message.actor}")
        self._configuration(message, "jws" if jws or proof is None else "data-integrity")
        if message.audience is not None and (
            message.to_actor != self.actor or message.to_party not in (None, self.party)
        ):
            raise Refused("wrong-audience", f"{message.to_actor} {message.to_party}")
        created, expires = when(str(message.created)), when(str(message.expires))
        if self.max_lifetime is not None and expires - created > self.max_lifetime:
            raise Refused("lifetime-too-long")
        if now > expires:
            raise Refused("expired")
        if now < created:
            raise Refused("not-yet-valid")
        key, value = (message.actor, message.id), digest(signed)
        if key in self.seen:
            if self.seen[key][0] != value:
                raise Refused("replay-conflict")
            return "retry", None, "CORE-IN-2a, case 2: no verdict", value
        self.seen[key] = value, message.conversation, message.configuration
        message.key, self.message = binding and binding["kid"], message
        return "pass", "unsigned-public-request" if proof is None else "intact", "", value

    def _configuration(self, message, mechanism):
        """CORE-M-3, CORE-L-11, BL-2 and BL-9."""
        name = message.configuration
        if name not in self.accepts:
            raise Refused("unsupported-configuration", name)
        if self.accepts[name] != mechanism:
            raise Refused("configuration-mismatch", f"{mechanism} under {name}")
        before = {used for (actor, _), (_, conversation, used) in self.seen.items()
                  if (actor, conversation) == (message.actor, message.conversation)}
        if any((name, stronger) in WEAKER for stronger in before):  # BL-9 gives no code for this
            raise Refused("unsupported-configuration", f"{name} is weaker than what this conversation used")


def matches(pattern, kind):
    return pattern == kind or pattern.endswith(".*") and kind.startswith(pattern[:-1])


def _texts(value):
    return isinstance(value, list) and all(isinstance(v, str) for v in value)


def _shown_differs(shown, signed, issuer):
    """The published `awp:CompactJwsProof`: "verification must check both signature and exact graph projection."

    Only the issuer and the three times are compared. How the other fields are projected is not specified.
    """
    return shown.get("issuer") != signed.get(issuer) or any(
        shown[name] != signed.get(name) for name in ("issuedAt", "validFrom", "validUntil") if name in shown
    )


def check_representation(evidence, keys, message, now):
    """CORE-IN-7 and `mandate-signed`, for a baseline statement of representation. Returns (reason, detail)."""
    verdict = fail_closed(_representation)(evidence, keys, message, now)
    if verdict[0] == "fail":  # AY-7, with the published meaning of the code: "does not verify"
        return ("representation-invalid" if verdict[1] in INTEGRITY else verdict[1]), f"{verdict[1]} {verdict[2]}"
    return verdict


INTEGRITY = {"malformed", "bounds-exceeded", "disallowed-header", "configuration-mismatch", "unknown-key", "bad-signature"}


def _representation(evidence, keys, message, now):
    payload, binding = verify_jws(evidence.jws, keys)
    s = reader.parse(payload)
    if s.get("type") != "RepresentationStatement":
        raise Refused("representation-invalid", "a statement of another type")
    if binding["identity"] != s.get("party") or s["party"] != message.party:
        raise Refused("representation-invalid", "the party did not sign it, or is not the party the header names")
    if s.get("actor") != message.actor:
        raise Refused("representation-invalid", "it names another agent")
    if s.get("actorKid") != message.key:  # AU-3
        raise Refused("representation-invalid", "it names another key of the agent")
    if s.get("operator") and message.operator and s["operator"] != message.operator:
        raise Refused("representation-invalid", "it names another operator")
    if _shown_differs(evidence.shown, s, "party"):
        raise Refused("representation-invalid", "the message shows something else than was signed")
    if now > when(s.get("validUntil")) or now < when(s.get("validFrom")):
        raise Refused("representation-expired", s["validUntil"])
    if message.operation is None:  # accept, receipt and the replies name none
        return "authority-valid", "no operation to check"
    if not _texts(s.get("operations")) or message.operation not in s["operations"]:  # CORE-E-13
        raise Refused("representation-out-of-scope", message.operation)
    return "authority-valid", "covers the operation"


def source(issuer, kind, subject, rules, blocked, registers, now):
    """CORE-IN-4 under `register-chain`: the principal's own list, then the registers a root delegates to.

    `registers` is what each register answers, as `{party, claimTypes, status}`. It is empty under
    `pinned-list`, which is step 1 alone.
    """
    if issuer in blocked:  # CORE-K-3
        return "source-not-authoritative"
    named = [r for r in rules if r["source"] == issuer]
    for r in named:
        if (any(matches(t, kind) for t in r["claimTypes"]) and (r["subjects"] == "any" or subject in r["subjects"])
                and not ("validFrom" in r and now < when(r["validFrom"]))
                and not ("validUntil" in r and now >= when(r["validUntil"]))):
            return "source-accepted"
    entries = [e for register in registers for e in register if e["party"] == issuer]
    answers = {e["status"] for e in entries if any(matches(t, kind) for t in e.get("claimTypes", []))}
    if answers:  # TF-5: a status other than authorized is not acceptance
        return "source-accepted" if answers == {"authorized"} else "status-withdrawn"
    return "source-not-authoritative" if named or entries else "source-unknown"


def fitness(statement, claims, now):
    """CORE-IN-13 under `precedence-rules`: the accepted methods, named exactly (RL-9), and the maximum age."""
    covering = [c for c in claims if matches(c["kind"], statement["claimType"])]
    if not covering:
        return "no-rule"
    for c in covering:
        if statement.get("method") not in c["methods"]:
            return "method-not-accepted"
        made = statement.get("asOf") or statement.get("issuedAt")
        if made is None:
            return "no-time"  # the receiver works out age from the time (RL-2), so it is not decided
        if (now - when(made)).total_seconds() > c["maxAgeDays"] * 86400:
            return "stale-data"
    return "fit-for-use"


def check_claim(evidence, keys, trust, claims, now):
    """CORE-E-1 (source, fitness) for one signed claim. Returns (signature, source, fitness).

    `trust` holds the arguments of `source` that belong to the receiver. It is None, and so is `claims`,
    where the run's trust framework or reliance profile is not one this program covers.
    """
    verdict = fail_closed(_claim)(evidence, keys)
    if verdict[0] == "fail":
        return verdict[1], None, None
    s = verdict[1]
    subject = s.get("subject")
    accepted = "not-covered" if trust is None else source(s["issuer"], s["claimType"], subject, now=now, **trust)
    judged = "not-covered" if claims is None else fail_closed(fitness)(s, claims, now)
    return "verified", accepted, judged[1] if isinstance(judged, tuple) else judged


def _claim(evidence, keys):
    payload, binding = verify_jws(evidence.jws, keys)
    s = reader.parse(payload)
    if not isinstance(s.get("claimType"), str):
        raise Refused("evidence-invalid", "not a claim")
    if binding["identity"] != s.get("issuer"):
        raise Refused("evidence-invalid", "the issuer did not sign it")
    if _shown_differs(evidence.shown, s, "issuer"):
        raise Refused("evidence-invalid", "the message shows something else than was signed")
    return "pass", s
