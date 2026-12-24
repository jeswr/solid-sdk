# AUTHORED-BY Claude Opus 5.6
"""Reading a document: stages 1 to 4, 6 and 8 of "The model and the wire" (MW-9 to MW-13).

Written from docs/specs/agent/05-model-and-wire.md. The JSON-LD, RDF and SHACL work is done by
off-the-shelf Python libraries (PyLD, rdflib, pySHACL). None of it shares code with the
reference implementation.
"""

import json
from pathlib import Path

import pyshacl
import rdflib
from pyld import jsonld

AWP = "https://w3id.org/jeswr/awp#"
MESSAGE_CONTEXT = "https://w3id.org/jeswr/awp/context/v1"
MAX_UNNAMED_NODES = 64  # MW-13: the only limit the specifications give a number for

VOCAB = Path(__file__).resolve().parents[2] / "packages/agent-reference/vocab"
PINNED = {
    MESSAGE_CONTEXT: "v1.jsonld",
    "https://www.w3.org/ns/credentials/v2": "credentials-v2.json",
    "https://w3id.org/security/data-integrity/v2": "data-integrity-v2.json",
    "https://w3id.org/jeswr/awp/context/odrl/v1": "odrl-v1.jsonld",
}


class ReadingError(Exception):
    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}")
        self.reason, self.detail = reason, detail


def _load(url, _options=None):
    if url not in PINNED:
        raise ReadingError("malformed", "context-not-accepted")
    document = json.loads((VOCAB / "context" / PINNED[url]).read_text())
    return {"contentType": "application/ld+json", "contextUrl": None, "documentUrl": url, "document": document}


jsonld.set_document_loader(_load)


def _no_repeats(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise ReadingError("malformed", f"repeated key {key}")
        out[key] = value
    return out


def _not_json(text):
    raise ReadingError("malformed", f"{text} is not JSON")


def parse(text, max_octets=None):
    """Stages 1 and 2."""
    if max_octets is not None and len(text.encode()) > max_octets:
        raise ReadingError("bounds-exceeded", "octets")
    try:
        document = json.loads(text, object_pairs_hook=_no_repeats, parse_constant=_not_json)
    except json.JSONDecodeError as error:
        raise ReadingError("malformed", str(error)) from error
    if not isinstance(document, dict):
        raise ReadingError("malformed", "not an object")
    return document


def check_contexts(document):
    """Stage 3. Only pinned identifiers, never inline, never a new one inside a nested part."""

    def walk(value, root):
        if isinstance(value, dict):
            if "@context" in value:
                contexts = value["@context"] if isinstance(value["@context"], list) else [value["@context"]]
                if not all(isinstance(c, str) and c in PINNED for c in contexts):
                    raise ReadingError("malformed", "context-not-accepted")
            elif root:
                raise ReadingError("malformed", "context-not-accepted")
            for inner in value.values():
                walk(inner, False)
        elif isinstance(value, list):
            for inner in value:
                walk(inner, False)

    walk(document, True)


def expand(document):
    """Stage 4. A name the context in force does not define is an error, never dropped."""
    dropped = []
    try:
        expanded = jsonld.expand(document, {"base": ""}, on_property_dropped=dropped.append)
    except jsonld.JsonLdError as error:
        raise ReadingError("malformed", f"undefined-term ({error.code})") from error
    if dropped:
        raise ReadingError("malformed", f"undefined-term {sorted(set(map(str, dropped)))}")
    return expanded


def graph(expanded):
    """Stage 6."""
    quads = jsonld.to_rdf(expanded, {"format": "application/n-quads"})
    dataset = rdflib.Dataset(default_union=False)
    dataset.parse(data=quads, format="nquads")
    unnamed = {t for q in dataset.quads() for t in q[:3] if isinstance(t, rdflib.BNode)}
    if len(unnamed) > MAX_UNNAMED_NODES:
        raise ReadingError("malformed", "too-many-blank-nodes")
    return dataset


_SHAPES = None


def shapes():
    global _SHAPES
    if _SHAPES is None:
        _SHAPES = rdflib.Graph().parse(VOCAB / "answerable.shacl.ttl")
    return _SHAPES


def check_shape(dataset, root, body=None):
    """Stage 8. The root (and the body it carries) against the published shapes."""
    default = rdflib.Graph()
    for triple in dataset.default_graph:
        default.add(triple)
    focus = [n for n in (root, body) if n]
    conforms, _, text = pyshacl.validate(default, shacl_graph=shapes(), focus_nodes=focus, advanced=False)
    if not conforms:
        raise ReadingError("malformed", text)
