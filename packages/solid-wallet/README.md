<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
# @jeswr/solid-wallet

Generated document-vault metadata and a private Solid repository for Suite Wallet.
Experimental and security-critical. Tests require 100% coverage of every handwritten module. Run on Node 24 or a secure browser with WebCrypto.

A release of the Wallet ontology made in [Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and pinned in `codegen/concord.json` through [`@jeswr/concord-models`](../../tools/concord-models/README.md), and `codegen.config.json` generate
all six files in `src/generated/`. `src/model.ts` is a thin facade over
`entities.WalletItem`; it exports vocabulary constants and permits `undefined`
to clear optional fields. No RDF accessors are handwritten. Generate with
`pnpm run codegen`; `test/codegen.test.ts` verifies every artifact byte for byte.

The entity is `https://schema.org/DigitalDocument`, with `schema:name`,
`schema:identifier`, `schema:validFrom`, `schema:expires`, `schema:description`,
`schema:keywords`, `schema:associatedMedia`, `schema:ticketToken`, `schema:position`, `dct:created`, and `dct:modified`.
The only extension terms are `https://jeswr.org/ns/wallet#itemKind`, `issuerName`,
`holderName`, `credential`, and `favourite`. Kind is a fourteen-member literal enum.
Loyalty, library and health cards came with version 0.2.0 of the ontology; the other eleven are as before.
An item of a kind this package doesn't know is not read: `list` skips it and reports its address,
`read` refuses it, and its file is left as it is. An app from before 0.2.0 does the same with the new cards.
`schema:ticketToken` (`code`, since version 1.0.0) is the code printed on a card, for scanning: its kind,
a colon and what it holds, such as `qrCode:AB34`. An item without one is as before.
`schema:position` (since version 2.0.0) is the item's place in the order its owner chose, a whole number from 1.
Items without one come after those that have one.
Dates are `xsd:date`; timestamps are `xsd:dateTime`. The identity-sector profile
models people and asserted attributes rather than documents. This package does
not claim identity-sector conformance; it leaves out
legal-name, country, assertedBy and Gender Harmony structures. It narrows each file to
one document with one name and kind, dates without times, required timestamps, and at
most one attached file and one credential, each an HTTP(S) address. Issuer and holder
labels are display strings, never verified identity assertions.

`expiryStatus(item, today, days = 30)` uses UTC calendar days. The expiry day and
30-day boundary are included in `expiring-soon`; documents expire the following
day. Missing expiry is `no-expiry`. `sortItems`, `groupItems`, `filterItems`, and
`inputDate` are pure helpers and do not mutate their arguments.

`summariseCredential` is display-only. `parseCredential` structurally validates
through solid-vc and compares canonical RDF against the supported public
verification projection, refusing lossy contexts or claims. `checkCredential`
checks signatures and returns an explicit explanation for verified, invalid,
expired, not-yet-valid, suspended, revoked and unknown results. Authentication failures
take precedence over dates and status supplied by an untrusted credential. A proof-purpose
or related-resource mismatch is invalid ("not valid for this use"), never "could not check". Callers must supply issuer key control and
status resolution; Suite does so with solid-vc's WebID and Bitstring Status List
resolvers on its credential-free public transport. Verification is not an
endorsement of the issuing authority. Unsupported DID resolvers, proofs and
JSON-LD projections remain unverified. The original VC source is never rewritten.

`createWalletRepository({ storage, fetch, webId })` provisions `wallet/`,
`wallet/files/` and `wallet/credentials/` using storage-client. Each item is its own
Turtle resource. Credentials (`storeCredential(source, name?)`; a stable `.json` name is create-only) are byte-exact `application/ld+json` resources capped
at 256 KiB, preserving any UTF-8 BOM; invalid UTF-8 is refused. JPEG/PNG/WebP/PDF uploads and streamed previews are capped at 10 MiB.
New items use server-returned URLs; edits and deletes use observed ETags. Preview
links and credential links are restricted to their respective wallet containers.
The list is limited to 500 candidate records and fails rather than truncating.
`list(onInvalidRecord?)` skips invalid, non-RDF and vanished records and reports
each skipped URL to its caller; access and transport errors still fail the list.
A failed first metadata write conditionally removes only its observed empty version.
`save(data, existing?, name?)` accepts a stable `.ttl` filename for create-only
seeds; existing records still require a matching version. Missing PUT validators
are recovered through HEAD and a matching metadata read, preserving conflict checks.

The repository uses pod-access's fail-closed `checkOwnerOnly` to check owner-only access,
including inherited resource and member rules, before listing or writing.
New empty containers receive owner-only access; existing shared or unsupported
permissions block further use and are never silently replaced. Refusals that are
entirely about the access model (`unsupported-model`, `unrepresentable`,
`not-storage-root`) throw `WalletUnsupportedError`; sharing and unknown access throw
`WalletPrivacyError`. `initialise` checks support at the storage root before creating
any folder on non-WAC storage, where ACP evaluation always reaches the root. Type Index
registration is private, best-effort and delegated to pod-type-index: the wallet folders
are verified owner-only first (a failure there still refuses to open or write), and then
`settings/`, linked preferences and custom private indexes must also be verified owner-only
before anything is registered. A shared or unverifiable index, a failed index write or a
WebID outside the storage never blocks the wallet: `registration` is
`{ state: "pending" | "registered" | "unavailable" }` or `{ state: "failed", reason }`
(`shared`, `unsupported` or the storage error code), and `retryRegistration()` tries again.
`initialise({ opening: true })` reads the documents alongside the folder checks, for the next
`list()` to return only if those checks passed, and leaves registration to
`retryRegistration()`; the suite opens this way so documents never wait for registration.
Listing reads up to twelve documents at once and shares policy reads between its checks through
one `createOwnerOnlySweep()`; checks before a write never share.
WAC is supported. ACP requires the optional `acpDialect` from independently trusted
deployment configuration. Suite supplies none and fails closed on ACP deployments. Access checks and writes are separate requests, so server-side access
changes between them remain possible. The demo pod does not enforce permissions;
its ACL documents exercise this same code path without providing real isolation.

The generator supports this profile without schema changes. Singleton trim is
not a supported config guard, so forms trim names and SHACL requires nonblank
names. solid-vc has no public arbitrary RDF-to-verification-object converter,
so unsupported JSON-LD projections report why they cannot be checked.

## Copies and deletion in Suite Wallet

With offline copies enabled, Suite keeps card data in local storage and checked
photos and PDFs in IndexedDB, separately for each WebID and storage root. The
files are limited to 10 MiB each, 64 MiB and 100 files in total. Older files
can be evicted. The app does not encrypt these copies or cache original credential
files. A device that is offline cannot learn about a later access change on the pod.
Turn off offline copies, clear the copies or sign out to remove them from the device.
Archiving hides a card and its expiry alerts on this device until sign-out. It
does not change the record on the pod.

Changing a card requires a connection. Closing Wallet lets saves finish against
the original session and sends pending deletes immediately. While Wallet stays
open, each deletion can be undone for eight seconds, latest first. Once a delete
or replacement succeeds, the app checks the card list again before attempting
to delete an unused attachment directly inside `wallet/files/` with its current
ETag. A shared reference or an unreadable card keeps the file. Original
credentials stay in `wallet/credentials/`. An interrupted save may leave an
unattached upload. The app does not sweep the folder for unused files.

Two photos share one JPEG in the single attachment field. Ticket time, gate
and seat use labelled lines in Notes. A ticket goes to Calendar as an all-day
event with its local time in the name. The number and code fields stay in Wallet.

The app has no offline write queue, credential presentation via OID4VP or
provisioning for LWS and ESS ACP.
