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


def verify_jws(jws, keys, bad="bad-signature"):
    """A compact JWS under the `jws` profile. Returns header, payload bytes and the key's binding."""
    try:
        head, payload, signature = jws.split(".")
        header = json.loads(b64(head))
    except ValueError as error:
        raise Refused("malformed", "not a compact JWS") from error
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
        for reference in self.document.get("evidence", []):
            item = self.nodes.get(reference.get("id"), reference)
            credential = self.get("embeddedCredential", item)
            if not isinstance(credential, dict) or "proofGraph" not in credential:
                yield item.get("role"), item.get("format"), None, None
                continue
            holder = self.nodes.get(credential["proofGraph"], {})
            for node in holder.get("@graph", []):
                if node.get("type") == "CompactJwsProof":
                    yield item.get("role"), item.get("format"), node["jws"], credential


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
            _, payload, binding = verify_jws(proof["jws"], self.keys)
            signed = canonical_bytes({k: v for k, v in document.items() if k != "proof"})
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
        if self.seen.setdefault(key, value) != value:
            raise Refused("replay-conflict", "", )
        return "pass", "unsigned-public-request" if proof is None else "intact", "", value
