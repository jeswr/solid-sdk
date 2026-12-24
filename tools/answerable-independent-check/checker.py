# AUTHORED-BY Claude Opus 5.6
"""An independent check of a received Answerable message, written from the specifications alone.

Integrity: CORE-IN-1, CORE-IN-2, CORE-IN-2a, CORE-M-1 to CORE-M-3, CORE-M-13, MW-15, MW-16.
Statements inside the message: the authenticity profiles, and CORE-IN-7 for a representation.
"""

import base64
import hashlib
import json
from datetime import datetime, timezone

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from pyld import jsonld

import reader
from jcs import canonical_bytes

KEY_SUPPLYING_HEADERS = {"jwk", "jku", "x5u", "x5c", "x5t", "x5t#S256", "crit"}
PUBLIC_KINDS = {"describe", "invoke"}  # BL-14


class Refused(Exception):
    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}")
        self.reason, self.detail = reason, detail


def when(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(timezone.utc)


def b64(text):
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def digest(data):
    return "sha-256:" + hashlib.sha256(data).hexdigest()


def thumbprint(raw_public_key):
    """RFC 7638 for an Ed25519 key."""
    x = base64.urlsafe_b64encode(raw_public_key).rstrip(b"=").decode()
    jwk = json.dumps({"crv": "Ed25519", "kty": "OKP", "x": x}, separators=(",", ":"), sort_keys=True)
    return base64.urlsafe_b64encode(hashlib.sha256(jwk.encode()).digest()).rstrip(b"=").decode()


def verify_jws(jws, keys, bad="bad-signature", detached=None):
    """A compact JWS under the `jws` profile. Returns header, payload bytes and the key's binding.

    `detached` is the payload to use when the JWS carries none (RFC 7515, appendix F). The
    specification does not say that a proof may be detached. Added after the first comparison:
    see FINDINGS.md, finding 1.
    """
    try:
        head, payload, signature = jws.split(".")
        header = json.loads(b64(head))
    except ValueError as error:
        raise Refused("malformed", "not a compact JWS") from error
    if payload == "" and detached is not None:
        payload = base64.urlsafe_b64encode(detached).rstrip(b"=").decode()
    if KEY_SUPPLYING_HEADERS & set(header):
        raise Refused(bad, "the header supplies its own key")
    if header.get("alg") != "EdDSA":
        raise Refused("configuration-mismatch", str(header.get("alg")))
    binding = keys.get(header.get("kid"))
    if binding is None:
        raise Refused("unknown-key", str(header.get("kid")))
    try:
        Ed25519PublicKey.from_public_bytes(binding["raw"]).verify(b64(signature), f"{head}.{payload}".encode())
    except InvalidSignature as error:
        raise Refused(bad, "signature") from error
    return header, b64(payload), binding


def verify_data_integrity(document, keys):
    """eddsa-rdfc-2022: SHA-256 of the canonical proof options, then of the canonical document."""
    proof = document["proof"]
    method = proof.get("verificationMethod", "")
    binding = keys.get(method) or keys.get(method.rsplit("#", 1)[-1]) or keys.get(method.rsplit(":", 1)[-1])
    if binding is None:
        raise Refused("unknown-key", method)
    unsigned = {k: v for k, v in document.items() if k != "proof"}
    options = {k: v for k, v in proof.items() if k not in ("proofValue", "id")}
    options["@context"] = document["@context"]
    n = {"algorithm": "URDNA2015", "format": "application/n-quads"}
    canonical_document = jsonld.normalize(unsigned, n).encode()
    data = hashlib.sha256(jsonld.normalize(options, n).encode()).digest() + hashlib.sha256(canonical_document).digest()
    try:
        Ed25519PublicKey.from_public_bytes(binding["raw"]).verify(_base58(proof["proofValue"][1:]), data)
    except InvalidSignature as error:
        raise Refused("bad-signature", "signature") from error
    return canonical_document, binding


def _base58(text):
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    number = 0
    for c in text:
        number = number * 58 + alphabet.index(c)
    return b"\0" * (len(text) - len(text.lstrip("1"))) + number.to_bytes((number.bit_length() + 7) // 8, "big")


class Message:
    def __init__(self, document):
        self.document = document
        self.nodes = {n["id"]: n for n in document.get("@included", []) if "id" in n}

    def get(self, name, source=None):
        value = (source or self.document).get(name)
        if isinstance(value, dict) and set(value) == {"id"}:
            return self.nodes.get(value["id"], value)
        return value

    def statements(self):
        """Each evidence item as (role, compact JWS), in the order the message gives them."""
        references = self.document.get("evidence", [])
        for reference in references if isinstance(references, list) else [references]:
            reference = {"id": reference} if isinstance(reference, str) else reference
            item = self.nodes.get(reference.get("id"), reference)
            credential = self.get("embeddedCredential", item)
            if not isinstance(credential, dict) or "proofGraph" not in credential:
                yield item.get("role"), item.get("format"), None, None
                continue
            graph = credential["proofGraph"]
            holder = self.nodes.get(graph["id"] if isinstance(graph, dict) else graph, {})
            for node in holder.get("@graph", []):
                if node.get("type") == "CompactJwsProof":
                    # A proof held in an attachment is not in the trace, so it cannot be checked here.
                    jws = node["jws"] if isinstance(node["jws"], str) else None
                    yield item.get("role"), item.get("format"), jws, credential


class Receiver:
    """One receiving agent: its name, the keys it already holds, and what it has seen."""

    def __init__(self, actor, party, keys, authenticity, configuration, shape_check=True):
        self.actor, self.party, self.keys = actor, party, keys
        self.authenticity, self.configuration = authenticity, configuration
        self.shape_check = shape_check
        self.seen = {}

    def integrity(self, text, now):
        """Returns (verdict, reason, detail, digest)."""
        try:
            return self._integrity(text, now)
        except (Refused, reader.ReadingError) as refusal:
            return "fail", refusal.reason, refusal.detail, None

    def _integrity(self, text, now):
        document = reader.parse(text)
        reader.check_contexts(document)
        expanded = reader.expand(document)
        message = Message(document)
        proof, configuration = document.get("proof"), document.get("configuration")
        public = configuration and "public-readonly" in configuration
        sender, binding = message.get("from") or {}, None
        if proof is None:
            named = any(sender.get(k) for k in ("actor", "onBehalfOf", "operator"))
            if not public or document.get("kind") not in PUBLIC_KINDS or named or document.get("evidence"):
                raise Refused("unsigned-not-allowed")
            signed = canonical_bytes(document)
        elif proof.get("type") == "JwsProof":
            if self.authenticity == "data-integrity" and not public:
                raise Refused("configuration-mismatch", "a JWS under data-integrity")
            signed = canonical_bytes({k: v for k, v in document.items() if k != "proof"})
            _, payload, binding = verify_jws(proof["jws"], self.keys, detached=signed)
            if payload != signed:
                raise Refused("bad-signature", "the signed bytes are not this document")
        else:
            if self.authenticity != "data-integrity":
                raise Refused("configuration-mismatch", str(proof.get("cryptosuite")))
            signed, binding = verify_data_integrity(document, self.keys)
        if self.shape_check:
            dataset = reader.graph(expanded)
            body = document.get("body")
            reader.check_shape(dataset, document.get("id"), body.get("id") if isinstance(body, dict) else None)
        if binding and binding["actor"] != sender.get("actor"):
            raise Refused("sender-key-mismatch", f"{binding['actor']} signed for {sender.get('actor')}")
        if configuration not in self.configuration and not public:
            raise Refused("unsupported-configuration", str(configuration))
        audience = message.get("to")
        if audience and audience.get("actor") not in (None, self.actor):
            raise Refused("wrong-audience", str(audience.get("actor")))
        if now >= when(document["expiresAt"]):
            raise Refused("expired")
        if now < when(document["createdAt"]):
            raise Refused("not-yet-valid")
        key, value = (sender.get("actor"), document["id"]), digest(signed)
        if key in self.seen:
            if self.seen[key] != value:
                raise Refused("replay-conflict")
            return "retry", None, "CORE-IN-2a, case 2: no verdict", value
        self.seen[key] = value
        return "pass", "unsigned-public-request" if proof is None else "intact", "", value


def matches(pattern, kind):
    return pattern == kind or pattern.endswith(".*") and kind.startswith(pattern[:-1])


def check_representation(jws, keys, message, now):
    """CORE-E-1 (representation), for a statement of representation under the `mandate-signed` profile."""
    try:
        _, payload, binding = verify_jws(jws, keys, bad="representation-invalid")
    except Refused as refusal:
        return "representation-invalid", refusal.detail
    s, sender = json.loads(payload), message.get("from") or {}
    if binding["identity"] != s.get("party") or s.get("party") != sender.get("onBehalfOf"):
        return "representation-invalid", "the party did not sign it, or is not the party the header names"
    if s.get("actor") != sender.get("actor"):
        return "representation-invalid", "it names another agent"
    if s.get("operator") and sender.get("operator") and s["operator"] != sender["operator"]:
        return "representation-invalid", "it names another operator"
    if now >= when(s["validUntil"]) or now < when(s["validFrom"]):
        return "representation-expired", s["validUntil"]
    operation = message.document.get("operation")
    if operation and operation not in (s.get("operations") or []):
        return "representation-out-of-scope", operation
    return "authority-valid", ""


def check_claim(jws, keys, rules, claims, now):
    """CORE-E-1 (source, fitness) for one signed statement: returns (source reason, fitness reason)."""
    try:
        _, payload, binding = verify_jws(jws, keys)
    except Refused as refusal:
        return refusal.reason, None
    s = json.loads(payload)
    if not isinstance(s.get("claimType"), str):
        return "unreadable", None
    if binding["identity"] != s.get("issuer"):
        return "issuer-differs", None
    kind = s["claimType"]
    named = [r for r in rules if r.get("source") == s["issuer"]]
    covering = [r for r in named if any(matches(t, kind) for t in r["claimTypes"])
                and (r["subjects"] == "any" or s.get("subject") in r["subjects"])
                and (not r.get("validUntil") or now < when(r["validUntil"]))]
    if not covering:
        return "source-not-authoritative" if named else "source-unknown", None
    for c in claims:
        if matches(c["kind"], kind):
            if c.get("methods") and s.get("method") not in c["methods"]:
                return "source-accepted", "method-not-accepted"
            made = s.get("asOf") or s.get("issuedAt")
            if c.get("maxAgeDays") and made and (now - when(made)).total_seconds() > c["maxAgeDays"] * 86400:
                return "source-accepted", "stale-data"
    return "source-accepted", "fit-for-use"
