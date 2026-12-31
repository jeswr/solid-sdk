<!-- AUTHORED-BY Claude Opus 5.6 -->
# Proofs of the guarantees

[Lean 4](https://lean-lang.org) proofs about the guarantees of the
[threat model](../../07-threat-model.md), section 6.

A proof here is about a **simplified model of a run**. It is not a proof of a guarantee as the threat
model states it. [results.ttl](results.ttl) says for each result, in `ans:shows`, what the theorem
does show, and in `ans:leavesOut` what the guarantee says beyond that. No proof says anything about

- the cryptography, which is assumed (ASM-14);
- running code, the reference implementation included. That code does what the clauses say is an
  assumption (ASM-3).

No program checks that the model matches the text. That needs a reader who compares the two.

## What you may say

- For a proved result, state its scope, premises, required model rules and further conditions with
  `ans:shows`. For an applied result, read those from the referenced general row. For a refuted result,
  say what the counterexample demonstrates and under what modelled conditions. Some configurations have
  their own direct results.
- Not "G-1 is proved", "the architecture is proved secure" or "the baseline is proved".
- Nothing about a sentence that has no result. A sentence of a guarantee without an entry for a
  configuration has no result there.

## Reading it

| File | What it holds |
|---|---|
| [Model.lean](Answerable/Model.lean) | What a run is, the checks of the gates, and the assumptions. Read this first |
| `G1.lean` to `G7.lean` | For each guarantee its text, its statement in the model, what is left out, and the proof |
| `G1Needs.lean` to `G7Needs.lean` | Runs that show what goes wrong in the model without a rule or a premise |
| [Identity.lean](Answerable/Identity.lean) | How an identity profile meets ASM-15, and TH-4 |
| [Commitments.lean](Answerable/Commitments.lean) | TH-46 under `signed-offer-acceptance` |
| [Decisions.lean](Answerable/Decisions.lean) | The [decision rules](../answerable-decision-semantics.ttl) of the RDF: at most one outcome for a gate evaluation, and an outbound outcome with a failed check must be `stop` |
| [Configurations.lean](Answerable/Configurations.lean) | What the published configurations change |
| `Generated/` | The decision rules and the configurations, generated from the RDF |
| [results.ttl](results.ttl) | Each result: what it shows, its theorem, its premises and rules, and what it leaves out |
| [premises.ttl](premises.ttl) | What each premise says exactly, and how it differs from the assumption it stands for |

A run is a list of events, newest first. It includes external events, unconstrained core proposals, gate
events and faults. `follows` checks the modelled gate steps, with one switch for each rule in `Rules`,
and separate premises constrain the trace.

## What keeps the proofs honest

- **They are not empty.** For each guarantee there is a run that meets the hypotheses of its theorem
  (`not_vacuous`). These runs belong to the general results, not to a configuration.
- **What a proof uses does something in the model.** For most rules and premises, a run breaks the
  statement when that switch or premise alone is dropped (`needs_...`, `items_need_...` and similar).
  These are witnesses for the switches of the model. They don't show that a clause of the text is
  needed, since one switch can stand for a part of a clause or for several. `KeysAreParties` and
  `DevicesHonest` each stand for more than one assumption and are dropped as a whole. The G-4
  counterexamples illustrate checks that the approval branches of G-2 and G-3 use too. They establish
  failure of G-4 only. There is no separate counterexample for dropping `Ordered`.
- **No `sorry`, and no axioms beyond Lean's own.** [check.sh](check.sh) prints the axioms of every
  theorem and fails on any other. The counterexamples are evaluated by Lean's kernel.
- **The results in RDF name what the theorems have.** CI checks that cited declarations are theorems. For
  directly proved rows it compares recognized premise and switch names and counts remaining hypothesis
  binders. For applied rows it checks the required switches in `rulesOf`. It doesn't check that the words
  of a result match its theorem or the text, or that a witness fits its result.

## The assumptions

| Assumption | In the model |
|---|---|
| ASM-1 | `Mediated` for actions, `MediatedIn` for content |
| ASM-2, ASM-3, ASM-13 | `follows` requires every event to pass the modelled checks for the selected switches. ASM-2, ASM-3 and ASM-13 are reasons to trust that correspondence in a deployment |
| ASM-4 | Not modelled. No statement here is about the agent's own signature |
| ASM-5, ASM-6, ASM-7 | G-1 establishes prior signing for the modelled verified mandate under its signature, key and check hypotheses. Other policy inputs and trust decisions are supplied. Their provenance, appropriateness, honesty and currency are outside these statements |
| ASM-8 | `StateKept` |
| ASM-9 | `ClockTrue`. The clock is exact, which is stricter than "close" |
| ASM-10, ASM-11 | `DevicesHonest` for what is shown, `KeysAreParties` for who signs |
| ASM-12 | `RecordKept`, only for the result that a decision stays in the record |
| ASM-14 | `Unforgeable` for signatures, `DigestExact` and `Collisionless` for digests. A status answer names the mandate itself, where the text names its digest |
| ASM-15 | `KeysAreParties` |
| ASM-16 | `StatusHonest`. For a matching in-force status event and signature, the status key must qualify in the event's prior history for this premise to apply, and the stated time is no later than signing. No earlier withdrawal signature over that mandate may use its designated status key or any key with which the gate verifies the mandate anywhere in the run. ASM-16 in section 5.1 is weaker: the signer reports a withdrawal once they have learned of it. This premise allows no delay, covers withdrawals that were never delivered, and also limits the stated time |
| Not in the table | `Ordered`: in trace order, true event times never decrease |

## Not modelled

- What a value, a choice, an order or a time gives away (TH-24). That compares two runs.
- Roles of approvers, sub-mandates, and conditions of a mandate other than times and amounts.
- Replayed messages, the audience of a message, how a claim was made, and where an item came from.
- How the gate works out what an action depends on, whether an address tells something of the principal's,
  and whether an action completed. The environment of a run (`Env`) or an event gives these.
- Decisions of a person about terms (`human-approval`), so G-2 has no result under `entry-email/0.1`.
- What G-6 says about showing a message to somebody else later.
- The exchange of `public-read/0.1`. Its results are about an abstract read.

Each file and each result says what else it leaves out.

## Running it

With `lean` and `lake` 4.33.0 on the path, `./check.sh` builds everything and lists the axioms. The
[specification tool](../../../../../tools/answerable-spec/README.md) says how to install Lean without
its own hosts, and generates `Generated/` and `Answerable/Results.lean`. After a change to
`results.ttl`, run the tool with `--write proofs`.
