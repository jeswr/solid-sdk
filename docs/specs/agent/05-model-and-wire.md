<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
# The model and the wire

Draft 0.1, 13 November 2026. Normative.

Revised 14 December 2026, and 17 December 2026: the section "Reading a document" gives the
stages of reading and their error precedence, and how the remaining integrity checks follow
them (CORE-IN-2a); MW-13 says when each limit applies; MW-18 lists the structured documents,
and MW-18a gives the digest of content that is not one, with three test vectors; a public
request carries its context in the document; the `describe` example is rewritten in the
published message context. The draft number is unchanged, as for the other documents revised
on those dates.

Revised 24 December 2026: the table of IRI forms in MW-1a lists clauses and rules. The draft
number is unchanged.

Revised 28 December 2026: MW-13a gives the limits their numbers, MW-15a says when a proof may
leave its payload out, and the section "Layout on the wire" (MW-23 to MW-26) says how a message
holds its parts and its proofs. They write down what the reference implementation already does
and what a second reader of its messages had to learn from its code. It differs in four places.
Its inbound gate gives `malformed` for a document over a limit, it does not count unnamed nodes
when it reads under `jws`, it lets a deployment lower any limit, and it gives `malformed` for
an attached value with too many statements. A configuration published before that date is not
bound by them (CORE-L-15).

**Question: what, exactly, is a message made of, and does every part of the agent read it
the same way?**

## What this document fixes

Every other document here talks about messages, statements, mandates, terms and records.
This one says what those are as data. There is one model. It is published three ways, and
the three say the same thing:

- an **ontology**, which names each kind of thing and each property and says what it means;
- **shapes**, which say what a well-formed instance must contain;
- a **context**, which lets the same data be written as ordinary JSON.

A message on the wire is a JSON-LD document under that context. Inside an agent, what the
gates check is the graph that document denotes, never the parsed JSON. So the meaning of
what is checked is explicit at every point: at the wire, at each check of the inbound gate,
in what the core is handed, in what the core proposes, at each check of the outbound gate,
and in the record.

A developer needs none of the vocabulary of linked data to use it. A message looks like
JSON with short names. The context that gives those names their meaning is fixed, and a
tool may fold it out of sight.

## The model

- **MW-1. One namespace.** Terms this design defines are in `https://w3id.org/jeswr/awp#`
  (written `awp:`). The ontology, the shapes and the context are versioned together. A
  change to the meaning of a term is a new term or a new context version, never an edit.
- **MW-1a. New identifiers.** Identifiers minted from this draft on are under
  `https://answerableagents.org/ns/`: layers, profiles, configurations, versions of the
  specifications, and the concept schemes of MW-5a. New classes and properties are in
  `https://answerableagents.org/ns#` (written `ans:`). The terms already in
  `https://w3id.org/jeswr/awp#` keep their IRIs, because the message context, the reference
  implementation and its traces use them. Moving them under `https://answerableagents.org/`
  is planned and is not done in this draft. Until then the new concept schemes take the
  existing terms as their members and mint no second IRI for a value that has one. There
  is one exception. A configuration has a new IRI under `https://answerableagents.org/ns/`
  as well as the older identifier a message header carries, because the older identifier
  names a mechanism (`signed-ed25519`) and not the configuration the documents define
  (`baseline`). The description links the two with `ans:carriedAs` and does not say they
  are the same thing.

  | Kind of thing | Form of the IRI |
  |---|---|
  | A class or a property | `https://answerableagents.org/ns#<Term>` |
  | A concept scheme | `https://answerableagents.org/ns/<list>`, plural, such as `…/ns/reason-codes` |
  | A new concept | `https://answerableagents.org/ns/<list in the singular>/<identifier>`, such as `…/ns/method/measured`. A group of a scheme is `…/ns/<list>/<group>` |
  | A layer | `https://answerableagents.org/ns/layer/<layer>` |
  | A profile | `https://answerableagents.org/ns/profile/<layer>/<profile>` |
  | One version of a profile | The profile's IRI, then `/<version>` |
  | One version of a vocabulary | `https://answerableagents.org/ns/vocab/<list>/<version>` |
  | A parameter | `https://answerableagents.org/ns/parameter/<parameter>` |
  | A configuration | `https://answerableagents.org/ns/config/<configuration>/<version>` |
  | A version of a specification | `https://answerableagents.org/ns/spec/<document>/<version>` |
  | A numbered clause of a specification | `https://answerableagents.org/ns/clause/<clause>`, such as `…/ns/clause/CORE-C-2` |
  | A rule that states how a clause is decided | `https://answerableagents.org/ns/rule/<rule>`, such as `…/ns/rule/step-up` |

  Things that are described one at a time have an IRI with a path and no fragment, so that
  each can be fetched on its own. The last part of the path is always the identifier the
  documents and traces already use, so no identifier is renamed.
- **MW-2. Reuse before minting.** Where a published term means what is meant, it MUST be
  used, and a new term MUST NOT be defined beside it.

  | For | Published terms |
  |---|---|
  | A statement by a third party, and a mandate | W3C Verifiable Credentials 2.0 |
  | What a mandate permits, prohibits and requires; terms that travel with data; an offer and an agreement | ODRL 2.2 |
  | Who produced something and how; the record | PROV-O |
  | Purposes and legal bases | Data Privacy Vocabulary |
  | Prices, invoices and payment | schema.org |
  | A profile, what it is a profile of, and its resources | W3C Profiles Vocabulary (PROF) |
  | A closed list of named values and how its values relate | SKOS |

  Defined here, because nothing published covers them: the message and its kinds, the
  reference to an operation, the basis of a request, the kinds of assurance and what a
  proof binds (DER-13a), the checks, the outcomes and the reason codes.
- **MW-3. Every term can be shown to a person.** Each class, property and named individual
  has a label in plain words and a definition. Text put in front of a person (a question
  to the principal, an explanation of a refusal, a caption) MUST be built from labels and
  party names, and MUST NOT contain an identifier. The identifier stays available beside
  the text for a tool that wants it.
- **MW-4. Mappings claim no more than is true.** Where a term here is narrower than a
  published term, the ontology says narrower. It MUST NOT state equivalence that does not
  hold.
- **MW-5. Reason codes are terms.** Each reason code is a named individual with a label.
  Both domain profiles and layer profiles use this form when they add reason codes.
- **MW-5a. A closed list is a concept scheme.** A list of named values that this design
  defines is published as a SKOS concept scheme: each value is a `skos:Concept` with its
  string as `skos:notation`, a label and a definition, and values are related with
  `skos:broader`. The string on the wire does not change. A list that a published
  vocabulary already covers is not minted again (MW-2): its values are mapped with
  `skos:exactMatch`, `skos:closeMatch` or `skos:broadMatch`, whichever is true (MW-4). The
  section "The closed lists" says which is which. A scheme that is open to additions says
  what a receiver does with a value it does not know. An unknown value never widens what is
  permitted or established. A scheme has a version. A configuration names the versions it
  fixes (CORE-L-16), and a broader or narrower relation is read from those versions only.

## The context

- **MW-6. Short names, one meaning.** The context maps each short name used in a message
  to one term. It is protected: a document MUST NOT redefine a name.
- **MW-7. No default vocabulary.** The context sets no default vocabulary and no base. A
  name the context does not define has no meaning, and MW-11 makes it an error. This is
  deliberate. A processor that met an undefined name would otherwise drop it without a
  word, and the sender would have signed something the receiver never read.
- **MW-8. Typed values.** A value that is an identifier is typed as one. Times are
  `xsd:dateTime`. Amounts of money are decimals carried as strings, with a currency code,
  and are never binary floating point. A value from a closed list maps to a named
  individual.
- **MW-9. The context is carried, never implied.** A document on the wire MUST carry its
  `@context`, by identifier, inside what is signed. A public request (CORE-M-13) is not
  signed and carries its `@context` in the document itself. A tool that shows a message to a
  developer SHOULD fold the context away and show it on request. Nothing on the wire may
  rely on a context supplied by a header, a media type or an earlier message.

## Reading a document

A gate reads a document from another party, or from its own core, as MW-10 to MW-13
require. Those clauses are requirements, not steps, and they are not listed in the order
they apply. The table gives the stages of reading, what each depends on, and what a failure
at each stage reports.

| Stage | What is done | Depends on | Clause | Verdict `fail` with |
|---|---|---|---|---|
| 1 | Limit on the size of the octets received | Nothing | MW-13, CORE-E-12 | `bounds-exceeded` |
| 2 | Bounded parse of the syntax. Depth and the number of nodes are counted as the parser goes, and it stops at a limit | 1 | MW-13 | `malformed` for bad syntax or a repeated key; `bounds-exceeded` for a limit |
| 3 | Every context identifier is on the pinned list | 2 | MW-9, MW-10 | `malformed`, detail `context-not-accepted` |
| 4 | Every name is defined by the context in force where it stands | 3 | MW-11 | `malformed`, detail `undefined-term` |
| 5 | Under `jws`: the proof, over the bytes | 4 | MW-15, CORE-IN-1 | An integrity code, such as `bad-signature` or `unknown-key` |
| 6 | Conversion to a graph, and the limit on unnamed nodes, which is counted on the graph | 4, and 5 under `jws` | MW-12, MW-13 | `malformed`, detail `too-many-blank-nodes` |
| 7 | Under `data-integrity`: the proof, over the canonical graph | 6 | MW-16, CORE-IN-1 | An integrity code |
| 8 | The shape of the root for its kind | 6 | MW-12 | `malformed`, naming the shape and the property |

**Error precedence.** A reader MUST NOT run a stage before the stages it depends on have
passed. When a document would fail at more than one stage, the reader reports the failure
of the earliest stage in the table, and only that one. A reader MAY be built to notice a
later failure sooner, but it reports as if it had gone stage by stage. A document read
from the agent's own core (MW-14) has no proof yet, so stages 5 and 7 do not apply to it.
A public request (CORE-M-13) has no proof either. For it, stages 5 and 7 are replaced by
the checks of CORE-E-1a, in the order of precedence that clause gives, and stage 6 depends
on stage 4 alone. Every other stage applies unchanged: the limits, the pinned contexts,
the defined names and the shape of the root for its kind. A document with no proof that
is not a public request fails at stage 5 or 7 with `unsigned-not-allowed`.

The table covers reading. The other integrity checks of a message, its audience, its time
window and its replay key, come after the proof, in the order CORE-IN-2a of
[Answerable Decision Semantics](06-decision-semantics.md) gives: audience, then time
window, then replay key.

- **MW-10. Pinned contexts only.** The reader accepts a fixed list of contexts: this
  design's, Verifiable Credentials 2.0, Data Integrity, and the ODRL terms it uses. Each
  is a file the reader ships, checked against a digest written into the reader. Any other
  context identifier, any context written inline, and any other context inside a nested
  part is refused (`context-not-accepted`). A reader MUST NOT fetch a context.
- **MW-11. Strict names.** Before anything else is done with the document, every name in
  it MUST be either defined by the context in force at that point or a keyword of the
  format. Otherwise the document is refused (`undefined-term`).
- **MW-12. Shapes.** The document is converted to a graph, and the root is checked against
  the shape for its kind. A violation is refused, naming the shape and the property.
- **MW-13. Limits first.** The limit on size applies to the octets before any parsing. The
  limits on depth and on the number of nodes apply during parsing, which stops when one is
  reached. Nothing is converted to a graph, and no proof is checked, on a document that is
  over one of these limits. The number of unnamed nodes can only be counted on the graph,
  so that limit applies at conversion: a document with more than 64 unnamed nodes is refused
  (`too-many-blank-nodes`). What an agent creates SHOULD name every node.
- **MW-13a. The numbers.** A configuration states its limits. One that states none has these. A
  message over one of them is refused with the code shown.

  <!-- generated:limits from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
  | What is limited | Limit | Code |
  |---|---|---|
  | Octets of the signed document as received, attachments not counted (MW-26) | 65,536 | `bounds-exceeded` |
  | Depth. The document is level 1, and each value inside an object or an array is one level deeper, plain values included | 16 | `bounds-exceeded` |
  | Values in one document: every object, array and plain value | 5,000 | `bounds-exceeded` |
  | Length of one string or one name, in UTF-16 code units | 16,384 | `bounds-exceeded` |
  | Length of one array | 512 | `bounds-exceeded` |
  | Items of evidence in one message | 16 | `bounds-exceeded` |
  | Unnamed nodes in the graph (MW-13) | 64 | `malformed` |
  | Time from `createdAt` to `expiresAt`, which is more than zero | 24 hours | `lifetime-too-long` |
  | Allowance for a difference between clocks, on both ends of the time window | 5 minutes | `not-yet-valid` or `expired` |
  | Messages from one key in any 60 seconds (CORE-E-12) | 64 | `bounds-exceeded` |
  <!-- /generated:limits -->

  A receiver MAY set a lower limit on messages from one key. It SHOULD NOT set another of these
  lower without a configuration that says so, because a sender cannot know of it. The messages
  of a joint computation grow with the number of parties. This table does not cover them, and
  their limits are an open question.
- **MW-14. The core is another party.** An agent MUST NOT take an object from the core on
  trust (CORE-E-5). What the core proposes is tested as the action it would be. In an
  implementation that claims Answerable Decision Semantics, what a core produces is read by
  MW-10 to MW-13 like any document from outside (CORE-OUT-1, CORE-OUT-2).

## Canonical forms, digests and proofs

A digest always names one document: a message, a statement, a mandate, an offer, the
message an approval is bound to, an entry in the record. The authenticity profile of the
configuration says which canonical form the digest and the proof use. No other part of an
agent needs to know which is in use.

- **MW-15. Signed bytes** (`jws`, the baseline). The canonical form is the JSON
  Canonicalization Scheme over the document without its proof. A developer can check it
  with no linked-data tooling. Reading such a document as a graph is sound only because
  of MW-9 to MW-11: the context is inside the signed bytes, it is a pinned context, and
  every name is defined, so the signed bytes have exactly one meaning. A verifier MUST
  check the proof over the bytes first and convert after. A document that has been written
  out again in another form no longer verifies under this profile.
- **MW-15a. A proof without its payload.** Under version 0.2 of `jws`, the payload of the proof
  is the canonical form of the document without its proof, so the message holds the same
  content twice. A sender MAY leave the payload out, as appendix F of RFC 7515 describes: the
  middle part of the compact form is empty. It MUST do so when the message would otherwise be
  over a limit of MW-13a. A verifier MUST accept both forms. For the short one it puts the
  canonical form in place of the empty part and verifies the result, and the limits on string
  and message length apply to the message as received, not to that result. For the long one it
  MUST also check that the payload is the canonical form, octet for octet. A difference is
  `bad-signature`. Only the proof of a message may leave its payload out.
- **MW-16. Signed graph** (`data-integrity`). The canonical form is RDF Dataset
  Canonicalization 1.0 over the document's graph, and the proof is a Data Integrity proof.
  A document can be written out again in any form that keeps the graph, with names in any
  order, and still verifies. A statement issued this way is an ordinary Verifiable
  Credential, and this is the form a proof system takes as its input (DER-13).
- **MW-17. Proofs keep their own graph.** Under MW-16 the proof's options sit in a named
  graph of their own. A text form that cannot carry named graphs, such as Turtle, does not
  carry the whole signed document. A lossless copy uses TriG or N-Quads. Turtle MAY be used
  to show the content of a message to a person.
- **MW-18. One digest per profile, for structured documents.** Within a conversation, every
  digest of a structured document uses the canonical form of the conversation's
  authenticity profile. A structured document is any object that is carried or stored as a JSON-LD node under a
  pinned context. Those are: a message, a statement, a mandate, an offer, terms, an entry
  in the record, a grant of either kind (DA-11, DA-12), a consent (DA-14), a joint
  question and its parts (DA-9), a rule, a derivation record, a pointer and a receipt.
  The list is by type, and a type a later profile defines as such a node belongs to it.
  The term that carries a digest fixes its domain: where the term's value identifies an
  object of one of these types, the digest is over the canonical form, and MW-18a
  applies to every other digest. An approval is
  bound to the digest, in that form, of the exact message that would be sent (CORE-OUT-7).
- **MW-18a. Digests of content that is not a structured document.** The digest of an
  attachment, of a text or binary content part (UNS-1) or of any other payload that is not
  a structured document is SHA-256 over its exact octets, as sent or stored. It does not
  depend on the authenticity profile and no canonical form is applied. Text is hashed as
  the UTF-8 octets carried, with no change to line endings or to Unicode normalization
  form. The term that carries a digest fixes which kind it is: `awp:attachmentDigest` and
  the digest of a content part are over octets. Three vectors, written as `sha-256:` and
  lower-case hex:

  | Input | Octets (hex) | Digest |
  |---|---|---|
  | The text `A` as a content part | `41` | `sha-256:559aead08264d5795d3909718cdd05abd49572e84fe55590eef31a88a08fdffd` |
  | An empty content part | none | `sha-256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
  | For contrast, the canonical form under `jws` (JCS) of the JSON string `"A"`. A bare string is not a structured document. The row only shows that a canonical form differs from the octets of the text | `22 41 22` | `sha-256:798640599597df7a8daa32b1132f07850a68b5e71bd295650399a38074f52804` |

  The first and third rows differ, which is the point: the same letter has two digests,
  and the term says which is meant.

## Layout on the wire

- **MW-23. Nested or flat.** The root of the document is the message. Each part of it is
  written either nested, where it is used, or once in the root's `@included` list, with only
  its `id` where it is used. Both forms give the same graph, and a reader MUST accept both. The
  flat form keeps a deep document within the limit on depth. Under `jws` the proof covers the
  form that was sent (MW-15).
- **MW-24. A statement and its signed form.** An entry of `evidence` is an `EvidenceItem` with
  a `role`, a `format` and a `position`. Its `embeddedCredential` names a
  `VerifiableCredential` node, which shows what the statement says: its issuer, its times and
  its subject. The node's `proofGraph` names a graph that holds one `CompactJwsProof`, whose
  `jws` is the statement as its issuer signed it. The signed form is the statement. The node
  beside it is there to be read, and a receiver MUST check that it says what the signed form
  says. If it differs, the message is refused with `evidence-invalid`. The reference
  implementation builds the node from the signed form by a fixed rule, identifiers included,
  and compares the two exactly. That rule is not written down yet. This clause covers a
  statement whose signed form is one compact JWS. The layout of other formats is an open
  question.
- **MW-25. Proofs name a key and a type.** Under version 0.2 of `jws`, the header of a compact
  JWS has exactly three members: `alg`, `kid`, which is the thumbprint of the key (RFC 7638),
  and `typ`. In a Data Integrity proof, `verificationMethod` is `urn:awp:key:` followed by the
  same thumbprint. The `typ` says what was signed, and a verifier MUST refuse a value other
  than the one it expects, so that a signature made for one kind of thing is never accepted for
  another.

  <!-- generated:signature-types from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
  | What is signed | `typ` |
  |---|---|
  | A message | `awp-jsonld+jws` |
  | A statement by a third party | `awp-statement+jws` |
  | A mandate | `awp-mandate+jws` |
  | An approval statement | `awp-approval+jws` |
  | A representation statement | `awp-representation+jws` |
  | A principal's instruction to their own agent | `awp-principal-instruction+jws` |
  <!-- /generated:signature-types -->

  A profile that adds a signed statement of its own names its `typ`. A statement in a format
  defined elsewhere, such as an OpenID Federation entity statement, keeps the header of that
  format.
- **MW-26. Attachments.** A large value MAY travel beside the document. Where the value would
  stand, the document has a node of the type `Attachment` with `attachmentDigest` (MW-18a),
  `byteLength` and `mediaType`, and with `attachmentDatatype` when the value is a literal. A
  `jws` in MW-24 can be such a node. The proof covers the node, and so the digest. The receiver
  MUST check the length and the digest before it uses the octets, and refuses a mismatch with
  `malformed`. One attachment is at most 2 MiB. The attachments of one message are at most 32,
  and together with the document at most 8 MiB. An attached value that holds statements has at
  most 32,768 quads, and values inside it nest at most 32 deep. A message over one of these
  limits is refused with `bounds-exceeded`. The reference implementation puts a value over
  8,192 octets in an attachment.

## Inside an agent

The clauses in this section, MW-19 to MW-22, describe the inside of an agent. They apply to
an implementation that claims Answerable Decision Semantics. Another party cannot observe
them. Any other engine owes the result they protect: what it decides, and the reason it
gives, do not depend on how a message was laid out as bytes.

- **MW-19. Checks read the graph.** This clause applies to an implementation that claims
  Answerable Decision Semantics. Every check of both gates, and every mechanism a check
  calls, reads through typed access to the graph: the message, the statements it carries,
  the mandate's rules, the terms. A check MUST NOT read a parsed JSON object, and MUST NOT
  build a statement by joining strings. For any other engine the result is what counts: its
  decisions are the ones the graph supports, however the JSON was laid out.
- **MW-20. One reader, one writer.** Bytes become a graph in one place and a graph becomes
  bytes in one place. Everything else in the agent handles graphs.
- **MW-21. What is stored is the graph.** The agent's memory, its policies and its record
  hold messages, statements, mandates and terms as graphs, with the digest under which
  each was admitted.
- **MW-22. Representation changes nothing.** Moving a decision from one representation to
  another MUST NOT change the decision, the reason, or the order of the checks. An
  implementation that changes representation SHOULD keep the sequence of verdicts from
  before and compare.

## The closed lists

Every list of named values in these documents, and how it is published. "Scheme" means a
SKOS concept scheme in
[`answerable-registries.ttl`](../../../packages/agent-reference/vocab/answerable-registries.ttl)
or
[`answerable-profiles.ttl`](../../../packages/agent-reference/vocab/answerable-profiles.ttl).
The members of a scheme are the existing `awp:` terms where they exist.

| List | Where it is defined | Published as | Open to additions |
|---|---|---|---|
| Reason codes | Answerable Core, section 9 | Scheme `…/ns/reason-codes`, groups as top concepts. Codes added by profiles: `…/ns/reason-codes/reference` | Yes, narrower than a registry concept. On the wire only a code the context lists is sent. An unknown code is read through its known broader concepts and never as a pass (CORE-X-2 to CORE-X-3) |
| Results of a question | Answerable Core, section 5.3 | Scheme `…/ns/results` | No |
| Verdicts | Answerable Decision Semantics, section 5.1 | Scheme `…/ns/verdicts`, each narrower than one result | No. Another engine defines its own verdicts, narrower than the results |
| Outcomes | Answerable Core, section 5.3 | Scheme `…/ns/outcomes` | No |
| Kinds of message | Answerable Core, section 4.2 | Scheme `…/ns/message-kinds` | Yes, by a domain profile. An unknown kind is `unsupported-kind`; there is no fallback |
| Checks and trace check identifiers | Answerable Decision Semantics; the reference architecture | Scheme `…/ns/checks`: inbound, outbound, settlement | No |
| Layers | Answerable Core, section 8.1 | Scheme `…/ns/layers`; settlement is narrower than commitments | No |
| Profiles | The layer documents | `prof:Profile` descriptions (CORE-L-14). Not a scheme: a profile is a specification, not a value | Yes, by registration (CORE-L-5) |
| Profile status | The profile tables | Scheme `…/ns/profile-statuses` | No |
| Configurations | The baseline document; the conformance document | Descriptions in RDF (CORE-L-16) | Yes |
| Ways of assuring a derived statement | Derived data, section 5 | Scheme `…/ns/assurances` | No |
| Methods of production | Reliance, `precedence-rules` | Scheme `…/ns/methods`, each with its PROV-O reading | Yes, by a domain profile, narrower than a listed method. An unknown method is never accepted (RL-9) |
| Provenance terms | Derived data (DER-8); reliance | PROV-O, reused as it is. No scheme | Not ours to extend |
| Actions in terms of use | Usage control, `odrl-rules` | ODRL 2.2 actions, reused. Scheme `…/ns/uses` holds our names and the mapping, with ODRL's hierarchy. The collection `…/ns/uses/explicit` marks `share` | Yes, narrower than a listed action. Prohibitions follow the hierarchy; a permission never reaches sharing by inheritance (UC-10) |
| Constraints and duties in terms of use | Usage control, `odrl-rules` | ODRL 2.2 left operands and actions, reused as they are. No scheme | By a usage control profile |
| Purposes | Usage control; each domain profile | Scheme `…/ns/purposes`, mapped to the Data Privacy Vocabulary. A domain profile adds its own scheme, such as `…/ns/purposes/mortgage` | Yes, narrower than a listed purpose. A prohibition on any broader purpose applies (UC-11) |
| How content is conveyed: by value, by reference (Answerable Core, section 4.3) | Answerable Core, section 4.3 | Not a list of its own. Each form is a data access profile (`by-value`, `by-reference-solid`), so it has a profile IRI | By registering a data access profile |
| The basis of a request (`agreement`, `public`, `represented`, `grant`, `invocation`) | The message model | Left as named individuals of the class `awp:BasisKind` in the ontology, with a label and a definition each. The message shape closes the list. No value is broader than another, so a scheme would add nothing | No. A new basis is a new context version |
| Roles of evidence, kinds of grant, what a proof binds, conclusions about an effect | The message model; derived data (DER-13a) | Left as named individuals of `awp:EvidenceRole`, `awp:GrantKind`, `awp:ProofBinding` and `awp:OutcomeConclusion`, for the same reason | No |
| Kinds of claim, rules and operations | Each domain profile | Left to the domain profile's own vocabulary (SM-1). They are content, and the shared meaning layer already governs them | By the domain profile |
| Approval levels | Delegated authority, `mandate-signed` | Left as a list of three in the profile. Its order is not a broader and narrower relation, and lining it up with national schemes is an open question there | No |
| Maturity of what a profile builds on | The profile tables | Left as prose. The cells combine several standards and are not used by any check | |
| Parts of an agent and kinds of trace event | Conformance, section 1 | Left as strings of the trace format. They describe the reference architecture, which is not normative | No |
| Detail codes of a reading failure (`context-not-accepted`, `undefined-term`, `too-many-blank-nodes`) | MW-10 to MW-13 | Left as detail strings. On the wire all three are the reason code `malformed` | No |

## What a developer sees

A `describe` message, as a tool would show it with the context folded away. The proof value
is cut short. Nothing else is left out.

```json
{
  "id": "urn:uuid:5d0c0000-0000-4000-8000-000000000002",
  "type": ["Message", "Describe"],
  "profile": "https://w3id.org/jeswr/awp/profile/pilot/0.1",
  "configuration": "https://w3id.org/jeswr/awp#config/signed-ed25519/0.1",
  "kind": "describe",
  "conversation": "urn:uuid:91aa0000-0000-4000-8000-000000000001",
  "from": {
    "id": "urn:uuid:5d0c0000-0000-4000-8000-00000000000a",
    "type": "ParticipantRef",
    "actor": "https://agents.hostco.example/sam#agent",
    "onBehalfOf": "https://sam.example/#me",
    "operator": "https://agents.hostco.example/#org"
  },
  "to": {
    "id": "urn:uuid:5d0c0000-0000-4000-8000-00000000000b",
    "type": "AudienceRef",
    "actor": "https://northbank.example/agents/intake#agent",
    "party": "https://northbank.example/#org"
  },
  "createdAt": "2026-11-13T09:00:00.000Z",
  "expiresAt": "2026-11-13T15:00:00.000Z",
  "body": {
    "id": "urn:uuid:5d0c0000-0000-4000-8000-00000000000c",
    "type": "DescribeBody"
  },
  "proof": { "type": "JwsProof", "jws": "eyJ…" }
}
```

On the wire the same document begins with its context, which is one line:

```json
{ "@context": "https://w3id.org/jeswr/awp/context/v1", "id": "urn:uuid:5d0c0000-…", … }
```

The same content as a graph, which is what the gates check. This is the graph the pinned
context gives for the document above without its proof, triple for triple. Under `jws` the
proof is over the bytes and is not part of the graph (MW-15).

```turtle
@prefix awp:  <https://w3id.org/jeswr/awp#> .
@prefix prov: <http://www.w3.org/ns/prov#> .
@prefix xsd:  <http://www.w3.org/2001/XMLSchema#> .

<urn:uuid:5d0c0000-0000-4000-8000-000000000002> a awp:Message, awp:Describe ;
    awp:profile <https://w3id.org/jeswr/awp/profile/pilot/0.1> ;
    awp:configuration <https://w3id.org/jeswr/awp#config/signed-ed25519/0.1> ;
    awp:kind <https://w3id.org/jeswr/awp#kind/describe> ;
    awp:conversation <urn:uuid:91aa0000-0000-4000-8000-000000000001> ;
    awp:from <urn:uuid:5d0c0000-0000-4000-8000-00000000000a> ;
    awp:to <urn:uuid:5d0c0000-0000-4000-8000-00000000000b> ;
    awp:createdAt "2026-11-13T09:00:00.000Z"^^xsd:dateTime ;
    awp:expiresAt "2026-11-13T15:00:00.000Z"^^xsd:dateTime ;
    awp:body <urn:uuid:5d0c0000-0000-4000-8000-00000000000c> .

<urn:uuid:5d0c0000-0000-4000-8000-00000000000a> a awp:ParticipantRef ;
    awp:actor <https://agents.hostco.example/sam#agent> ;
    prov:actedOnBehalfOf <https://sam.example/#me> ;
    awp:operator <https://agents.hostco.example/#org> .

<urn:uuid:5d0c0000-0000-4000-8000-00000000000b> a awp:AudienceRef ;
    awp:actor <https://northbank.example/agents/intake#agent> ;
    awp:party <https://northbank.example/#org> .

<urn:uuid:5d0c0000-0000-4000-8000-00000000000c> a awp:DescribeBody .
```

A `describe` asks a party to describe itself, so its body is empty. The sender and the
audience are nodes of their own, each naming the agent and the party, and the purpose of a
conversation is carried by the message that opens the operation, not by the `describe`.

## Which checks draw on it

All of them. This document adds no check of its own beyond reading (MW-10 to MW-13),
which is the first part of the inbound integrity check and of the outbound gate's reading
of a proposal.

## Open questions

- **An implied context.** A context bound by the signed configuration identifier, and so
  left out of each message, would save one line and add a way for two parties to disagree
  about meaning. This draft does not allow it.
- **Full ODRL context.** The reader pins the ODRL terms the design uses, not the whole
  published context. A statement that uses other ODRL terms is refused under MW-11.
- **The issuer's terms on an item that is passed on.** A later version of the message format
  carries them, signed by the issuer, beside the terms the sender attaches. How they are laid
  out is not written yet ([usage control](17-usage-control.md)).
- **Limits for a joint computation.** The reference implementation lets these messages grow
  with the roster. The numbers belong in `aggregate-mpc` and are not written there yet.
- **The rules behind two forms on the wire.** The rule that builds the readable node of a
  statement from its signed form (MW-24), and the form in which attachments travel beside a
  document and hold structured values (MW-26).
- **Other formats of evidence.** MW-24 does not cover evidence that wraps several signed parts,
  such as a selective disclosure or a chain of mandates.
- **Compact binary forms.** CBOR-LD would shorten messages for constrained transports. Not
  specified.
