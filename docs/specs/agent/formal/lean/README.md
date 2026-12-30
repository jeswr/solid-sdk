<!-- AUTHORED-BY Claude Opus 5.6 -->
# Proofs of the guarantees

[Lean 4](https://lean-lang.org) proofs about the guarantees of the
[threat model](../../07-threat-model.md), section 6.

A proof here is about a **model of a run**. It says: in every run of this model in which the agent
follows the clauses and the named assumptions hold, the guarantee holds. It says nothing about

- the cryptography, which is assumed (ASM-14);
- running code, the reference implementation included. That code does what the clauses say is an
  assumption (ASM-3);
- anything listed below as not modelled.

It is only as good as the match between the model and the text. No program checks that match, so the
statements need a reader who compares them with the text.

## Reading it

| File | What it holds |
|---|---|
| [Model.lean](Answerable/Model.lean) | What a run is, the checks of the gates, and the assumptions. Read this first |
| `G1.lean` to `G7.lean` | For each guarantee its text, its statement in the model, what is left out, and the proof |
| `G1Needs.lean` to `G7Needs.lean` | Why each rule and each assumption is needed |
| [Identity.lean](Answerable/Identity.lean) | How an identity profile meets ASM-15, and TH-4 |
| [Commitments.lean](Answerable/Commitments.lean) | TH-46 under `signed-offer-acceptance` |
| [Decisions.lean](Answerable/Decisions.lean) | The [decision rules](../answerable-decision-semantics.ttl) of the RDF: one outcome, and no action after a failed check |
| [Configurations.lean](Answerable/Configurations.lean) | The guarantees under each published configuration |
| `Generated/` | The decision rules and the configurations, generated from the RDF |
| [results.ttl](results.ttl) | Every result with its theorem, its assumptions and what it leaves out |

A run is a list of events, newest first. Other people, other agents and the network can add any event.
The core can propose anything. Only the gates of the agent are bound, by one switch for each rule in
`Rules`.

## What keeps the proofs honest

- **They are not empty.** For each guarantee there is a run that meets every hypothesis and in which
  an action goes out (`not_vacuous`).
- **What a proof uses is needed.** For each rule and each assumption that the proof of a guarantee
  uses, a run breaks the guarantee when only that one is dropped (`needs_...`, `items_need_...` and
  similar). `KeysAreParties` and `DevicesHonest` each stand for more than one assumption and are
  dropped as a whole. Two things have no counterexample of their own: the rules on approvals in the
  exception of G-3, which is stated through G-4 and shown there, and the order of time.
- **No `sorry`, and no axioms beyond Lean's own.** [check.sh](check.sh) prints the axioms of every
  theorem and fails on any other. The counterexamples are evaluated by Lean's kernel.
- **The results in RDF fit the theorems.** The build fails when `results.ttl` names something that is
  not a theorem. It also fails when a general result lists other assumptions than its theorem has.

## The assumptions

| Assumption | In the model |
|---|---|
| ASM-1 | `Mediated` for actions, `MediatedIn` for content |
| ASM-2, ASM-3, ASM-13 | Together `follows`: the agent does what the clauses say |
| ASM-4 | Not modelled. No statement here is about the agent's own signature |
| ASM-5 | Not assumed. It follows from ASM-10, ASM-14 and ASM-15 for mandates. Other policies are given |
| ASM-6, ASM-7 | Not usable. The statements speak of what a mandate and the trust state say, and not of whether that is what the principal meant |
| ASM-8 | `StateKept` |
| ASM-9 | `ClockTrue`. The clock is exact, which is stricter than "close" |
| ASM-10, ASM-11 | `DevicesHonest` for what is shown, `KeysAreParties` for who signs |
| ASM-12 | `RecordKept` |
| ASM-14 | `Unforgeable` for signatures, `DigestExact` and `Collisionless` for digests |
| ASM-15 | `KeysAreParties` |
| Not in the table | `StatusHonest`: whoever signs status answers is honest about when, and stops saying "in force" after a withdrawal. Section 5.2 says this in prose |

## Not modelled

- What a value, a choice, an order or a time gives away (TH-24). That compares two runs.
- Roles of approvers, sub-mandates, and conditions of a mandate other than times and amounts.
- Replayed messages, the audience of a message, and how a claim was made.
- Decisions of a person about terms (`human-approval`), so G-2 has no result under `entry-email/0.1`.
- Optional items in the decision rules. The rules in the RDF read every verdict of a run, and the text
  leaves out the verdict of an optional item, so `Decisions.lean` is about the RDF there.
- What G-6 says about showing a message to somebody else later.

Each file and each result says what else it leaves out.

## Running it

With `lean` and `lake` 4.33.0 on the path, `./check.sh` builds everything and lists the axioms. The
[specification tool](../../../../../tools/answerable-spec/README.md) says how to install Lean without
its own hosts, and generates `Generated/` and `Answerable/Results.lean`. After a change to
`results.ttl`, run the tool with `--write proofs`.
