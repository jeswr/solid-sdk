---
name: solid-mail
description: Use when reading or writing mail RDF through @jeswr/solid-mail, maintaining its generated Message, Thread, Folder, Attachment and MailSettings wrappers, or changing its mail profile and compatibility facade.
---
<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->

# Generated mail model

The five entity models are generated from a Concord release pinned in
`codegen/concord.json` and from `codegen/codegen.config.json` by
`@jeswr/federation-codegen`, then interpreted by `@jeswr/model-runtime`.
Change the model in Concord and pull the release. Read those packages' local
skills before changing the config. Never edit `src/generated/`, `codegen/concord/`
or `codegen/shapes.ttl`; regenerate with `pnpm run codegen --update-lock` after reviewing
an intentional input change. The drift test compares every artifact byte for byte.

`Message`, `Thread`, `Folder`, `Attachment` and `MailSettings` are minimal subclasses of generated
wrappers. Their constructors retain `(term, dataset, factory)` and fields are live.
`src/wrapper.ts` adapts optional declaration types so explicit `undefined` clears
scalar fields even for consumers using `exactOptionalPropertyTypes`.
Mailboxes contain sibling subjects: `MailboxDataset` enumerates exact explicit
types by matching their `rdf:type` quads, without requiring complete records, and
skips a subject the generated wrapper refuses.
SIOC Thread is an extra write type, never a read alias. Attachment wrapping adds
no type; its subject is the binary IRI.
Use one settings document per account, with its URL as the subject.
`createSettings(url)` marks it as `mail:MailSettings`. The generated signature
accessor enforces the 2,000-code-point limit. Keep `snoozedUntil` independent of read state.

`src/vocab.ts` is the single source of the pod-mail IRIs, especially
`http://schema.org/`; `pod-connectors/mail/constants` re-exports it (sst-yfi.2) and
its parity test lives there. Never add a dependency on pod-connectors. No mail sector profile exists.
The README records the narrower datatype/cardinality constraints.
`src/iri.ts` applies the scheme policy on top of the generated accessors: address
fields (`sender`, `to`, `replyTo`, `cc`, `bcc`) admit `mailto:` and http(s) IRIs, every other
IRI field http(s) only, never with credentials. Other schemes (`javascript:`,
`data:`, `file:`, `urn:`) read as absent and throw `TypeError` on write. Do not
narrow address fields to HTTP only: `mailto:` recipients must survive. Subject IRIs
are not scheme-checked.
Use `MailProfile.replyTo` for reply addresses. Preserve the legacy message links
`Predicates.inReplyTo` (`schema:replyToUrl`) and `Predicates.replyTo` (`sioc:reply_of`).
Config disables text sanitization explicitly to preserve decoded text and inert
HTML, including control characters. Rendering/sanitization stays with consumers.

The facade owns only read-state convenience methods, SIOC co-typing, membership
conveniences and complete-document parse/serialization. `parseMailbox(text, url)`
uses fetch-rdf and has no I/O. `serialiseToTurtle(dataset)` is synchronous and uses
N3 Writer with the app's prefixes; preserve arbitrary sibling triples and reject
named graphs. Do not replace it with the generated asynchronous single-entity
serializer. Generated accessors guard all modeled fields.

The five copied `test/{message,thread,folder,serialise,mailbox}.test.ts` files and
`test/helpers.ts` are the oracle: change only imports when copying. Additional
coverage and divergence pins belong in separate files. README "Exact divergences"
and `test/compatibility.test.ts` describe stricter runtime behavior. Apps, stores,
operations, importers, paths, Type Index and HTML helpers are outside this package.

From the workspace root, with Node 24:

```sh
export PATH=/opt/node24/bin:$PATH
pnpm exec turbo run lint build typecheck test --filter=@jeswr/solid-mail
pnpm run lint:root
node scripts/check-codegen.mjs
```
