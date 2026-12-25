<!-- AUTHORED-BY Claude Opus 5.6 -->
# A second checker for received Answerable messages

A Python program that reads the messages recorded in `packages/agent-reference/traces`, judges each one
from the draft specifications in `docs/specs/agent`, and compares its verdicts with the ones that the
reference implementation recorded. The explanation of each difference, and what the specifications
leave out, are in [FINDINGS.md](FINDINGS.md).

## How independent it is

It is a separate program in another language. It uses `cryptography`, PyLD, rdflib and pySHACL, and
shares no code with the reference implementation. It is not an independent implementation in the usual
sense:

- The same family of models wrote the specifications, the reference implementation and this program.
- Its author states that the reference implementation's checking code and tests were not read. Nothing
  in the repository can prove that.
- The scenario files, the domain profiles, the context and the shapes it uses are the reference
  package's own files (`scenarios`, `profiles`, `vocab`).
- The way the public test keys are derived was read from the source of the reference implementation
  (`src/reference/keys.ts` and three labels in its driver). The message of the first commit says
  "Written from docs/specs/agent only", which is wrong on this point.
- The specifications do not give the full layout of a message. The rest was read from the context and
  from recorded messages.
- The recorded verdicts were known while it was corrected. The record of changes below says what each
  correction did to the counts.
- It only reads. It has never exchanged a message with the reference implementation.

## Numbers

336 recorded runs, of which 287 have a received message. Compared at commit `9cf7ee0d5` (traces last
changed in `4b5a6298c`, specifications in `6eb63ad6f`). `compare.py` prints every number in this section.

**The recorded runs hold few refusals, so agreement alone says little.** A program that admits every
message would score higher than this one on three of the four checks and the same on the fourth.

| Check | Same reason | A program that admits everything | Refused by the reference | Same reason | Refused, any reason | Admitted here |
|---|---|---|---|---|---|---|
| Integrity | 2,915 of 3,199 (91.1%) | 3,179 (99.4%) | 18 | 10 | 12 | 6 |
| Source of a claim | 763 of 834 (91.5%) | 829 (99.4%) | 5 | 4 | 4 | 1 |
| Representation | 1,112 of 1,213 (91.7%) | 1,112 (91.7%) | 99 | 0 | 0 | 99 |
| Fitness of a claim | 809 of 882 (91.7%) | 875 (99.2%) | 4 | 2 | 2 | 2 |

The columns after the third count only messages that the reference implementation refused, or for which
it asked for more. This program also refuses messages that the reference admits: 149 at integrity, 70 at
source and 68 at fitness. All of those lack an input that no file records.

**The messages repeat.** 3,199 received messages are 3,056 distinct by their bytes, 1,380 once ids,
times, digests and signatures are removed, and 562 once the name of the configuration is removed too.
The review, with another normalization, counted 928.

**Signatures.** 2,987 distinct messages are signed. The signature verifies on 2,973. Of the other 14,
the reference implementation refuses 4, and 10 come from or go to a party that the scenario file does
not describe. 94 distinct statements of representation and 262 distinct signed claims also verify.

**Never exercised.** No recorded message led this program to give `malformed`, `bounds-exceeded`,
`configuration-mismatch`, `lifetime-too-long` or `disallowed-header`; for a representation,
`representation-invalid` or `representation-expired`; for a claim, `bad-signature`, `evidence-invalid`,
`status-withdrawn`, or a missing time. Only the tests here exercise those checks.

**Causes of the disagreements**, assigned by this program's author after reading each kind:

| Check | Specification gap | Missing from the trace | Checker error or gap | Reference error |
|---|---|---|---|---|
| Integrity (284) | 131 | 152 | 1 | 0 |
| Source (71) | 0 | 70 | 1 | 0 |
| Representation (101) | 0 | 1 | 100 | 0 |
| Fitness (73) | 0 | 68 | 5 | 0 |

"Reference error: 0" means that none was found, not that there is none.

## What it checks

- **Reading and integrity.** Limits, strict parsing, pinned contexts, undefined names, the proof (`jws`
  and `eddsa-rdfc-2022`), the shapes, the sender's key, the configuration, a step down within a
  conversation, the audience, the time window, and replay.
- **A statement of representation** under `mandate-signed`: who signed it, for which agent and key, for
  which operation, until when, and that the message shows what was signed.
- **A signed claim**: its signature and issuer; whether the source is accepted under `register-chain` or
  `pinned-list`; and the methods and maximum age under `precedence-rules`.

## Limits

- It does not check conditions of use, agreements, mandates and their status, approvals and their
  level, payments, records, transports, the readable copy of an email, selective disclosure, attachments
  (their bytes are not in the trace), order of precedence, completeness, or a claim's own `validUntil`.
- **The clock is inferred** as the latest `createdAt` seen in the run, since the traces do not record
  when a message arrived. For 2,940 of the 3,036 messages that passed, that is the message's own
  `createdAt`, so its time window could not fail.
- **The accepted configurations** are those the scenario lists for a party or, where it lists none, the
  run's own and the baseline. That is an assumption. 139 messages use a configuration named in no input file
  and are refused here.
- **The registers** are taken from the scenario file. The signatures on their answers are not in the
  trace, and every agent is assumed to accept the scenario's one root.
- Limits on size, depth, nodes and canonicalization are this program's own numbers, because the
  specifications give none. Without a number for the lifetime it never gives `lifetime-too-long`.
- CORE-IN-1 puts `expired` before the audience for a public request; CORE-E-1a and CORE-IN-2a put the
  audience first. This program follows the second order. No recorded message depends on it.
- A statement of representation signed with another key of the same party, such as its key for issuing
  claims, is accepted: `mandate-signed` asks for a key that the principal controls.

## Running it

```sh
pip install -r requirements.txt
python3 -W ignore -m unittest      # 53 tests, about 6 seconds
python3 compare.py                 # about 1 minute on 4 cores; --no-shapes takes about 20 seconds
python3 compare.py --json rows.json    # every message with both verdicts
python3 mutate.py                  # about 8 minutes on 4 cores
```

`mutate.py` removes or weakens one check at a time, 128 in all, and the tests notice every one. That shows
that each check is tested, not that the checks are right. No CI job runs these commands.

## Record of changes

"Exact" is the number of messages with the same integrity reason in both programs.

| Date | Change | Why | Effect |
|---|---|---|---|
| 24 December 2026, `a07908510` | First version, integrity only | Written before any comparison | Exact 2,669 of 2,982. Nine runs end in an exception and are not counted. No output was saved then; the review rebuilt this result with the later `compare.py`, and it was repeated for this table |
| 24 December 2026, `92478534b` | A proof may omit its payload | 134 such messages were refused as `bad-signature`; their signatures verify over the canonical document. The specifications do not say so (FINDINGS.md, 1) | About 139 more |
| Same commit, not disclosed then | Names that a configuration gives to parties | 27 messages had another sender name, as a DID | About 28 more |
| Same, not disclosed then | Parties and source rules changed by a configuration | The loader ignored them | About 5 more |
| Same, not disclosed then | Other forms of evidence are passed over, not an exception | The nine runs above | Those runs are counted |
| Same | An identical retry gets no second verdict | CORE-IN-2a | None |
| Same | Checks of representation and claims | New | Exact 3,023 of 3,199. The first report did not say that this program refused a source in 369 messages where the reference accepted it, nor give the 18 refusals or the 99.4% |
| 24 December 2026, after the review | Accepted configurations come from the scenario files | They had been inferred from what the reference let the receiver send, which is circular. `--infer-accepts` restores that | 120 fewer. With the option, exact is 3,035 (94.9%) |
| Same | `requires` and `extends` are followed | A party had been called undescribed and is in the scenario file | 10 more; 10 others become the known difference on public requests |
| Same | A retry without a verdict from either program counts as agreement | Neither gives one | 2 more |
| Same | The operation is read from the message body | The check had read a field that no message has, and never ran (CORE-E-13) | One message is now `representation-out-of-scope`; the reference refused it earlier, as `unsupported-operation`, so it is not compared |
| Same | The registers are consulted after the principal's own list | CORE-IN-4 and the text of `register-chain`; only the first step had been written | Source: 763 of 834 agree. Without the registers, 515 |
| Same | A run under a trust, reliance or authority profile that this program does not cover is not compared | Its rules are not those written here | Fewer messages compared |
| Same | The shapes cover nested parts, and run by default | The option used had skipped them | None. Every message that reached the shapes conforms |
| Same | Exact names of configurations, one audience, zones on times, proof purpose, suite and expiry, statement type and key, what is shown against what is signed, limits, no exceptions | The review's attacks | None on the recorded messages |
| Same | Undefined values of `type` and relative identifiers are refused | MW-7 and MW-11. PyLD had resolved them against `http://example.org/base/` | None on the recorded messages |

The four effects in `92478534b` were measured by the review, each taken out alone. Those after the review were
measured the same way, from the present program.
