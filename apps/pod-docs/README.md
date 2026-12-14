<!-- AUTHORED-BY Codex GPT-6 -->
# Pod Docs

> ⚠️ Experimental — AI-agent-generated (Claude Opus 4.8, @jeswr PSS agent); under active development, not production-hardened.

The typed RDF **data layer** for rich-text documents — with full provenance history —
stored in a [Solid](https://solidproject.org) pod. One concrete app in the `@jeswr`
Solid suite (ADR-0013: every app built in parallel), federation-registry-ready via the
[`fedapp:`](https://jeswr.org/ns/fed) vocabulary.

This package is the **non-throwaway core**: a typed model over quads, read/write/list against
a Solid pod, type-index registration, and a `clientid.jsonld` that declares the app's
federation metadata. A framework-agnostic **React view** ships as the optional
[`@jeswr/pod-docs/ui`](#optional-react-view-pod-docsui) export — it browses and opens documents,
**creates** new ones, and **saves body edits** (each an optimistic mutation with revert-on-failure);
the rich-text **editor engine** that interprets a body for a given format is a deliberate follow-up
(see below).

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
Suite vocabulary writes use `https://jeswr.org/ns/` only, via `@jeswr/suite-vocab`.
Readers accept legacy namespace aliases; Type Index discovery matches both canonical and
legacy class IRIs. Standard vocabularies keep their published namespaces.

## Storage client API

`createDocsStore({ podRoot, webId, fetchImpl?, storage?, storageId?, acpDialect?, container?, onContainerChange?, allowInsecureLoopback? })` uses the
public PodClient storage surface. Inject either memory protocol with `storage`.
Supply `container` to reopen a server-assigned LWS collection; otherwise the first
create prepares the default collection and retains its returned identifier in
`store.container`. Explicit missing collections fail without creating elsewhere.
`onContainerChange(container)` reports a newly assigned collection immediately,
including when the subsequent document write fails.
Document creation uses relative RDF fragments so server-assigned URLs retain valid
revision subjects. `save` requires the ETag from the prior read; `remove` accepts
that ETag or obtains a fresh one. `share` delegates to `@jeswr/pod-access`.
Discovery retains `description.id` for LWS sharing. When injecting a storage client,
pass that canonical identifier as `storageId`; it may differ from `storage.root`.
ACP sharing requires an independently established `acpDialect: 'css' | 'ess'`;
unknown dialects and unsupported policy shapes fail closed.
By default, a missing or forbidden initial collection request produces an empty listing.
Use `store.list({ reportForbidden: true })` to surface all 403s. The browser uses
`reportForbidden: "known"` because some pods return 403 for a missing container.
It shows an empty first-run listing until the store has listed, located or created
the default collection. A 403 on a known or explicitly selected collection shows
a permission error. Continuation-page failures always propagate, including after an empty first page.
Solid Type Index registration resolves `pim:preferencesFile` and its private index before
falling back to a profile-linked public index, while retaining legacy private profile links.
Linked preferences and their private index must be inside a storage the WebID vouches for
(not necessarily the one selected for documents). Unreadable,
missing, malformed, or ambiguous preferences fail closed; conflicting legacy and preferences
private destinations also fail. Discovery follows the same preferences links. The local
compatibility API retains separately hosted WebIDs and legacy external index documents;
the shared `@jeswr/pod-type-index` client currently requires a storage-scoped WebID.
In Node, identity reads follow at most five redirects, each validated, retaining the
canonical document URL and its ETag for conditional writes. Browsers expose manual redirects
only as opaque responses, so there the read is repeated with credentials omitted and native
redirect following; the browser's own hop limit applies and only the final URL is validated
(against the same rules), then used as the canonical URL. Either way, preferences must end
within storage vouched for by the WebID or the injected client, and HTTPS cannot downgrade
to HTTP. For local CSS, explicitly pass `allowInsecureLoopback: true` to the store or
`DocumentBrowser` (or the options of the Type Index functions). This permits only loopback
HTTP. The web host enables it only in development builds (`import.meta.env.DEV`).
LWS has no Solid Type Index bootstrap,
and sharing reports unsupported where pod-access does not implement the access model.

## What it does

- **A typed document model** (`src/document.ts`). A Pod-Docs document is one pod resource,
  subject `<resource>#it`, typed `pd:Document` (`https://jeswr.org/ns/pod-docs#Document`):
  `dct:title`, `dct:created` / `dct:modified`, `dct:creator`, and a `pd:body` + `pd:format`
  rich-text body. The body format (`text/html`, `text/markdown`, …) is opaque to this layer —
  the **editor engine** that interprets it is a separate ADR.
- **Provenance history** (W3C PROV-O). Each save materialises a new `prov:Entity` revision
  (`<resource>#rev-<n>`) that `prov:wasRevisionOf` its predecessor, carrying the body+format
  snapshot, `prov:generatedAtTime` and `prov:wasAttributedTo`. The document points at the head
  via `pd:currentRevision`; the whole chain lives in the one resource and is reconstructed
  head-first (with a cycle guard against malformed/hostile data).
- **Pod CRUD + discovery** (`src/store.ts`). One resource per document in a dedicated collection.
  Solid uses `pod-docs/` and registers it in the user's **Type Index** (`solid:instanceContainer`);
  LWS retains the server-selected collection URL. Every caller-supplied URL is scope-guarded (a
  confused-deputy defence) and writes are conditional (`If-Match` / `If-None-Match`) so a
  concurrent edit fails loudly instead of clobbering.
- **Federation metadata** (`clientid.jsonld`). The Client Identifier Document publishes the
  `fedapp:` block — `fedapp:App` over the `documents` sector, `fedapp:produces` /
  `fedapp:consumes` the Pod-Docs document class, declaring the app's WAC access footprint —
  so a federation registry can reason about it.

### RDF discipline

All RDF goes through the suite's sanctioned libraries — **never a bespoke parser**:

- `@jeswr/storage-client` for RDF reads/writes and complete, protocol-neutral listings,
- the injected SDK transport preserves cache revalidation in the default factory path,
- [`@rdfjs/wrapper`](https://github.com/rdfjs/wrapper) typed accessors to extract + build
  (never hand-built quads),
- `n3.Writer` to serialise.

## Install / use

```sh
npm install   # ignore-scripts=true (supply-chain hardening); see .npmrc
npm run gate  # lint + typecheck + coverage (100% lines/stmts/funcs) + build
```

```ts
import { createDocsStore } from "@jeswr/pod-docs";

// Pass the session's authenticated fetch (for example pod-auth's `auth.fetch`).
// Omit it and the store uses the unauthenticated global fetch.
const store = createDocsStore({ podRoot: "https://alice.pod/", webId, fetchImpl: auth.fetch });

const { url } = await store.create({ title: "My notes", body: "<p>hello</p>" });
const doc = await store.read(url);                       // { url, etag, data }
await store.save(url, { ...doc!.data, body: "<p>edited</p>",
  priorRevisions: doc!.data.revisions }, doc!.etag);     // appends a prov revision
const all = await store.list();
```

## Optional React view (`@jeswr/pod-docs/ui`)

A **framework-agnostic React** document browser, sitting on top of the data layer. React is an
*optional peer* dependency, so a data-layer-only consumer never pulls it in. It renders only —
all data flows through the data layer (`DocsStore`) — and takes the authenticated `fetch` as an
**injected seam** (a host passes its session's `auth.fetch`; omit it and the unauthenticated global
fetch is used). Document bodies
are rendered as **escaped text** (never injected HTML) and edits are stored as a plain literal —
the editor *engine* that interprets `pd:body` for a given format is a separate ADR.

```tsx
import { DocumentBrowser } from "@jeswr/pod-docs/ui";

// In production pass NO fetch — the auth-patched global runs. Tests inject one.
<DocumentBrowser podRoot="https://alice.pod/" webId={webId} />;
```

For server-assigned collections, pass `container` to restore the saved identifier.
Use `onContainerChange({ podRoot, webId, container })` to save it, keyed by both
WebID and storage root, then supply it on remount. The host owns persistence;
the browser does not save collection selections itself. Updating `container`
to the just-assigned URL keeps the open document; selecting another collection
reloads its listing.
The shipped `web/` host saves this selection in browser local storage, isolated by
WebID and storage root. It restores the exact identifier on remount and reports a
persistence error if browser storage is unavailable, avoiding replacement collections.

It lists the documents in the pod's `pod-docs/` container (title + modified), opens any document
(title, format, author, modified, body), and surfaces loading / empty / error / access-denied
(401 login vs 403 permission) states. It also **creates** documents (a title + body form) and
**saves body edits** to the open document — both **optimistic**: the change appears immediately,
persists asynchronously through the data layer's scope-guarded `create` / `save` (a new PROV
revision), shows a "Saving…/Saved/failed" indicator, and **reverts on failure**.
A failed write leaves the draft available for retry. If you go back before a save
finishes, the list updates on success or shows which document failed. Reopen that
document to review the submitted draft alongside the current pod content and retry.
Drafts stay in memory only while the same collection is mounted. Each save retains the previous
revisions and creation time, including when an author reopens a pending edit. The
`useDocsListing` hook (exposing `createDocument` / `saveOpenDocument` / `saveStatus`) is exported
for a custom view. The rich-text editor *engine* is a follow-up.

## Tracked follow-ups

These are the deliberate next steps for Pod Docs — tracked, not bundled into this core:

- **Next.js app shell via `create-solid-app`.** The document browser already ships as
  `@jeswr/pod-docs/ui`; the surrounding app shell (interactive login + the rich-text **editor**
  surface) is built on `create-solid-app` once it lands. This package stays the headless data
  layer + the optional render-only view.
- **Cross-server E2E matrix.** A Playwright matrix exercising the data layer against every
  well-known Solid server — including **prod-solid-server with passkey AND username/password**,
  CSS (WAC + ACP), ESS and NSS — to ratchet real-server behaviour.
- **Coverage-ratchet gate.** Extend the unit coverage gate (here, 100% lines/statements/
  functions) into a CI ratchet that also tracks the cross-server matrix pass rate, so behaviour
  on every server only ever improves.
- **Editor-engine ADR** and a **sector-vocab ADR.** The rich-text editor engine (CRDT / OT /
  plain) that interprets `pd:body` is out of scope for the data layer; and the `documents`
  sector IRI under `https://w3id.org/jeswr/sectors/` is referenced ahead of that namespace
  being frozen.

## License

MIT.

---

_Authored by Claude Opus 4.8 (the `@jeswr` PSS agent). Provenance is tracked for re-review /
upgrade when Fable returns._
