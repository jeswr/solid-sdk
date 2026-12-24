# AUTHORED-BY Claude Opus 5.6
"""Reading a document: the stages of "The model and the wire" (MW-9 to MW-13).

Written from docs/specs/agent/05-model-and-wire.md. The JSON-LD, RDF and SHACL work is done by
off-the-shelf Python libraries (PyLD, rdflib, pySHACL). None of it shares code with the
reference implementation.
"""

import json
import logging
import re
import warnings
from pathlib import Path

import pyshacl
import rdflib
from pyld import canon, jsonld
from pyshacl.errors import ShapeRecursionWarning
from rdflib.namespace import RDF

warnings.filterwarnings("ignore", category=ShapeRecursionWarning)
logging.getLogger("rdflib.term").setLevel(logging.ERROR)  # it logs each time it cannot read; those are refused here

AWP = rdflib.Namespace("https://w3id.org/jeswr/awp#")
SECURITY_PROOF = "https://w3id.org/security#proof"
MESSAGE_CONTEXT = "https://w3id.org/jeswr/awp/context/v1"

MAX_UNNAMED_NODES = 64  # MW-13
# MW-13 and CORE-E-12 require these limits and give no number. The numbers are this program's own.
MAX_OCTETS = 4 * 1024 * 1024
MAX_DEPTH = 100
MAX_NODES = 10_000
MAX_CANONICAL_WORK = 5_000  # RDF Dataset Canonicalization asks for a bound on repeated blank-node hashing

# MW-11 allows "a keyword of the format". These are the JSON-LD 1.1 keywords a document body can use.
KEYWORDS = {"@context", "@id", "@type", "@value", "@graph", "@included", "@language", "@direction",
            "@list", "@set", "@index", "@reverse", "@nest"}

VOCAB = Path(__file__).resolve().parents[2] / "vocab"
PINNED = {
    MESSAGE_CONTEXT: "v1.jsonld",
    "https://www.w3.org/ns/credentials/v2": "credentials-v2.json",
    "https://w3id.org/security/data-integrity/v2": "data-integrity-v2.json",
    "https://w3id.org/jeswr/awp/context/odrl/v1": "odrl-v1.jsonld",
}


class Refused(Exception):
    """A verdict of `fail`, with a reason code of Answerable Core, section 9."""

    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}")
        self.reason, self.detail = reason, str(detail)[:300]


def _load(url, _options=None):
    if url not in PINNED:
        raise Refused("malformed", "context-not-accepted")
    document = json.loads((VOCAB / "context" / PINNED[url]).read_text())
    return {"contentType": "application/ld+json", "contextUrl": None, "documentUrl": url, "document": document}


jsonld.set_document_loader(_load)

_TOKEN = re.compile(r'"(?:[^"\\]++|\\.)*+"?|[\[{]|[\]}]', re.DOTALL)


def _bounds(text):
    """Depth and number of objects, counted on the text before anything is built from it (MW-13)."""
    depth = objects = 0
    for match in _TOKEN.finditer(text):
        token = match[0]
        if token in ("{", "["):
            depth += 1
            objects += token == "{"
            if depth > MAX_DEPTH or objects > MAX_NODES:
                raise Refused("bounds-exceeded", "depth" if depth > MAX_DEPTH else "nodes")
        elif token in ("}", "]"):
            depth -= 1


def _no_repeats(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise Refused("malformed", f"repeated key {key}")
        out[key] = value
    return out


def _not_json(text):
    raise Refused("malformed", f"{text} is not JSON")


def _number(kind):
    def read(text):
        if float(text) in (float("inf"), float("-inf")):  # RFC 8785 has no form for it
            raise Refused("malformed", "a number outside the range of a double")
        return kind(text)
    return read


def parse(text):
    """Stages 1 and 2. Also used for the payload of a signed statement."""
    try:
        octets = text.encode() if isinstance(text, str) else bytes(text)
        if len(octets) > MAX_OCTETS:
            raise Refused("bounds-exceeded", "octets")
        text = octets.decode()
        _bounds(text)
        document = json.loads(text, object_pairs_hook=_no_repeats, parse_constant=_not_json,
                              parse_int=_number(int), parse_float=_number(float))
    except (ValueError, RecursionError) as error:
        raise Refused("malformed", error) from error
    if not isinstance(document, dict):
        raise Refused("malformed", "not an object")
    return document


def check_names(document):
    """Stage 3, and the part of stage 4 that a JSON-LD library does not do.

    MW-10: only pinned context identifiers, never one written inline. MW-11: a name is defined by the
    context in force or is a keyword. JSON-LD would also take a full or a shortened IRI as a name;
    neither is defined by a context, so both are refused.
    """
    if "@context" not in document:
        raise Refused("malformed", "context-not-accepted")
    pending = [document]
    while pending:
        value = pending.pop()
        if isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, dict):
            for name, inner in value.items():
                if name == "@context":
                    if not all(isinstance(c, str) and c in PINNED for c in (inner if isinstance(inner, list) else [inner])):
                        raise Refused("malformed", "context-not-accepted")
                elif ":" in name or name.startswith("@") and name not in KEYWORDS:
                    raise Refused("malformed", f"undefined-term {name}")
                else:
                    pending.append(inner)


# MW-7 sets no base, so a relative identifier or type means nothing. PyLD always has one: given none, it
# uses http://example.org/base/. This one gives every relative reference a scheme that marks it.
MARK = "relative-reference:"
BASE = {"base": MARK + "//none/"}
_ABSOLUTE = re.compile(r'(?:[A-Za-z][A-Za-z0-9+.-]*|_):[^\s<>"{}|\\^`]*')


def _absolute(value):
    pending = [value]
    while pending:
        value = pending.pop()
        if isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, dict):
            for name, inner in value.items():
                if name == "@id" or name == "@type":
                    for iri in inner if isinstance(inner, list) else [inner]:
                        if not _ABSOLUTE.fullmatch(iri) or iri.startswith(MARK):
                            raise Refused("malformed", f"undefined-term {iri}")
                elif name != "@value":
                    pending.append(inner)


def expand(document):
    """Stage 4. A name the context in force does not define is an error, never dropped (MW-11)."""
    dropped = []
    try:
        expanded = jsonld.expand(document, dict(BASE), on_property_dropped=dropped.append)
    except jsonld.JsonLdError as error:
        raise Refused("malformed", f"undefined-term ({error.code})") from error
    if dropped:
        raise Refused("malformed", f"undefined-term {sorted(set(map(str, dropped)))}")
    if len(expanded) != 1 or "@id" not in expanded[0]:
        raise Refused("malformed", "not one named root")
    _absolute(expanded)
    return expanded


class _Canonicalizer(canon.URDNA2015):
    work = 0

    def hash_n_degree_quads(self, *arguments):
        self.work += 1
        if self.work > MAX_CANONICAL_WORK:
            raise Refused("bounds-exceeded", "canonicalization")
        return super().hash_n_degree_quads(*arguments)


def canonical_graph(document):
    """RDF Dataset Canonicalization 1.0 (MW-16)."""
    return _Canonicalizer().main(jsonld.to_rdf(document, dict(BASE)), {"format": "application/n-quads"}).encode()


class Document:
    """Stage 6: the graph a document denotes without its proof (MW-15, MW-17), and typed access to it.

    Every value is read from the graph (MW-19), so two spellings of one node, or one name given in
    two places, cannot say two things.
    """

    def __init__(self, expanded):
        root = {k: v for k, v in expanded[0].items() if k != SECURITY_PROOF}
        self.dataset = rdflib.Dataset(default_union=False)
        # A time or a number is compared as it was written. pySHACL turns this back on whenever it has run.
        rdflib.NORMALIZE_LITERALS = False
        self.dataset.parse(data=jsonld.to_rdf([root], {"format": "application/n-quads"}), format="nquads")
        unnamed = {t for quad in self.dataset.quads() for t in quad if isinstance(t, rdflib.BNode)}
        if len(unnamed) > MAX_UNNAMED_NODES:
            raise Refused("malformed", "too-many-blank-nodes")
        self.graph = rdflib.Graph()
        for triple in self.dataset.default_graph:
            self.graph.add(triple)
        self.root = rdflib.URIRef(root["@id"])

    def one(self, node, name, graph=None):
        """The value of a property that has at most one."""
        if node is None:
            return None
        values = set((self.graph if graph is None else graph).objects(node, name))
        if len(values) > 1:
            raise Refused("malformed", f"more than one {name}")
        return values.pop() if values else None

    def iri(self, node, name):
        value = self.one(node, name)
        if value is not None and not isinstance(value, rdflib.URIRef):
            raise Refused("malformed", f"{name} is not an identifier")
        return None if value is None else str(value)

    def proof_graph(self, name):
        return self.dataset.graph(name)

    def check_shape(self):
        """Stage 8. The root is a message of its kind, and it and every part of it meet the published shapes.

        pySHACL is given no focus nodes: with them, it treats every nested node that is not on the
        list as conforming.
        """
        kind = str(self.one(self.root, AWP.kind))
        wanted = {AWP.Message, AWP[kind.removeprefix(str(AWP) + "kind/").capitalize()]}
        if not wanted <= set(self.graph.objects(self.root, RDF.type)):
            raise Refused("malformed", f"the root is not typed as a message of kind {kind}")
        conforms, _, text = pyshacl.validate(self.graph, shacl_graph=_shapes(), advanced=False)
        if not conforms:
            raise Refused("malformed", " ".join(text.split()))


_SHAPES = None


def _shapes():
    global _SHAPES
    if _SHAPES is None:
        _SHAPES = rdflib.Graph().parse(VOCAB / "answerable.shacl.ttl")
    return _SHAPES
