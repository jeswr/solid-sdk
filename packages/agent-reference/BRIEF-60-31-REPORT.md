<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-31) -->
# Brief 60-31 report

## Changes

- **sst-ans.102, F1 and F2.** Added AC-10 through AC-16, the regulator-claim and
  CORE-L-13 additions, and the witness-memory open question. Updated the reference README
  and `verifyLedgerRange` documentation and scope. The range verifier checks chain integrity
  and statement continuity from the subject's claim in the anchor. A whole-ledger check
  starts from the ledger's own activation history.
- **M2, F3.** Extracted the runtime's activation verifier and used it in the forum for every
  disclosed V2 activation, including in a range from genesis. The forum resolves the recorded
  key ID from its trust store's actor-role pins and requires the pin to identify the segment's actor
  and party. A separately pinned statement key works alongside the actor's export key.
  The shared verifier checks the recorded key thumbprint, JWS type and signature, payload
  digest, statement ID, issuer, and key ID. The forum reports
  `invalid implementation activation signature` with the activation's sequence.
- **M3, F4.** The forum compares a terminal receipt's optional statement digest with the
  statement sealed into the last entry. A discrepancy yields
  `terminal implementation statement mismatch` with the terminal sequence.
- **M1, F5 and F6.** M1 remains deferred. An omitted anchor digest still permits legacy-form
  rows until a disclosed activation. A witness still copies any offered statement value
  into its signed receipt, and the forum schema rejects malformed digests. Daemon anchor
  calls still omit the statement, and self-signed daemon receipts fail the peer-witness
  requirement.

AC-14 gained one sentence about the forum's activation-key check. The README describes
that check and the terminal comparison, and identifies which receipt may omit the digest
in the legacy case. The other proposed wording is reproduced below with line wrapping
adapted to the files.

## Verification

The branch starts at `46720ce70`, which matches `origin/main` and the design's line
references. The local `main` ref points to an older tree. The cited implementation,
engine, daemon, tests and documentation were checked on the branch before edits.

Before the production changes, the forum-range and implementation-statement suites had
**33 passes and 9 expected failures**. All seven M2 refusals failed because the forum admitted the range
with a missing JWS, bad signature, wrong signed payload digest, wrong issuer, malformed
inline JWK, peer key, or unpinned key. The M3 mismatch test failed because the forum
admitted the range. The scope test failed because the old string omitted the statement
limits. The compatibility tests passed on that run and their results are included below.

| Design test | Coverage |
| --- | --- |
| 1–2 | AC-13 legacy rows after a statement-free anchor pass at the chain and forum levels. With a stated anchor they fail, as does the full chain. |
| 3 | AC-13 refuses V2 rows with neither an anchor digest nor an activation. A valid first activation establishes the statement. |
| 4 | AC-12 accepts a claimed anchor digest in a range and rejects the corresponding full chain that lacks an activation. |
| 5 | AC-10 verifies the witness receipt signature and checks the claimed digest and omitted member cases. The malformed-digest witness change is deferred with F5. |
| 6 | The range verifier rejects malformed anchor digests and any stated genesis anchor. |
| 7–8 | AC-14 pins form-only chain verification, the forum's seven refusal cases, and successful verification with the subject's separately pinned key. |
| 9 | AC-15 retains the redacted-activation failure and checks that an anchored runtime export discloses both activations in full. |
| 10 | AC-16 rejects a mismatching terminal statement and accepts a matching or absent statement. |
| 11 | The range scope names the limits on anchor activation and signature evidence. |

The forum-anchor and range-continuity cases from the round-three probes are exercised
through the package's Vitest fixture and verifier entry points.

- `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs` passed.
- `npx tsc --noEmit -p tsconfig.json` passed with the tests included.
- `node scripts/check-no-trace-change.mjs` passed for `mortgage-core` and `pay-an-invoice`.
  Each run reported 295 runnable paths, zero disagreements, and five blocked paths in the
  manifest. The trace, outline and manifest files match the base revision.
- In-memory runs matched all ten recorded outlines across `fee-dispute`, `onward-leak`,
  `mortgage-claim`, and both mortgage accountability configurations
  (`accountability-regulator-claim` and `accountability-reputation-post`).
- Vitest used `--maxWorkers=1` and `NODE_OPTIONS=--max-old-space-size=2048` throughout.
  The focused forum, ledger, implementation-statement, record audit and RDF, labels,
  and JSON-LD fixture suites passed all **173 tests** across ten files. This includes all
  27 tests in `test/forum-range.test.ts` after the changes.
- A second batch passed all **715 tests** across 48 additional keyword-matching files,
  including regulator claims, reputation posts, runtime release, and confinement across
  all scenario configurations.
- `test/complete-model.test.ts` and `test/record-corpus.test.ts` each passed in a separate
  run. The record corpus checked 36,191 entries from 461 ledgers over 91 paths.
- `vitest run --maxWorkers=1 test/engine.test.ts -t "data contracts"` passed all five
  selected tests.
- The initial broad keyword sweep stopped producing output after a worker exhausted the
  heap. I interrupted that run and split the selection into smaller runs. The isolated
  `test/state-file-format.test.ts` suite reproduced the 2 GiB heap exhaustion on both the
  working tree and an `origin/main` snapshot. The worker completed 22 of 43 tests in the
  working tree and 21 of 43 on the base before exiting. The full state-file suite remains
  unverified at the required heap limit.
- Biome at error level passed on all five changed TypeScript files. The changed Markdown
  passed whitespace checks, and `git diff --check` passed.

## Spec and documentation wording

The following quotations reproduce the additions and replacement text as landed.


### I-1, `19-accountability.md` under `local-ledger`

> #### Showing part of a record
>
> A party does not have to show its whole record. It can show a **range**: the entries that
> follow one point of its record, up to a later point. A **point** is a sequence number and
> the chain digest of the entry at that number. The first point is the **anchor** and the last
> is the **terminal**. The party whose record it is, is the **subject**.
>
> A range counts only when it is **witnessed**: the other party to the exchange has signed a
> receipt for the anchor and a receipt for the terminal. A receipt names the subject and the
> point, and the terminal's receipt also names the anchor it closes. A receipt that the
> subject signed for its own record is not a witness's receipt. A range that starts at the
> beginning of the record has no anchor receipt and needs only the terminal's.
>
> Each entry is sealed together with the digest of the statement of what the agent runs
> (CORE-L-13), so the digest cannot be changed without breaking the chain. An **activation
> entry** is the entry that brings a new statement into force. It carries the signed
> statement, and it is always written by the gate, never by the core. Entries written before
> statements were sealed in name no statement.
>
> A verifier reads a range in order and keeps one value, the statement in force. It starts as
> the digest in the anchor receipt, or as nothing when the receipt has none. An activation
> entry replaces it. Every other entry must name exactly it. An entry that names no statement
> is accepted only while nothing is in force.
>
> - **AC-10. What the witness signs.** A witness is shown a point, not the entries behind it.
>   Its receipt shows that the subject presented that point to it, at or before the time in
>   the receipt. When the receipt carries a statement digest, the digest is the subject's own
>   claim about what was in force at the point. The witness has not checked it and cannot. A
>   verifier MUST NOT treat a receipt as the witness's opinion of the subject's software, or
>   of any entry.
> - **AC-11. What a witnessed range shows.** When both receipts verify and the entries chain
>   from the anchor to the terminal, a verifier MAY conclude that:
>   1. the entries shown are the entries the subject's record held between the two points
>      when the terminal was witnessed, in that order, with none changed, added or removed
>      since;
>   2. the subject fixed the statement digest in the anchor receipt, or the absence of one,
>      no later than when the witness signed, and cannot change afterwards which statement
>      the entries after the anchor are attributed to;
>   3. every entry in the range names the statement in force at its position, as the range
>      itself establishes it: from the anchor receipt, then from each activation entry in turn.
> - **AC-12. What it does not show.** A verifier MUST NOT conclude from a witnessed range that:
>   1. an activation entry for the anchor's statement exists before the anchor, or that the
>      statement was ever signed. Only the subject's whole record shows that;
>   2. the statement in the anchor receipt was in force at the anchor, as opposed to being
>      what the subject said was in force;
>   3. any statement is true of the software that ran;
>   4. anything about entries before the anchor or after the terminal (CORE-R-4);
>   5. the record shown is the only record the subject keeps.
> - **AC-13. An anchor receipt with no statement.** When the anchor receipt carries no
>   statement digest, the range starts with nothing in force. Entries that name no statement
>   are then accepted up to the first activation entry in the range, and an entry that names
>   a statement before that activation makes the range fail. From such a range a verifier
>   MUST NOT conclude that no statement was in force at the anchor. A subject that had
>   already brought a statement into force can obtain a receipt without the digest. A verifier
>   that needs to rule this out MUST require the digest in the anchor receipt, or MUST refuse
>   a range in which an entry after the anchor names no statement.
> - **AC-14. Activation entries in a range.** Chain verification checks the form of an
>   activation entry: that it is sealed with the statement it brings into force, and that the
>   core did not write it. That check does not show that the statement was signed. A verifier
>   that relies on which statement was in force, for example to decide who built or operates
>   the agent (`vendor-fault`), MUST also verify the signed statement in each activation
>   entry it relies on: that the signature is valid under the subject's statement key, that
>   the signed content has the digest the entry names, and that its issuer is the subject. A
>   verifier that has not done so MUST describe the statement as named by the subject, not as
>   signed. The reference forum verifies every disclosed activation entry using a key it has
>   pinned for the subject.
> - **AC-15. Activation entries are shown.** A subject that shows a range MUST show every
>   activation entry in it in full, and MAY withhold the content of other entries that the
>   case does not concern, leaving their seals. A range therefore reveals when the subject
>   changed what it runs between the two points. An activation entry whose content is
>   withheld does not bring a statement into force.
> - **AC-16. The terminal receipt.** The statement in force at the end of a range is the one
>   the last entry names. A statement digest in a terminal receipt adds nothing to it. If a
>   terminal receipt carries one, the verifier MUST check that it equals the digest the last
>   entry names, and MUST refuse the range when it does not.
>
> **Example.** North Bank's agent brings statement S into force at entry 40, then writes
> entries 41 to 60. Sam's agent witnesses the record at entry 45, and again at entry 60 for
> their conversation. North Bank later shows a forum entries 46 to 60. If the first receipt
> carried S, the forum can say: these fifteen entries are unchanged since Sam's agent saw the
> end of them, each is attributed to S, and North Bank committed to S by the time of the first
> receipt. The forum cannot say that entry 40 exists, that S was signed, or that S describes
> what North Bank ran. If the forum needs the second of these, it asks for a range that
> includes entry 40 and verifies the statement in it (AC-14).

### I-2, `19-accountability.md` under `regulator-claim`

> What a range of
> entries shows about the statement of what the agent runs is limited as AC-11 to AC-14 set out.

### I-3, `01-core.md` CORE-L-13

> An entry that names a statement shows which statement its writer attributed the entry to.
> It does not show that the statement was signed or is true; the accountability layer says
> what a reader of the record may conclude (AC-10 to AC-16).

### I-4, `19-accountability.md` open questions

> - Whether a witness should keep the last statement digest each subject disclosed to it, and
>   refuse to sign a later receipt that omits it or goes back to an earlier one. That would
>   close the gap in AC-13 without the forum having to guess.

### I-5, `verifyLedgerRange` doc comment

> The caller verifies the receipt for the anchor. `anchorStatement` is the digest
> in that receipt: the subject's own claim, which the witness signed without checking.
> This function shows that the entries agree with it, or with activation entries inside
> the range. It does not show that an activation of it exists before the anchor, and it
> checks an activation entry's form, not its signature. With no `anchorStatement`, entries
> that name no statement pass until the first activation in the range (spec AC-10 to AC-14).

### I-5, `verifyLedgerRange` scope

> "chain integrity of the entries after an attested anchor, and agreement of their statement digests with the anchor's and with activations in the range; does not establish entries before the anchor or after the last one, that the anchor's statement was activated, or that any activation is signed"

### I-6, `README.md` under Durable evidence ledger

> A range shown to a forum proves less about the implementation statement than the whole
> record does. The peer's anchor receipt carries the statement digest that the subject gave
> it. The peer cannot check it. `verifyLedgerRange` shows that the entries after the anchor
> are sealed under that digest, or under one that an activation entry in the range brings into
> force. It does not show that the anchor's statement was ever activated, and it does not
> verify the signature inside an activation entry. The forum verifies every disclosed
> activation using a key it has pinned for the subject. If the terminal receipt carries a
> statement digest, the forum requires it to match the last entry's. If the anchor receipt
> has no digest, entries without a statement pass until the first activation in the range.
> See AC-10 to AC-16 in `docs/specs/agent/19-accountability.md`.

## Review fix (lead)

The GPT security review of #731 (`reviews/731-witness-review.md`, FAIL) found:

- **Medium, fixed.** A malformed activation JWS whose header `typ` cannot be turned into a
  string made `verifyCompact` throw while building its error text, so the forum rejected the
  call with an exception instead of returning `evidence-invalid`. `verifyCompact` no longer
  stringifies a non-string `typ` or `alg`, and `verifiedImplementationRecord` turns any
  verifier exception into `false`. The new `hostile-typ` case fails without both changes.
- **Medium, documented.** A runtime that signs statements with a dedicated `gateKey` needs
  that key pinned at the forum. AC-14 and the README now say so; the forum does not trust the
  inline key, because the submitter supplies it.
- **Low, fixed.** AC-14 now says what a verified activation shows (a pinned key signed that
  digest, identifier and issuer) and what it does not (which component wrote the entry, or
  that the statement is accurate). AC-15 now says a range shows changes of statement, not
  every activation, because a withheld activation that repeats the statement in force looks
  like any other withheld entry.
- **Tests added.** Activations signed by a key pinned for the same actor but another party,
  or the same party but another actor; a well-formed inline key whose thumbprint does not
  match the key ID; and a terminal receipt naming a statement when the last entry names none.
  The trust store already refuses one subject pinned with two roles, so an issuer-role pin
  for the subject cannot be set up.
