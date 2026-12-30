<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-5 -->

# @jeswr/solid-vc

Build, sign, and verify W3C Verifiable Credentials 2.0 as queryable JSON-LD and RDF.

The package includes EdDSA and ECDSA Data Integrity suites over RDFC-1.0, plus a proof-suite seam
for other cryptosuites.

> Experimental and security-critical. Verification must stay fail-closed and use trusted key
> resolution.

Phase 1 keeps authorization builders and their inline JSON-LD context on the legacy
`https://w3id.org/jeswr/solid-vc#` wire format. Canonical emission is deferred to phase 2
because deployed verifiers pinned to earlier packages reject canonical credentials.
Readers accept `https://jeswr.org/ns/solid-vc#`, legacy and mixed authorization graphs;
conflicting singleton claims and differing action alias sets are rejected. Authorization
readers require one RDF subject and reject malformed aliases. Existing signed payloads, historical bare
type/claim expansion, W3C context URLs and cryptosuite identifiers remain unchanged.

Use absolute predicate IRIs for custom subject claims shared between RDF and JSON-LD.
For example, `"https://schema.org/name": "Rowan"` identifies the same predicate in both.
The bare key `name` expands to `https://w3id.org/jeswr/solid-vc#name` in the historical RDF
projection and to `https://schema.org/name` in the VC 2.0 JSON-LD context.
Explicit input IRIs are preserved; rebasing signed data requires a new proof.

New proofs encode `cryptosuite` as `sec:cryptosuiteString`. Both bundled suites also
verify the historical `xsd:string` proof configuration used by earlier releases.
The compatibility path verifies the same claims and complete proof options with the
same key; issuer, proof purpose, validity, and status checks still apply. Retained
public-key fixtures in `test/fixtures/origin-main-credentials.json` cover both suites.

## Install

```sh
npm install github:jeswr/solid-vc#main
```

Requires Node.js 24 or newer, or a browser with WebCrypto in a secure context. Hashing
and random identifiers use `globalThis.crypto`; status-list compression requires the web-standard
`CompressionStream("gzip")` and `DecompressionStream("gzip")` APIs. Decoding keeps strict
base64url validation and the 16KB minimum, validates GZIP integrity, and cancels the stream
as soon as its expansion exceeds `maxDecodedBytes` (16 MiB by default).
The public entry bundles with esbuild's `platform: "browser"` without Node builtins.
Browser WebID/status resolution requires an injected fetch; the DNS-pinned Node default
is disabled by the package's browser mapping. Non-extractable P-256 private keys can be
passed directly in a `KeyPair` to `DataIntegritySuite("ecdsa-rdfc-2019")` without export.

Status-list compression is asynchronous. Await `encodeStatusList`, `decodeStatusList`,
`buildBitstringStatusListCredential`, `statusListBitsOf`, `withStatusBit`, and `readStatusBit`.
For example, `const bits = await decodeStatusList(await encodeStatusList(createStatusBitstring()))`.
Concatenated GZIP members and trailing bytes are rejected by the platform decoder.

`statusListCredentialToTurtle(vc)` serializes a single-proof status-list credential as
`application/trig`, preserving its named Data Integrity proof graph. Its structural inverse,
`parseStatusListCredential(document)`, rejects ambiguous or lossy graphs and returns the
credential or `undefined`; always verify the result before trusting its bits.
`createBitstringStatusResolver` accepts this RDF transport alongside existing JSON/JSON-LD,
including lists signed by a non-extractable P-256 owner key with `ecdsa-rdfc-2019`.
Status signature, issuer-control, URL, validity and decoded-size checks apply to both formats.

The bundle inlines `@jeswr/fetch-rdf`. Its `jsonld-context-parser` and
`canonicalize` runtime dependencies stay external and are installed by the package manager.

## Minimal usage

```ts
import {
  generateKeyPairForSuite,
  issueAgentAuthorization,
  verifyCredential,
} from "@jeswr/solid-vc";

const key = await generateKeyPairForSuite(
  "https://alice.example/profile/card#me#key-1",
  "Ed25519",
);

const credential = await issueAgentAuthorization(
  {
    principal: "https://alice.example/profile/card#me",
    agent: "https://bob.example/agent#card",
    action: "http://www.w3.org/ns/auth/acl#Read",
    target: "https://alice.example/private/notes/",
    policy: "https://alice.example/policies/notes.ttl#policy",
    validUntil: "2027-01-01T00:00:00.000Z",
  },
  key,
);

const result = await verifyCredential(credential, {
  resolveKey: (id) => (id === key.verificationMethod ? key.publicKey : undefined),
  trustedIssuers: ["https://alice.example/profile/card#me"],
});
```

Check `result.verified` and `result.errors`; verification failures are structured and never a
generic boolean with no explanation. Neither function throws on what a credential contains.

### What verification requires

- **Everything the credential says was signed.** A proof covers the RDF a credential lowers to, so
  `verifyCredential` returns `MALFORMED` for any member that leaves no trace there: a top-level,
  status, related-resource or proof member the data model here does not have (`@context` aside), a
  `null` or an empty list anywhere in a subject, a type or `id` that is not an IRI, and status
  entries or related resources that share an `id`. `issue` leaves `null` and empty lists out of the
  credential it returns and throws on the rest, as does `countersign`. Code that
  rebuilds a credential from RDF gets the same form from `withoutEmptyMembers`. A custom suite that signs
  more proof members lists them in `ProofSuite.signedMembers`.
- **Dates are `xsd:dateTime`.** Any other `validFrom` or `validUntil`, or an invalid `now`, is
  `MALFORMED`, and `issue` throws. A date alone (`2027-01-01`) is not a `dateTime`.
- **A named status list was checked.** A credential with a `credentialStatus` and no `resolveStatus`
  fails with `STATUS_UNREACHABLE`. Pass `allowUncheckedStatus: true` only when the caller checks the
  list itself.
- **The key belongs to the issuer and to the purpose.** Without `isControlledBy`, only the issuer's
  own IRI or a fragment of it counts; a path below it does not. Purposes are compared as whole IRIs
  (`assertionMethod` means `https://w3id.org/security#assertionMethod`), and both key callbacks are
  told which one is expected.
- **The owner still lets the key be used.** `resolveWebIdKey` and `createWebIdKeyResolver` refuse a
  key whose `sec:revoked` or `sec:expiration` has been reached, is repeated or is not an
  `xsd:dateTime`, in the key's document or the WebID's. Their `now` option checks as of an earlier
  moment. `readWebIdKey` keeps the same rules for a caller that brings its own `fetch`. A browser
  bundle that uses only that function leaves the Node-only guarded fetch out.

A policy IRI alone does not bind mutable policy content. For authorization that depends on policy
contents, pass `policyContent` when issuing and `presentedResources` when verifying. The digest is
over the base-free graph, which merges relative forms (`.#x` reads as `#x`) and, in JSON-LD, drops
relative-IRI triples, so issuing refuses policy content whose relative IRIs (datatypes included) are
anything but fragment references (`<#x>`), and JSON-LD content with any relative IRI. Verifying
refuses such presented content too, with `RELATED_RESOURCE_MISMATCH`.

`digestQuads` and `digestRdfContent` refuse literals with a base direction or the
`rdf:dirLangString` datatype, including Turtle `"v"@en--ltr` and JSON-LD `@direction`.
RDFC-1.0 canonicalization loses their language and direction, allowing distinct content to share
a digest. Policy-content issuance throws a clear error for these literals. Presented content
containing them makes `verifyCredential` and `verifyRelatedResources` return
`verified: false` with `RELATED_RESOURCE_MISMATCH`, without throwing. Ordinary language-tagged
literals such as `"v"@en` remain supported.

## Presentations

A holder signs a presentation for one verifier and one request. The verifier sends a fresh,
unguessable `challenge`; `domain` is the verifier's own name, usually its origin.

```ts
import { signPresentation, verifyPresentation } from "@jeswr/solid-vc";

const presentation = await signPresentation({
  presentation: { holder: bob, verifiableCredential: [credential] },
  key: bobsKey, // its verificationMethod must belong to the holder
  challenge,
  domain: "https://shop.example",
});

const result = await verifyPresentation(presentation, {
  challenge, // the value this verifier issued for this request
  domain: "https://shop.example", // from configuration, never from the request
  resolveKey,
  trustedIssuers: [alice],
});
```

The Data Integrity proof has purpose `authentication` and signs the holder, every credential with
its own proofs, the challenge and the domain. `result.verified` needs all of these: a proof for
exactly this challenge and domain, a verification method the holder controls, a valid signature,
and every credential passing `verifyCredential` with the same options. A missing challenge or
domain fails on both sides, and so does any member of the presentation, its credentials or a proof that
would not be signed (`@context` included: pass the data model, not the JSON-LD document). A
presentation needs a holder and at least one credential.

A credential's signature covers only the members the `Credential` type names, and says nothing about a
null claim, an empty list or a member such as `evidence`, which anybody passing the credential on could
have added. `presentationToRdf` therefore refuses a credential that holds one, when signing and when
verifying, as `verifyCredential` does on its own.

The signed graph is a set of statements, so it says each one once and in no order. A presented
credential is refused when a list repeats a value or holds another list, when one claim is given under
two names, or when two entries of `credentialSubject` have the same id. What remains is for the caller:

- **The order of a list is not signed.** Do not give the first item a meaning.
- **A claim may arrive under another name or form.** The bare claim `limit` and
  `https://w3id.org/jeswr/solid-vc#limit` are one claim, and `5` is the same value as
  `{ "@value": "5", "@type": "http://www.w3.org/2001/XMLSchema#integer" }`. A missing `limit` therefore
  does not show that the issuer set none: look under both names, and refuse a form you do not read.

`verifyCredential` on its own does not refuse repeats either.

A subject whose `id` is the credential's own `id` may not make a claim in the VC namespace
(`https://www.w3.org/2018/credentials#`). In the signed graph that claim would be the credential's own
expiry or status, moved to where a verifier does not look. `issue` throws, and both verifiers report
`MALFORMED`.

Two checks stay with the verifier:

- **Replay.** The package keeps no store, so a presentation verifies for as long as its challenge is
  accepted. Generate each challenge at random, bind it to the request or session, expire it, and
  accept it once: spend it atomically before acting on the result.
- **Who the credential is about.** A pass authenticates the presenter, not the credential's subject.
  Compare `result.holder` with the subject, or the authorized agent, where that matters; otherwise
  anyone with a copy of a credential can present it. `expectedHolder` checks for one known holder.

`isHolderControlledBy` replaces the holder check, which defaults to `isControlledBy`. It is
passed the purpose `authentication`, so the WebID resolver's `isControlledBy` requires the holder's
document to list the key under that relationship.
A pluggable suite must sign `challenge` and `domain`; `signPresentation` throws if they are not in
the proof it returns.

## Datatyped claims

A plain string claim is signed as a plain literal, or as an IRI when it looks like one. Give any
other value its datatype with a JSON-LD value object:

```ts
credentialSubject: {
  id: "https://alice.example/profile/card#me",
  "https://schema.org/birthDate": {
    "@value": "1990-04-01",
    "@type": "http://www.w3.org/2001/XMLSchema#date",
  },
}
```

The signed graph and `credentialToJsonLd` carry the same typed literal. Building, issuing and
verifying fail closed when `@type` is not a full datatype IRI (`xsd:date` is refused), the XSD or
`rdf:` datatype is not a supported one, the value is not valid for it (`2026-02-30`), or the object
has any other key such as `@language`. `verifyCredential` reports `MALFORMED`. Supported XSD types:
string, anyURI, boolean, integer, nonNegativeInteger, positiveInteger, decimal, double, float, date,
dateTime, time, gYear, gYearMonth, duration. Other http(s) datatypes are signed without a value check.

## Key API

- Credentials: builders, RDF/JSON-LD serializers, and parsers from the root; presentation types
  and wrappers are also exported.
- Signing: `DataIntegritySuite`, `SuiteRegistry`, `defaultSuiteRegistry`,
  `generateKeyPairForSuite`.
- Presentations: `signPresentation`, `verifyPresentation`, `presentationToRdf`.
- Verification: `verifyCredential`, key resolvers, status resolvers, and structured error codes.
- Agent authorization: `issueAgentAuthorization`, `buildBoundAgentAuthorizationCredential`.
- Content binding: `digestRdfContent`, `digestQuads`, `verifyRelatedResources`.

## Links

- [Source](https://github.com/jeswr/solid-vc)
- [Issues](https://github.com/jeswr/solid-vc/issues)
- [VC Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/)
- [Data Integrity](https://www.w3.org/TR/vc-data-integrity/)
- [RDF Dataset Canonicalization](https://www.w3.org/TR/rdf-canon/)

## License

[MIT](./LICENSE) © Jesse Wright
