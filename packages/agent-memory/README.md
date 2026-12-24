<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/agent-memory

> Experimental — AI-agent-generated. Private workspace package; Node >=24.

`createAgentMemory(options)` implements PKG recall, pending remember proposals,
owner-approved promotion and a one-time communication-rules import. It reuses
`@jeswr/pkg-memory`, the existing TypeScript port of `np_builder.py`, for UUIDv5
identifiers, assertion canonicalization, graphs and TriG serialization.

```ts
const memory = createAgentMemory({
  storage, // authenticated Solid StorageClient, provided by the host
  container: `${agentRoot}memory/`,
  ownerWebId, agentId,
  loadMandate, // verifies the current mandate, revocation and its signed memoryScope
  queueApproval, // durable idempotent upsert of kind: "remember", keyed by id
  webIdKeyResolver, // authoritative owner assertionMethod resolver
  loadRefused, // terms the owner refused: in the pod now, or seen before by this host
  shapes, // canonical knowledge-graph/shapes.ttl; supplied locally, never fetched
});

const proposal = await memory.proposeRemember({
  fact: { template: "preference", value: {
    propertyID: "scheduling", value: "Afternoon meetings",
  } },
  categories: ["pd:Preference"],
  origin: {
    kind: "owner-conversation", source: conversationTurnUrl,
    quote: "I prefer afternoon meetings.",
  },
  // Optional: the same key stages the same pending resource, so a caller that
  // replays after a crash gets back what it staged (approval re-queued) instead
  // of a second memory. Without it every call stages a new one.
  idempotencyKey: ownerTurnDigest,
});
// The UI renders proposal.trig and signs proposal.id + proposal.termsDigest
// with agent-mandate.issueApproval. The daemon then calls:
await memory.approveRemember(proposal.id, { id: approvalId, document: signedApproval });

const memories = await memory.recall({
  about: ownerWebId, purpose: "https://w3id.org/dpv#Personalisation", limit: 20,
});
```

## The contract both sides share

`@jeswr/agent-memory/contract` is browser-safe. The daemon and the suite's Agent app both use
it, so what the owner signs is what recall checks:

- `memoryTermsDigest({ ownerWebId, agentId, pending, target, trig })` is the digest an approval
  signs, over the exact stored text, both addresses, the owner and the agent. `memoryTarget`,
  `memoryPending` and `approvalEvidenceUrl` give the addresses; `decodeMemory` reads bytes
  without loss.
- `readOwnerMemory(terms, container)` returns the fact, where it was said, its categories and
  its time, or `undefined` when the file says anything more. It writes those fields out again
  and compares the canonical RDF. An app must not offer to approve a memory it can't read this
  way. Comments and layout are not compared, and recall never returns them.
- `prepareOwnerMemory(...)` writes the owner's own words the way `proposeRemember` does, for an
  app that signs them on the spot. The same recall checks apply to it.
- `checkRememberFact` and `rememberClaim` are the rules for words the owner typed.

### How long an approval lasts

Recall verifies the owner's approval every time, so a memory is used only while that approval
is valid. The app signs approvals of memories for 100 years (`memoryApprovalExpiry`). No check
is loosened for this: `verifyApproval` has never had a maximum, and signature, owner key, exact
bytes, destination and expiry are checked on each recall as before. A long validity gives the
agent no more authority either. An approval of a message lets something happen, so it should
lapse. An approval of a memory covers one text at one address for one owner and one agent, and
can't be used for anything else. The owner ends it in one of two ways. Forget signs a refusal of
that address and deletes the files. Removing the signing key from the profile stops every memory
signed with that key until the owner approves it again. Whether a memory may be used at all is
still up to the current permissions, which do expire.

### What Forget guarantees

Deleting the files is not enough: another app, a backup or a sync tool that kept the memory and
its approval could write both back. So a refusal ends every approval of anything at the memory's
address, in any order and whatever the dates. It covers the address and not only the exact words,
because another app can change the words before the owner presses Forget and put the approved ones
back afterwards. `refusedMemories(documents, container, verify)` reads the refusals, by the address
where the memory waited and by terms digest. `isRefused` looks a memory up in them, and `recall` and
`approveRemember` skip whatever `loadRefused` returns.

- The refusal is a file in the pod too. Someone who can write there can delete it and then put the
  memory back. The daemon therefore keeps every verified refusal it has seen on its own disk, and
  goes on refusing. It reads refusals on each pass and each recall. A refusal that was deleted
  before the daemon saw it is lost, as is the daemon's own record if its folder is deleted, and the
  app, which has no such record, may then show the memory as approved.
- A refusal whose key can't be found still counts while its file is there. A forged one can
  therefore stop a memory, which is no more than deleting the memory would do.
- To remember the same words again, make a new memory (`prepareOwnerMemory` with a new `batchId`,
  or a new `/remember`). It has a new address, which was never refused.
- Declining a request refuses its address too, so a memory that was already kept there ends with it.
- A device without a signing key can only delete the files. That does not stop a kept copy.

The host must provision owner-private `memory/` and `memory/pending/` containers
before use. This package never creates or changes ACLs, loads credentials, calls
providers, or provisions pods. The initial adapter requires Solid's named,
conditional create semantics. Origins and imported rules are trusted host inputs;
a model must not be allowed to select `owner-conversation` or invoke the importer.
Only owner-typed conversation facts get `SelfReportedExplicit`; inference requires
a rule IRI and emits `Inferred` with `prov:hadPlan`. Clinical templates also require
`pd:Health`. All facts require explicit personal-data categories.

Recall reloads a verified `MemoryMandate` projection for every call and checks its
owner, agent and validity interval. The agent-mandate VC verifier returns the
signed `memoryScope` when present. The host carries that field into `MemoryMandate`
and applies its purpose policy in the loader. A loader result of `undefined` means
no authority. An absent scope uses exactly `pd:Preference` for contact and scheduling
preferences and communication rules. An explicit empty scope disables recall. Every
category of a nanopub must appear in the scope. Health and finance need explicit entries; there
is no wildcard, subclass expansion or category inference. Compact `pd:` names and
full `https://w3id.org/dpv/pd#` IRIs are accepted in scope/query inputs. Uncategorised
claims and non-Current or already invalidated claims are excluded. Purpose is
required and forwarded to the verified mandate loader for host policy checks.

Each recall result contains only its nanopub's four component graphs. Filtered
sibling graphs and shared batch/source metadata are never returned. Recall reads
only directly contained `.trig` files, skipping pending/nested containers and
foreign listing members. Each resource needs a sibling `.trig.approval.json`
with the approval ID and signed document. Recall verifies the approve decision,
expiry and owner assertion key against the exact TriG bytes and destination.
It validates the full approved resource with the same SHACL shapes as promotion
before selecting individual nanopubs. Recall skips resources without valid approval
evidence or with a nonconforming validation report. Malformed approved TriG,
validator errors, storage failures and exceeded data bounds reject the call.
Defaults are 1,000 listing entries, including
approval files, and 1 MiB per TriG resource. Approval files are capped at 1 MiB.

Approvals use the real `agent-mandate.verifyApproval`, including the owner's
assertionMethod, signature, expiry and approve decision. The digest binds exact
pending bytes, owner, agent, proposal URL and destination. SHACL runs against the
approved snapshot through the real Node `rdf-engine` by default; a host may inject
an equivalent validator (including a CI pyshacl adapter). Missing shapes or failed
validation never permits promotion. No substitute KG shapes are bundled here.
Expiry is checked again after validation. Promotion copies the validated bytes
with conditional creation, writes the approval file, then deletes pending with
its strong ETag. An interrupted copy can leave either an unverified target or an
approved target alongside pending. Retries verify the approval, validate the
snapshot and accept only identical target content before saving evidence.

`importCommunicationRules({ yaml, commit, source })` accepts the conservative
schema below, with unique string IDs and rule text. Unknown rule fields, tags,
aliases, malformed YAML and duplicate IDs fail before writes. `commit` is a full
40-character Git revision; source provenance includes
`communication-rules.yaml@<commit>`. The source file is supplied by the caller;
this package performs no filesystem or registry reads.

```yaml
rules:
  - id: afternoon-meetings
    rule: Prefer afternoon meetings.
```

The import creates one pending batch of owner-attributed SelfReportedExplicit
preference nanopubs. It still requires signed approval and SHACL before recall.
A deterministic owner-specific filename makes the import one-time across process
restarts and concurrent instances, even if a later source revision is supplied.
Pending retries requeue the original bytes; approved imports are never rewritten.
After the owner refused or forgot an import, the next call stages one at a new address.
The host's approval queue must be durable/idempotent. Ordinary proposals remain
pending if queue publication fails; the host can discover and requeue their TriG.

`./testing` exports `createMemoryApprovalQueue`, an explicit in-memory queue.
Tests use synthetic identities and generated keys, the real WASM SHACL engine,
and a disposable loopback CSS 7.2 server. The CSS file-root fixture exercises
protocol behavior anonymously and makes no authenticated/private-pod claim.
Three prefix batches derived from pkg-memory's independent Python fixture compare
UUIDv5 IDs and complete canonical dataset bytes. Raw TriG formatting and blank
node labels differ between serializers; raw Python/TriG byte parity is not claimed.
The original Python builder, canonical KG shapes and real registry YAML are not
present in this checkout.

Run the package's `lint`, `build`, `typecheck`, and `test` scripts from the workspace.

`MemoryMandate` and `DEFAULT_MEMORY_SCOPE` are re-exported from `@jeswr/pkg-memory`;
category normalization also uses its shared `memoryCategory`. Recall behavior and
the default preference-only scope remain the same.
