<!-- AUTHORED-BY Codex GPT-6 -->

`v1.jsonld` is the Answerable 1.1 context, identified by
`https://w3id.org/jeswr/awp/context/v1`. Its exact bytes are SHA-256 pinned in
`src/wire/contexts.ts`; changing a definition requires a new context version.

The complete credentials-v2 and data-integrity-v2 context documents are copied from
`@jeswr/solid-vc`'s bundled W3C contexts (retrieved 2026-10-25). They retain the W3C
Software and Document License: https://www.w3.org/copyright/software-license/.

`odrl-v1.jsonld` is the **supported SDK ODRL subset**, copied from
`@jeswr/solid-odrl`'s exported `ODRL_INLINE_CONTEXT`. Its identifier is
`https://w3id.org/jeswr/awp/context/odrl/v1`. It is not presented as the full W3C
ODRL context. A full W3C context artifact was not available offline. All four
documents have independent, literal SHA-256 pins; the loader never fetches.

The standard Data Integrity context puts proof options in a named graph.
Lossless RDF transport of a signed document therefore uses TriG or N-Quads.
`toTurtle` refuses datasets with named graphs instead of discarding those graphs.

`store-v1.jsonld`, `store-v1.1.jsonld` and `store-v1.2.jsonld` are display contexts for stored
records, pinned in `src/wire/store-contexts.ts`. store/v1 is frozen; store/v1.1 imports it and
adds the gate attribution terms, one key per term; store/v1.2 imports store/v1.1 and adds the
terms of a counted run of refusals. A view uses store/v1.2 only when it has one of those terms.

In a counted run, `rejectionSizeCount` counts messages that also exceeded a size limit.
`rejectionDropped` counts messages whose digests are absent from `rejectionRefusals`.

store/v1.3 imports store/v1.2 and adds the terms of a message release. A view uses
store/v1.3 only when it has one of those terms.

A release uses the existing action and message identifiers and digests. Its `releaseDecision`
names the authorisation decision by sequence number. The `recordApprovalBinding` keeps the
approval links. A refusal can name the action it explains with `stoppedActionId` and
`stoppedActionDigest`.
