<!-- AUTHORED-BY Claude Opus 5.5 -->
# The ideal architecture

Draft 0.1, 2 December 2026. Informative. This document records where the architecture we
would choose with a free hand differs from what the reference implementation and the
baseline do today, and why the built version made the other choice.

The rest of this specification describes what is built and what a conforming agent must
do. This document does not add requirements. Each entry names the built choice, the ideal
choice, what the gap costs, and what closing it would take.

## 1. Sign the graph, not the bytes

**Built.** The baseline authenticity profile is `jws` (MW-15). A message, a statement or a
mandate is a JSON-LD document, canonicalized with the JSON Canonicalization Scheme and
signed as a compact JWS. The signature covers the bytes of one JSON object. Reading those
bytes as a graph is sound only because MW-9 to MW-11 fix the context inside the signed
bytes, so the bytes have exactly one meaning.

**Ideal.** Every signature covers the RDF dataset itself: the document's graph is
canonicalized with RDF Dataset Canonicalization 1.0 and signed with a Data Integrity proof
(MW-16), so every signed statement is an ordinary Verifiable Credential. The signature then
belongs to the meaning, not to one way of writing it down. A receiver can store, merge,
query and re-serialize what it was sent, in JSON-LD, TriG or N-Quads, with names in any
order, and the proof still verifies. The same canonical dataset is what a proof system
takes as its input (DER-13), so a derived answer and its sources are signed in one form.

**What is built toward it.** The reference implementation already has the ideal profile in an
alternative configuration, `authenticity-data-integrity`, using the `eddsa-rdfc-2022`
cryptosuite. Eleven of the recorded runs use it, including one where the receiver reorders
the graph before verifying (`mortgage-main--graph-reordered`). Two things keep it from
being the baseline. Statements embedded in a message keep their issuers' original JWS
signatures even under this profile. And a developer can check a JWS with ordinary JSON
tooling, while a Data Integrity proof needs RDF canonicalization, which fewer stacks ship
today.

**What closing the gap takes.** Make `data-integrity` the baseline profile, have issuers sign
statements as Data Integrity credentials, and keep `jws` as the profile for parties without
linked-data tooling. MW-18 already gives every digest of a structured document in one
conversation the canonical form of that conversation's profile. Attachments and other
content that is not a structured document are hashed over their octets under MW-18a, and
would stay so.
