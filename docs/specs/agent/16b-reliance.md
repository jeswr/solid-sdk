<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Reliance

Draft 0.5, 13 November 2026, revised 30 December 2026. Layer 4b. Split out of the
paper's fourth gap (trust frameworks).

The revision of 30 December adds to RL-8 what holds where one approval covers two actions. It
binds a configuration published after it (CORE-L-15). Whether the reference engine's question
already meets it has not been checked.

**Question: how far should I rely on this, for this task?**

## What this layer decides

Authenticity says who made a statement. The trust framework says whether to accept them for
this kind of statement. Neither says how much weight this particular statement should get
now. A balance from Sam's bank is from an accepted authority, but if it is six months old it
is no use for a mortgage. Sam's own note of their salary is authentic and Sam is certainly
entitled to say it, but a payroll record should win when the two differ. A reliance profile
says how such judgments are expressed and made.

It has three parts: how quality is described in a message, how a receiver decides whether
that is good enough for a task, and which statement prevails when two disagree.

## What a reliance profile must define

- **RL-1. Quality information.** What a statement says about itself: when it was made, the
  period it covers, how it was produced (measured, recorded, reported by the subject,
  estimated, derived, produced by a model), and, if the profile uses it, how sure the source
  is.
- **RL-2. Who states it.** Which party states each item of quality information. The source
  states its own method and confidence. The receiver works out age.
- **RL-3. Thresholds.** How a receiver states what a task needs: maximum age, accepted
  methods, minimum confidence. These come from a domain profile or from the receiver's own
  policy.
- **RL-4. Precedence.** The rule that decides between conflicting statements about the same
  thing, and how the outcome is recorded (CORE-IN-14).
- **RL-5. The principal's own statements.** How a principal marks facts they supply
  themselves, including how sure they are and which kind of source should be believed over
  them (CORE-IN-15).
- **RL-6. Carrying it onward.** How quality information stays with a fact in memory and
  travels with it when it is sent on, and how a derived fact gets its quality from its
  inputs (CORE-OUT-11).
- **RL-7. Honesty about confidence.** How a number for confidence was arrived at. A number
  with no stated method MUST be treated as an opinion, and a model's own estimate of its
  confidence MUST be marked as uncalibrated unless a method is recorded.
- **RL-8. A person may choose to rely.** Between people there is often no register and no
  accepted method: one side can show only what it says about itself. A domain profile MAY name
  kinds of claim that a person may choose to rely on. Such a statement is still not
  admitted and never reaches the core. When an action depends on it and the mandate lets
  someone decide, the outbound mandate check leads to step-up authorization with
  `method-not-accepted`. The gate shows the approver the mandate authorizes the statement,
  who made it and that nobody vouches for it (UNS-18, UNS-19). A yes covers that action
  only. This also holds where one approval covers accepting an offer and delivering what it
  needs (CORE-E-7). The request then names the statement for each of the two actions that
  depends on it, and the yes covers only those. A domain profile SHOULD NOT name a kind of
  claim this way when the action pays or discloses personal data to anyone but the person who
  made the statement.

- **RL-9. Methods are a taxonomy.** The methods of RL-1 are a SKOS concept scheme with a
  version that the configuration fixes. A domain profile, or two agents through the shared
  meaning profile (SM-7), MAY add a method narrower than a listed one. A list of accepted
  methods (RL-3) names methods exactly: a method is accepted only when the list names that
  method itself. A broader method on the list does not accept a narrower one. A statement
  whose method the receiver does not know therefore never passes a check of accepted
  methods: the result is `method-not-accepted`. The broader methods of a method are used
  in one direction only, to refuse: a method is excluded when the receiver's policy
  excludes it or any of its broader methods. Falling back to a broader method never makes
  a statement more acceptable than it was.

## How provenance and quality are written

Provenance uses PROV-O as it is. No provenance term is defined here (DER-8, MW-2). A
statement is a `prov:Entity`.

| What a message says | PROV-O | Notes |
|---|---|---|
| The source of a claim | `prov:wasAttributedTo` the source, a `prov:Agent` | A relay that carries the statement is not its source (CORE-M-6) |
| When it was made | `prov:generatedAtTime` | The receiver works out age from this (RL-2) |
| That it was derived, and from what | `prov:wasDerivedFrom` each input | |
| The derivation | `prov:wasGeneratedBy` a `prov:Activity` that `prov:used` each input | DER-8 |
| The rule applied | The activity has a `prov:qualifiedAssociation`, a `prov:Association` whose `prov:agent` is the deriver and whose `prov:hadPlan` is the rule | `prov:hadPlan` is stated on the association, not on the activity |
| Who ran the rule | `prov:wasAssociatedWith` the deriver | |
| When the rule was run | `prov:endedAtTime` on the activity | |
| A value that was mapped or converted (SM-4) | `prov:wasDerivedFrom` the original value, by an activity whose plan is the mapping | |
| A copy of the same statement from an earlier holder | `prov:wasDerivedFrom` the copy it was taken from | `prov:hadPrimarySource` is used only when the thing pointed to came from a party with direct knowledge of the matter. A copy from an earlier holder does not show that |
| The agent acts for a principal (CORE-M-10) | `prov:actedOnBehalfOf` | Says who acted for whom. It shows no authority (CORE-D-3) |
| A model produced it | The activity `prov:wasAssociatedWith` a `prov:SoftwareAgent` | |
| An entry in the record | A `prov:Activity` | The accountability profile defines the rest |

PROV-O has no term for three things, so they are not forced into it. The period a statement
covers is a `dcterms:temporal` value. How sure the source is is a `dqv:QualityMeasurement`
of the Data Quality Vocabulary. The method of production is a concept from the scheme
`https://answerableagents.org/ns/methods`:

| Method | Meaning | PROV-O reading |
|---|---|---|
| `recorded-by-authority` | Taken from the records of the party that is the authority for the claim | Attributed to the authority |
| `measured` | Read from an instrument or a system by the source | Generated by an activity associated with the source |
| `reported-by-subject` | Stated by the party the claim is about | Attributed to the subject of the claim |
| `estimated` | Worked out by the source without a published rule | Generated by an activity. PROV-O cannot say that no rule was applied: a missing plan shows nothing. The method says it |
| `derived` | The result of applying a published rule to other statements | Derived from each input, by an activity whose association has the rule as its plan |
| `model-output` | Produced by a language model or other learned model | Generated by an activity associated with a software agent |

The string on the wire is the method's name, as before. A PROV-O statement says what a
party asserts about where something came from. It is a claim like any other, and the
reliance check decides whether to accept it.

## Which checks draw on it

Inbound reliance. Outbound accountability, which makes sure quality information goes out with each
claim and that a derived or self-reported claim is not presented as first-hand.

## Profiles

<!-- generated:profiles-16b from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `precedence-rules` | Precedence and freshness rules | Baseline | PROV-O for sources; ranked statements | This work | `https://answerableagents.org/ns/profile/reliance/precedence-rules` |
| `stated-confidence` | Stated confidence | Sketch | Data Quality Vocabulary; RDF 1.2 annotations | Draft | `https://answerableagents.org/ns/profile/reliance/stated-confidence` |
| `corroboration` | Two sources must agree | Sketch | | This work | `https://answerableagents.org/ns/profile/reliance/corroboration` |
| `quality-certificate` | Certified quality | Sketch | Data Quality Vocabulary certificates and policies | Draft | `https://answerableagents.org/ns/profile/reliance/quality-certificate` |
<!-- /generated:profiles-16b -->

### `precedence-rules`

No numbers. Each statement carries when it was made, the period it covers and its method,
from this list: `recorded-by-authority`, `measured`, `reported-by-subject`, `estimated`,
`derived`, `model-output`. A domain profile gives, for each kind of claim:

- the methods accepted for a task;
- the maximum age;
- an order of precedence among kinds of source.

The reliance check applies them. A statement that is too old gives `fail` with `stale-data`,
and the agent can ask for a fresh one. A statement by a method the task does not accept
gives `fail` with `method-not-accepted`. When two statements about the same thing differ,
the one from the kind of source higher in the order prevails; the other is kept and marked
`superseded-by-better-source` for that purpose.

A derived claim takes its quality from its inputs, weakest first (DER-20): the time of its
oldest input, and the lowest-ranked method among them. Its method is `derived`, and the
record of the derivation says what it rests on, so "derived from statements recorded by an
authority" and "derived from the subject's own figures" are told apart. A rule that needs
complete inputs and does not have a statement of completeness gives a `partial` result;
the domain profile says, per kind of claim, whether a task accepts one. Otherwise the check gives
`fail` with `completeness-not-established`.

A principal marks their own facts with a rank and, if they wish, a rule:

| Rank | Meaning |
|---|---|
| `preferred` | Use this over other sources unless a rule says otherwise |
| `normal` | Use this when nothing better is held |
| `yield-to` | Use this only until a named kind of source says otherwise, such as "a clinician" |

So Sam can record "my salary is about 52,000" as `normal`, and the payroll provider's figure
prevails when it arrives. A patient can record a health fact as `yield-to: clinician`:
probably right, but take the doctor's word over mine.

**Example.** The mortgage domain profile says income for an application must be
`recorded-by-authority` by a payroll provider or tax authority, no older than three months.
Sam's own figure is `reported-by-subject`. Both are in memory. The application uses the
payroll figure, and the record shows why.

### `stated-confidence`

Each statement can carry a number between 0 and 1 for how sure its source is, with the
method that produced the number and whether the uncertainty is about the world or about the
source's knowledge of it. A receiver sets a threshold per task. RL-7 applies: a confidence
with no method does not meet any threshold, and a model's own estimate is recorded as
uncalibrated. There is no standard property for confidence; the profile uses quality
measurements from the Data Quality Vocabulary attached to individual statements. Sketch
only.

### `corroboration`

A claim is relied on only when two sources that are independent of each other agree within
a stated tolerance. The profile defines what counts as independent: two statements derived
from the same record are one source. It suits claims where no single authority exists.
Sketch only.

### `quality-certificate`

A third party certifies that a data set or an index meets a stated quality policy, such as
"accurate, up to date and complete". The receiver accepts the certifier through its trust
framework profile and then relies on records from the certified source without checking each
one's quality. It suits bulk data and indexes. Sketch only.

## Open questions

- A shared list of methods (RL-1) across domains. The one above is a starting point.
- How quality combines through a derivation: the weakest input, or something finer.
- Whether precedence should ever be settled by a model. The baseline says no: the rules are
  code, and a case the rules do not settle is `indeterminate`.
