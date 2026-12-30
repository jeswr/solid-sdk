<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-42b) -->
<!-- AUTHORED-BY Claude Opus 5.5 (merge of main, suite to profile) -->
<!-- AUTHORED-BY Claude Opus 5.5 (consistency with Decision Semantics of 17 December 2026) -->
# Trust roots (draft)

Draft 0.1, 2 December 2026, revised 30 December 2026. Normative once adopted. This document states the
proposed trust-root configuration version. Until it is adopted, the existing clauses in 01, 06, 12,
15, 16, 16b, 19, 20 and 40 remain in force, and no existing configuration, profile id or trace
changes.

Revised 28 December 2026: the five decisions this draft left open and the six design gaps
found on 16 December 2026 are now answered in clauses. The table says where. Nothing here is
in force until the new configuration versions of TA-15 exist.

Revised 30 December 2026: a statement signed with an earlier key no longer shows by itself that the
keys of an agent changed (TA-18), because a mandate can now name the agent and not its key (AU-3).

| Question | Answered in |
|---|---|
| 1. How a profile authenticates a root on first resolution | TA-2 |
| 2. How fresh evidence must be during an outage | TA-8 |
| 3. What first-contact approval adds, and what its retry can use | TA-11 |
| 4. What evidence is kept for checking a recorded item after rotation | TA-13 |
| 5. How configurations are versioned and legacy bindings migrated | TA-15 |
| 6. What a gate does when a known party's key changes and nothing signed says so | TA-18 |
| 7. How long a revoked key can still be honoured | TA-7 |
| 8. What happens when the preferred route is down and a weaker one answers | TA-10 |
| 9. What a gate may fetch before it has verified anything | TA-19 |
| 10. What a person accepts at first contact | TA-11, TA-18 |
| 11. Whether a message refused because a lookup was down can be sent again | TA-20 |
| 12. Whether a root entry can name the one key that authenticates it | TA-2 |
| 13. Which names, times and limits the first version has | "The first version", after TA-15 |

Clause ids in this draft start with `TA-` (trust anchor).

## 1. Terms

**Trust root.** An identifier the principal accepts as a starting point for resolution within
a stated scope and lifetime. It names a direct party, a trust framework, a register or a root
authority.

**Trust anchor store.** The principal's record of accepted trust roots and the scope, expiry
and provenance of each acceptance.

**Resolution.** Following a path from a trust root to answer a check. Identity resolution
establishes a party or actor and its authorized verification method for a role, and authority
resolution establishes whether the party is accepted for the particular claim or action.

**Resolution path.** The ordered evidence from a trust root through any delegations to an
identity binding or an authority answer.

**Resolution cache.** A bounded store of verified public methods and lookup evidence that a
gate can reuse while their bindings, scope and freshness still hold.

**Direct party.** A person or organization the principal accepts by identifier for a stated
scope. Its acceptance comes directly from the principal.

**Continuity record.** The verification methods a gate last verified for a party, by role, and
when. It is evidence that a key changed. It is not a trust root and authenticates nothing.

## 2. What the trust anchor store holds, and what it does not

The store holds root entries only. Each entry names the root and the purposes and kinds of
claim or action for which it is accepted. It records when that acceptance expires, who added
it, when they added it and the approval they acted on. It can also name the one key that
authenticates the root (TA-2). That key restricts the root and is not a resolved key.

Resolved public keys, including any retained pins, and cached lookup answers belong in the
resolution cache when they are eligible for reuse. Evidence kept for historical verification
belongs with the record. Vetoes on parties, routes or keys belong in policy beside the store.
The agent's own keys are held in separate local key custody. The continuity record is kept
apart from all of these. A pin that a person's approval creates under the `pinned-key` profile
([Identity](12-identity.md)) keeps its meaning in the configurations that select that profile.
Under this draft the same fact is an entry in the continuity record.

## 3. Resolution at check time

- **TA-1. Starting a resolution.** For a fresh decision, the gate MUST start from the
  principal's current accepted roots and apply the profiles and domain profile in force. TA-11 permits
  a provisional root only for the exact retry. TA-13 governs re-checking a recorded item.
  The profile MUST bound retrieval, including the number of hops, time and response size, and
  define permitted endpoints and redirects. For the delegations of a register lookup the
  bound is the profile's own: `register-chain` version 0.2 caps a lookup at three signed
  replies, counted from the root's delegation to the answer about the party, and a
  configuration cannot change that cap. A lookup that would need a fourth reply gives
  `indeterminate` with `lookup-failed`, never acceptance (TF-7). Roots, including provisional roots, resolution
  caches, pending holds and first-contact approvals MUST be isolated between principals.
- **TA-2. Authenticating the root.** A profile MUST state how it
  authenticates each supported kind of root. For WebID or `did:web`, it MUST authenticate the
  configured HTTPS origin and verify the binding to the expected identifier under the profile's
  retrieval rules. For other explicitly supported DID methods it MUST follow the method's own
  verification rules. A register already authenticated and accepted for that binding MAY bind
  a party to a verification method or serve that method from an authenticated resource. A root
  entry MAY also name the exact key that authenticates the root. That is a further restriction:
  the gate then requires that key as well as everything above. A root that shows another key is
  not authenticated, and the check gives `fail` with `sender-key-mismatch`. When the root changes
  its key, the entry stays unusable until the principal changes it.
- **TA-3. Authenticating each hop.** The gate MUST authenticate every delegation and answer
  under the profile before following it or using it as evidence. Each delegation MUST bind the
  next identifier to its task and keep its scope within the scope it received. A signed register
  answer MUST name the party, scope, status and validity and authenticate any verification-method
  binding it supplies. A presented federation chain MUST reach a root authenticated under the
  same profile rules.
- **TA-4. Resolving the verification method.** Before checking a proof, the gate MUST resolve
  the method authorized for the expected identifier and role. It MUST check the role, controller,
  key fingerprint, allowed algorithm and validity of the binding and method. A declared identifier
  and a `kid` MAY serve only as bounded lookup hints. A `kid` selects a method within the
  authenticated identity binding. The gate MUST take the method and any retrieval address from the
  authenticated path and disregard any key or key URL offered by the message itself. This applies
  to message proofs, carried evidence and proofs from mandate issuers.
- **TA-5. Deciding scoped authority.** The gate MUST decide authority separately from identity.
  It MUST apply the authenticated scope, status and current policy to the actual operation, kind
  of claim, subject and purpose as applicable. It MUST apply those checks to the actual outbound
  recipient, including any registration for the data to be released. A direct party's acceptance
  extends only to its recorded scope. The domain profile's requirements for regulated authority still
  apply.
- **TA-18. A key that changes.** The gate MUST keep a continuity record for each party it has
  verified. For an agent's message-signing keys, the last paragraph governs both what establishes
  the change and what the inbound gate does if the change cannot be established. When resolution gives a method for a
  known party and role that the record does not hold, the gate MUST look for authenticated evidence
  of the change: a statement signed with an earlier method of that party that the gate had
  verified, that is not blocked, and that was still valid when the gate received the statement, or a
  current signed answer, from a register that an accepted root covers, that binds the party to
  the new method. With such evidence the gate uses the new method and updates the record.
  Without it, control of the address is all that has been shown, and a person who took over the
  address would show the same. The gate MUST NOT admit content or act on the new method alone.
  Where the mandate or the domain profile lets the principal decide, the trust framework check
  on a message, or the recipient check on an action, gives `ask-principal` with
  `source-unknown`. For a message, TA-11 applies. For an action, step-up authorization applies
  (CORE-OUT-7). The question MUST say that the key of a known party changed and that nothing
  signed explains it, and MUST show both fingerprints and when the earlier one was last
  verified. After a yes, the new method enters the continuity record when the renewed evaluation
  passes, and not before. Where nobody may decide, the check gives `fail` with
  `source-unknown`. A profile MUST say how long the continuity record is kept. When it no
  longer holds a party, the party is a first contact again.

  *An agent's keys.* For a known agent and a method for signing messages that the record does not
  hold, the gate MUST establish the change under the identity profile (ID-4) before integrity passes,
  also when the message carries no mandate. A statement signed with an earlier key of the agent does
  not establish it. If the profile needs a local update, the principal MUST authorize the exact
  identifier, signing role and key, apart from the held message, before the message can pass when it
  is tried again. A TA-11 approval of the held message alone is not enough. If the change cannot be
  established under ID-4, the gate MUST give the applicable integrity verdict under TA-9. An inbound
  hold under TA-11 is available only after integrity passes and CORE-IN-19 permits it.
- **TA-19. Fetching for a sender who is not yet verified.** Until integrity passes, an address
  taken from a message was chosen by someone unknown. The limits of CORE-IN-18 MUST be applied
  before anything is fetched. The gate MUST fetch over HTTPS, and only from public addresses. It
  MUST check the address it is about to connect to, after name resolution and after every
  redirect. A deployment for a closed network MAY list further addresses it allows. The request
  MUST carry no credentials and nothing about the message beyond the identifier being resolved.
  The profile MUST bound the number of fetches for one sender and to one host in a stated
  period. The sender is not verified yet, so someone else can use up that bound in a sender's
  name. Reaching it MUST NOT stop the gate from using a method it already holds for that party.
  A lookup that a bound or an address rule prevents is one that could not be made:
  `indeterminate` with `lookup-failed`. The profile MUST say what the host that is asked learns
  (TF-9), which includes that a message naming the identifier arrived.

## 4. The resolution cache

- **TA-6. Cache binding.** The gate MAY reuse verified public methods and signed lookup evidence
  through the resolution cache. An entry MUST be bound to the principal, profile and its version,
  root and policy versions, route and evidence digests, requested identity, role and key, and
  applicable scope. Reuse MUST match all of those bindings. A cached pin has the same limits as
  any other cached method.
- **TA-7. Lifetime and invalidation.** Reuse MUST end by the earliest expiry of the root, any hop,
  status assertion or verification method on the path, or the local freshness limit. The gate MUST
  apply current vetoes on every use and invalidate affected entries on a known change to the root,
  scope, key or status. Authenticated supersession of any path element MUST invalidate the
  affected entries. For example, a root may replace its delegation to a register. A profile MUST
  state, for each kind of evidence it lets a gate reuse, the longest time the gate may reuse it,
  whatever expiry the evidence carries or lacks. It MUST also state what follows from that: the
  longest time a key or an acceptance can still be honoured after it was withdrawn, reuse
  during an outage included (TA-8). A configuration or a domain profile MAY shorten these
  times and MUST NOT lengthen them. The gate
  MUST NOT reuse a superseded route, even during an outage. It MUST recheck mutable conditions
  before an action with lasting effect under CORE-S-2. Historical receipt evidence MUST be kept
  apart from evidence eligible for a fresh decision.
- **TA-8. Reuse during an outage.** When a lookup is unavailable,
  the gate MAY reuse a still-current verified entry only if the domain profile permits it and TA-6 and
  TA-7 are satisfied. Current denials, withdrawals and unresolved conflicts MUST take precedence
  over cached positive answers, even during an outage. Their verdicts follow TA-9 and TA-10.
  The domain profile MAY set tighter freshness limits or require an online check, for example for
  regulated disclosure or payment. If an unavailable lookup still prevents a decision and no
  entry qualifies for reuse, the gate MUST give `indeterminate` with `lookup-failed`.

## 5. Failure

- **TA-9. Resolution verdicts.** The gate MUST distinguish the following outcomes and record
  the reason on the check that needed the resolution.

  | Outcome | Verdict and reason |
  |---|---|
  | The gate establishes that no route from an accepted root covers the party and scope, and the domain profile does not let the principal decide. | `fail` with `source-unknown`. The inbound rules govern a request for replacement evidence. |
  | The gate establishes that no route from an accepted root covers the sender, and the domain profile lets the principal decide (CORE-IN-19). | `ask-principal` with `source-unknown` on the trust framework check. The run ends in a hold under CORE-C-7, and TA-11 applies. |
  | A required lookup is unavailable and the gate has no usable current evidence. | `indeterminate` with `lookup-failed`. |
  | The identity path cannot establish the requested key, or the fetched binding is invalid. | `fail` with `unknown-key` for an unestablished key, or `sender-key-mismatch` when the authenticated identity binding contradicts the claimed signer. Use `evidence-invalid` for invalid delegation or authority evidence. |
  | An authenticated answer denies the requested authority or shows it was withdrawn. | `fail` with `source-not-authoritative` for a denial, or for a register answer whose status is not the accepted one (TF-5). `fail` with `status-withdrawn` where a delegation or a credential was withdrawn. Apply `prohibited` for a current policy veto. |

- **TA-10. Conflict and the gate boundary.** A profile MUST define the order of routes and how to
  handle conflicting answers. A route that cannot be reached is not a route that does not
  exist. When a route cannot be reached, the gate MUST NOT accept a party, a key or a scope on
  the answer of a route that comes after it in that order. A denial, a block or a withdrawal
  from a later route still counts (TA-8). Otherwise the check gives `indeterminate` with
  `lookup-failed`, unless TA-8 allows the gate to reuse a current entry from the route that is
  down. If conflicting authenticated answers remain unresolved under those rules, the check
  MUST give `indeterminate` with `indeterminate-policy`. When required resolution fails or is
  indeterminate, the gate MUST withhold the affected content from the core and memory and
  prevent admission or release that depends on it. Inbound integrity must pass for later checks
  to run (CORE-C-1 in Decision Semantics).

The TF-7 matrix entry in `conformance/16-trust-framework.json` records an unreachable register
as failed integrity followed by refusal. Under this draft, a required lookup with a cold or stale
cache during an outage gives `indeterminate` and `lookup-failed` on the check itself, including
integrity when it needs that lookup. Nothing is admitted or released on that result. The existing
reason codes cover these cases.

- **TA-20. A lookup that failed at integrity.** When integrity gives `indeterminate` with
  `lookup-failed`, no sender has been established, so the message has no replay key
  (CORE-IN-2a). The gate MUST NOT record one. The same message sent again inside its time window
  is a first delivery and is evaluated. The gate MAY keep the digest of the message, to count
  attempts against the bounds of TA-19 and for nothing else.

## 6. First contact

- **TA-11. First-contact approval.** First contact is the hold
  of CORE-IN-19, and the hold rules of CORE-C-7 in
  [Decision Semantics](06-decision-semantics.md) and CORE-E-14 in [Core](01-core.md) apply to
  it unchanged: the message is held and reaches neither the core nor memory, the gate builds
  the question, the hold ends when no answer arrives in the time allowed with the same
  result as a no, and the retry judges everything as it stands when it starts, so a held
  message whose time window has closed is refused with `expired`. This clause adds only the
  following. The gate MAY offer first-contact review only if the gate can establish control
  of the identifier independently of the held message, and MUST verify the held message's
  proof using that independently established method. The question shows the principal the
  identifier, the verified fingerprint, the expiry, and the scope the principal is asked to
  accept. The question MUST say in plain words that a yes lets the gate check this message again
  and, only if it then passes, record acceptance of the sender under that identifier for the
  scope and until the expiry shown. It MUST also say that anyone who later controls the
  identifier still needs a key the gate verifies as authorized for it, and that the gate checks a
  later change of key under TA-18 and asks the principal again only after integrity passes and
  TA-18 and CORE-IN-19 permit a hold. Where the scope or any description of the sender comes from
  the held message, the question shows it as what the sender says
  (CORE-C-7). The record MUST name `source-unknown` and the question put to the principal.

  The gate MUST authenticate the approval as coming from the receiving principal. The approval
  MUST bind that principal, the sender's actor and party, the held message digest, the verified
  fingerprint, the expiry and the exact scope shown in the prompt. That scope MUST name the
  purposes and kinds of claim or action. The approval permits a provisional direct-party root
  with that scope and expiry for the exact retry only. The fingerprint is evidence only for
  that approval and retry.

  On retry, in a new gate run (CORE-C-7), the gate MUST resolve the method afresh under the
  current rules, confirm all approval bindings, check that the approval is unexpired and rerun
  every check from the start. The gate MUST commit the successful retry, consume the approval
  and publish the root to the receiving principal's store in one atomic operation. A failed
  retry consumes nothing and adds no root. A refusal by the principal, or no answer in the
  time allowed, ends the hold with a refusal and `approval-denied`, as CORE-C-7 says. Where the domain profile requires regulated authority, the
  gate MUST still establish it through the applicable framework.
- **TA-12. Evidence issuers.** A prompt about an unknown evidence issuer MUST be separate from
  sender enrollment. It MUST identify the issuer and the claim at issue. Permission to rely on
  a particular statement under RL-8 covers its one action.

## 7. Historical evidence

- **TA-13. Checking the exact recorded item.** The receipt record
  MUST bind the item's digest and local first receipt or recording time to the principal, the
  configuration in force and the authenticated path. The record MUST retain the principal's root
  acceptance in effect at that time, the public verification method and its validity, and the
  delegations and supporting path evidence needed to re-check the item after ordinary rotation.
  The verifier MUST match the item to the exact recorded digest and verify the recorded path
  under the recorded configuration. It MUST check validity at the locally recorded time,
  including the scope and validity of the principal's root acceptance. A root accepted only
  after that time cannot validate the item. The verifier MUST apply current compromise blocks
  to the key and path. A fresh decision, including a new action, MUST use current evidence
  under TA-1.

## 8. Designated approvers

- **TA-14. Resolving the approver.** When a mandate names an organization's role, the gate MUST
  resolve the role holder at approval time from the organization's records through the applicable
  trust framework, starting from an accepted root. When a mandate names a person, the gate MUST
  resolve that person from an accepted root under the profile in force. In either case the gate MUST
  check the approval signature against the resolved person's verification method for that role.

## 9. Configuration versions

- **TA-15. Adoption and migration.** Adoption MUST publish a new
  baseline configuration version and a new direct-contact configuration version, with conformance
  claims for each. The direct-contact configuration uses the `direct-contact` trust framework
  profile in place of `pinned-list`. It resolves the methods of parties the principal has accepted
  directly. Existing configuration and profile ids remain available for existing negotiations and
  recordings. A deployment MUST migrate legacy bindings explicitly, after reviewing the identifier,
  scope, expiry and approval provenance for each direct party it adds.

**The first version.** The first configurations that adopt this draft have these settings.

- *Example runs.* They get runs of their own (TA-17). The published runs of the existing
  configurations are not made again and stay valid as evidence for those configurations.
- *Names.* The new baseline names parties by WebID. It selects a new version of `webid`, under
  which a key can also come from a register's answer. `did:web` follows in a later version.
- *Times and limits.* The profiles state these values.

  | What | Value | Clause |
  |---|---|---|
  | Longest reuse of a key or an answer that was looked up, an outage included. A withdrawn key or acceptance is therefore honoured for at most this long | 1 hour | TA-7, TA-8 |
  | Longest time for one lookup, all its fetches included | 8 seconds | TA-1 |
  | Longest time for one fetch | 5 seconds | TA-1 |
  | Fetches in one minute, in total | 60 | TA-19 |
  | Fetches in one minute for one sender, and to one host | 6 each | TA-19 |
  | How long the continuity record keeps a party after its key was last verified | 1 year | TA-18 |

  The three limits on the number of fetches count those made for a sender who is not verified
  yet. The agent's other lookups are counted apart, so that strangers cannot use them up. The
  cap of three signed replies is the bound on hops for a register lookup. The largest response
  is not settled here: the new version of `webid` states it (TA-1).

## 10. What changes in each existing clause

| Clause id(s) | Document | Change when adopted |
|---|---|---|
| Section 6, CORE-K-1 to CORE-K-4, CORE-E-14 | [Core](01-core.md) | K-1 scopes direct roots. K-2 separates verified lookup evidence from its reuse in a cache. K-3 puts party and route vetoes in policy. K-4 extends principal isolation to roots, caches, pending holds and first-contact approvals. The hold of a first-contact message is a hold under CORE-E-14; this draft adds the approval bindings of TA-11 to it. |
| CORE-E-1, CORE-E-4, CORE-S-1 and CORE-S-2, section 9 | [Core](01-core.md) | What is established before content is admitted or an action is taken includes the resolved signer and its path. Status, expiry and policy changes govern evidence and reuse. The reasons distinguish no route, missing key, unavailable or invalid resolution, and verified denial or withdrawal. |
| CORE-IN-2a, CORE-IN-18, CORE-IN-19, CORE-IN-22, CORE-C-7, CORE-OUT-3 | [Decision Semantics](06-decision-semantics.md) | First contact is the hold of CORE-IN-19 under CORE-C-7. Its approval binds the receiving principal, sender's actor and party, held digest, verified fingerprint, exact scope and expiry. The successful retry consumes the approval and publishes the root atomically. CORE-IN-19 also covers a known party whose key changed with no authenticated evidence of the change, once integrity has passed and where TA-18 lets the principal decide. CORE-IN-2a records no replay key for a message whose integrity check gave `lookup-failed` (TA-20). A hold under CORE-IN-22 adds no root. |
| CORE-IN-1, CORE-IN-3 to CORE-IN-7, CORE-OUT-3, CORE-C-1 | [Decision Semantics](06-decision-semantics.md) | Integrity resolves the signer independently and keeps failed content from the core and memory. Source acceptance is decided for each claim, subject and purpose, and acceptance cannot carry to another kind of claim. Records show both paths and their freshness and the key used. Mandate issuers and actual outbound recipients use the same binding rules. |
| TF-2 to TF-7, opening definition, checks and profiles | [Trust framework](16-trust-framework.md) | TF-2 records scoped direct-party roots. TF-3 authenticates root identifiers. TF-4 authenticates each delegation and discovers the next method. TF-5 binds the signed party, scope, status, validity and method. An authenticated register may serve a method under the profile. TF-6 records identity and authority evidence and freshness per hop. TF-7 covers conflict, outage and cache use. The register-chain steps and North Bank example follow the register's binding to the bank's key. The new direct-contact profile replaces `pinned-list` in the new configuration. Presented federation chains use the same root bootstrap. For `trusted-index`, the index signs for its own properties and each source signature has its own path. |
| ID-1 to ID-5, ID-8, `pinned-key`, `webid`, `did`, `email-endpoint` | [Identity](12-identity.md) | The `pinned-key` paragraph on what is keyed by the party's address and what by the key's thumbprint keys an approval pin by both; in the new configuration that pin is an entry in the continuity record (TA-18), and never authenticates a key by itself. Parties are named by identifiers, with `kid` selecting a method within an authenticated binding. The new baseline uses resolvable methods and their validity history. Exact historical items use local receipt time and current key blocks. First-contact fingerprint evidence applies to one approval and retry. Record-key delegations have independently verified provisioning records. For legacy undated Turtle and JSON, the verifier checks the signer at local load time and logs a setup warning. The profiles state accepted DID methods, WebID retrieval rules and evidence that binds a mailbox to an identity. |
| AY-4 and AY-7, introduction, `jws`, `data-integrity`, `origin-hosted` | [Authenticity](15-authenticity.md) | Results include the resolved method and evidence path, fingerprint and verification time. Unavailable resolution and invalid bindings have distinct outcomes. JWS and Data Integrity resolve keys independently of message-supplied keys or URLs. Origin-hosted verification fetches the address authenticated by the register and records that path. |
| RL-8 and the certifier example | [Reliance](16b-reliance.md) | A direct contact is accepted within the approved scope. Approval to rely on a particular statement still covers one action. A certifier's authority comes from the applicable framework path. |
| AC-10 and AC-14, witnessed ranges and ledger inputs | [Accountability](19-accountability.md) | The forum independently resolves role-bound methods for the witness, subject actor, dedicated gate key and segment proofs. Ledger inputs identify the resolution evidence. The verifier keeps historical key and delegation evidence for ranges checked after ordinary rotation. Witness independence and actor and party checks still apply. |
| BL-1 and BL-2, BL-6 and BL-8, baseline and entry-email prose | [Baseline](20-baseline.md) | New versions name the supported identifier methods and authenticated resolution rules and have their own conformance claims. BL-1 still requires implementations claiming baseline support to implement the public-read configuration. Public reads can stay anonymous on the requesting side. Closed groups can use direct contact. Linkability depends on reused identifiers and keys. The entry-email table and first-contact question describe mailbox evidence and whether the configuration permits register lookup. BL-6 and BL-8 refer to resolution when verifying descriptions and keep transport hints advisory. |
| CF-2 to CF-4 and CF-7 to CF-12, trace fields and profile scenarios | [Conformance](40-conformance.md) | Checks record the evidence in section 11 using deterministic fixture lookups and an injected clock. The gates generate descriptions from the rules and resolution evidence. Lookup hops stay on existing checks where possible. New configuration versions get their own expected outlines, trace evidence and clause coverage, with scenarios for forged bindings, unresolved keys and outages. CF-7 still compares events, verdicts and reasons even when the final disposition matches. After a refusal or stop, CF-8 still requires the trace to show no later `message-out` carrying the refused action and no `store` of the refused content. Claims name the configuration version and the evidence for it. |
| Diagram, store row, personal-agent variant, store provenance and comparison captions | [Reference architecture](02-reference-architecture.md) | The diagram and store descriptions show who accepts roots and who resolves and caches evidence. The provenance table and historical captions distinguish these roles. |
| Actor table, steps 3, 4, 10 and 12, forged-source case | [Mortgage domain profile](30-profile-mortgage.md) | The register's answer on authority is separate from discovery of a signer's method. The forged-source case shows the lack of a valid signer binding. |
| Design summary and spec map | [Overview](00-overview.md) | The summary describes direct and framework roots and check-time resolution. The map links to this draft. |
| Stranger and flat-share cases, cross-border cases | [Use cases](35-use-cases.md) | The stories show scoped direct-party approval and resolution along accepted framework paths across borders. |
| T9 | [Requirements](50-requirements.md) | The identity spoofing requirement points to independent signer binding from an accepted root. |
| Trust anchor store description | Paper source (`paper/paper.md`) and generated HTML | The editorial pass describes the store as holding roots with scope and expiry, and describes verification keys as resolved at check time. |

## 11. Trace evidence

- **TA-16. Resolution on a check.** When a check depends on resolution, its `resolution` field
  MUST state the identity and authority questions and their separate results where applicable.
  It MUST show each path from its root, including the hop identifiers, what each answered,
  evidence references or digests, when the evidence was verified and when it expires. It MUST
  show whether cached evidence was reused, when reuse ends and the verification method,
  fingerprint and algorithm used. A failed or incomplete lookup MUST show the path as far as
  it was established and where it stopped. Lookup hops SHOULD be fields on existing checks where
  possible. Existing check ids are kept.
- **TA-17. Reproducible traces.** Conformance runs MUST use deterministic fixture dereferencing
  and an injected clock. The new configurations MUST have their own expected outlines and
  evidence, including an outage without a usable cache. That outline MUST require
  `indeterminate` with `lookup-failed` on the affected check and show that no dependent content
  was stored and no dependent action released.

## Open questions

- Which domains need shorter times than the first version states. A domain profile may set them
  (TA-7, TA-8).
