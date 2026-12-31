<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Usage control

Draft 0.5, 13 November 2026. Layer 5 of the paper's seven gaps.

Revised 15 December 2026 after the review of 12 December 2026: UC-8 binds a domain
profile's default; UC-4a and UC-4b separate the evaluation of terms from the choice of
outcome; UC-7a says how a duty is shown to be discharged; UC-11 names the domain scheme a
configuration fixes; `odrl-rules` states its interchange subset. The changes to
`odrl-rules` are version 0.2 of that profile. Version 0.1 is unchanged: it is the text at
the revision its registry entry pins, and it stays selectable as published (CORE-L-15).

Revised 17 December 2026: UC-4b now separates terms of the message as a whole from terms of
an item, follows section 5.2 of Answerable Decision Semantics for an item, makes an ask for
different terms a MAY (as CORE-IN-10 allows), and keeps the public code of DA-13 for query
refusals, which was an open question then. The `odrl-rules` 0.2 fixtures follow. The
narrowing of `human-approval` is version 0.2 of that profile, as its section now says.

Revised 24 December 2026: UC-4b settles the code a holder sends for a query refused because of
its terms. It is `rule-not-accepted`, as DA-13 says. The open question is closed. No profile
changes, so no profile has a new version.

Revised 28 December 2026: `solid-access-control` has a closed mapping from terms to access
rules, which is version 0.2 of that profile and is Defined. The section on the checks says in one
place who decides whether an item may be passed on. The clauses it names have not changed.

Revised 29 December 2026: `odrl-rules` 0.2 says what a date with no time zone means, and how a
holder states a time limit on a statement it did not sign. It also says what a count counts,
which recipients are named as parties, who the assignee is, and what an agent does that cannot
send the notice a duty to inform asks for. It says what a duty to delete covers, and what the
holder of its own statement still checks. Version 0.2 is not yet in the registry, so no
published version changes.

**Question: what may be done with the data, and who enforces it?**

## What this layer decides

Access control answers "may this party see this". Usage control answers what happens after
that: what the party may do with what it has seen, for how long, and whom it may pass it to.
A bank that gives Sam's agent a balance for a mortgage application does not thereby agree to
the balance being sold to a broker.

A usage control profile says how such terms are written, how they travel with the data, how a
decision is reached from them, and who is in a position to enforce the decision. Terms of use
are attached in both directions: by the party that supplies data, and by the principal when
their agent sends data on.

Nothing in this layer makes misuse impossible. A party that holds data can misuse it. What
the layer provides is that the terms are known, that each honest agent enforces them in code
at its own gates, and that a breach leaves evidence. Whether a breach has consequences is the
accountability layer's question.

## What a usage control profile must define

- **UC-1. The language.** The policy language, the subset of it that is supported, and the
  exact meaning of each action and constraint in that subset. A term outside the subset is
  `indeterminate` (`unsupported-term`), never ignored (SM-3).
- **UC-2. Attachment.** How terms are bound to the data they govern, so that neither can be
  swapped. In the baseline the terms part names the content by digest and both are covered
  by the message proof.
- **UC-3. Staying attached.** How terms stay with data in memory, and how they apply to data
  derived from it (CORE-IN-12). A fact derived from several inputs carries the terms of all
  of them, unless every input's terms grant the derivation lighter terms (DER-22).
- **UC-4. Decision.** How a decision is reached, with at least three outcomes: permitted,
  prohibited, and not decided. Not decided is never treated as permitted (CORE-E-8, CORE-C-3).
- **UC-4a. Evaluation gives a result and a reason, not an outcome.** Evaluating terms is a
  function of the terms, the action, the purpose, the recipient and the time. It returns
  permitted, prohibited or not decided, and with not decided the specific reason:
  `missing-context` when a fact the evaluation needs was not stated, such as the purpose;
  `unsupported-term` when the terms use an action, a constraint, a duty or a purpose the
  receiver does not implement or the configuration does not list (UC-1, SM-3, SM-8);
  `indeterminate-policy` when the terms can be read and still give no answer. When more
  than one applies, the reason is the first in this order: `unsupported-term`, then
  `missing-context`, then `indeterminate-policy`. A purpose that was stated but is not in
  a vocabulary version the configuration lists is `unsupported-term`, never
  `missing-context`. A term the receiver cannot read is `unsupported-term` whether it is
  an action, a constraint or a duty. A duty the receiver can read and cannot keep is not
  a case of not decided: it gives `fail` with `terms-not-acceptable` (UC-4b). A matching prohibition that can
  be read gives prohibited whatever else in the terms cannot be read. The
  evaluation never chooses what the gate does next, and a profile MUST NOT attach a fixed
  outcome to a result of evaluation. The specific reason MUST be kept in the verdict and
  in the record. It MUST NOT be replaced by a more general one.
- **UC-4b. The gate chooses the outcome.** The gate reads the result under the rules of
  Answerable Core and, where claimed, Answerable Decision Semantics. Inbound, for a
  message that is intact, it depends on what the terms are attached to.
  - *Terms of the message as a whole*, such as the terms a request offers for the use of
    what it asks for, or the terms of a statement carried by reference. Prohibited, or a
    prohibition or duty the receiver understands and has established it cannot keep,
    gives the verdict `fail` with `terms-not-acceptable` (CORE-IN-10). Not decided gives
    the verdict `indeterminate` with the reason UC-4a kept; it is never changed to
    `terms-not-acceptable`. In either case the receiver refuses the message, or, where
    the commitments profile in force lets terms be proposed again and the limit on rounds
    is not reached, it MAY instead ask for different terms, naming the term it cannot
    accept or what it would need (CORE-IN-10).
  - *Terms of an item*, a statement in the message. A result other than permitted is that
    item's failure, recorded against the item with the reason UC-4a kept (CORE-C-1b).
    Under Answerable Decision Semantics the outcome for the message follows its section
    5.2. The item is withheld and stays out of memory, and by itself the failure does not
    hold the message up ("Other failures of an item"). Where the item was the only
    evidence of a kind the operation needs, the kind is not covered, and the reply is the
    one ask for more that section 5.2 gives for that, with its reason (usually
    `evidence-missing`); the terms reason stays in the record. An item whose terms use a
    term the receiver cannot read is the exception: the receiver cannot keep terms it
    cannot read, and the message is refused with `unsupported-term` ("Failures of what the
    message carries as a whole" in section 5.2).
  - *What is sent.* The specific reason is the receiver's private finding, and it is
    always kept in the record (UC-4a). The reason code sent to the other party is that
    same code, except where Answerable Core or the data access profile limits what a
    refusal may reveal (CORE-X-1, DA-13). There the receiver sends the public code that
    profile gives and keeps the specific one in the record, and the record entry names
    both. For a subject-scoped query, or a request refused at admission under a grant,
    that public code is `rule-not-accepted` (DA-13), for a failure of terms as for any
    other failure. A code of its own would tell the asker which check failed. Outside
    those refusals,
    `rule-not-accepted`, the registry's code for a rejected derivation rule, MUST NOT be
    sent for a failure of terms.

  Outbound, not decided gives `ask-principal` when the mandate lets the principal or a
  designated approver decide such cases, and stop otherwise (CORE-C-3). Prohibited gives
  stop.
- **UC-5. Who decides.** Which parts of the decision are made by rules in code, which may
  involve a model, and which need a person. Nothing a model says may make the decision more
  permissive than the rules alone.
- **UC-6. Who enforces.** Where the decision is enforced: at the receiver's own gates, at the
  place the data is stored, or both.
- **UC-7. Duties.** How obligations are expressed and discharged, such as "delete after 90
  days" or "tell me if you pass this on", and how discharge is evidenced.
- **UC-7a. Evidence of discharge.** A duty is discharged when the holder has done what it
  says, and two things show it. The holder's record gains an entry that names the duty,
  each item by digest, the time, and what was done. And the holder sends the assigner a
  signed `receipt` that names the same duty and items, when the terms carry a duty to
  inform or the assigner asks. A duty not discharged by its time is recorded as missed,
  and one the holder cannot discharge is recorded as that. A receipt for deletion states
  that the holder deleted its copies and recorded doing so. It is the holder's signed
  word, for which the holder answers (AC-6). It is not proof that no copy exists, and no
  profile in this layer claims to give one.
- **UC-8. Default terms.** The terms a receiver applies when data that needs terms arrives
  with none (CORE-IN-11). The default MUST be at least as strict as "use for the purpose of
  this exchange only, do not pass on". The same floor binds the default a domain profile
  sets (CORE-E-3). A domain default MAY be stricter. It MUST NOT permit `share`, storage
  beyond the end of the interaction, or a purpose broader than `current-interaction`.
  Terms that permit more apply only to an item that carries them (UC-2).
- **UC-9. Conflict.** What happens when the supplier's terms and the receiver's own rules
  disagree. The stricter prevails; if the receiver cannot work under the stricter, it does
  not admit the data.
- **UC-10. Actions are a taxonomy.** The actions a profile supports form a SKOS concept
  scheme, mapped to the actions of the policy language. The scheme has a version, and the
  configuration fixes it (CORE-L-16). Terms are read against that version and no other.
  - *Prohibitions follow the hierarchy of the policy language.* A prohibition of an action
    prohibits that action and every action narrower than it. An action with several
    broader actions is prohibited when any one of them is, at any distance. The hierarchy
    is ODRL's, in which every action is included in `use`. So a prohibition of `use`
    prohibits `share`, and a permission that names `share` does not survive it.
  - *Permissions.* A permission for an action permits the actions narrower than it that
    the fixed version of the scheme lists, except as the next rule says. An action added
    to the scheme later is not covered until the terms are issued again under a version
    that lists it.
  - *Sharing is never inherited by a permission.* The scheme marks the actions that send
    data to a party that does not already hold it: `share`, in the collection
    `https://answerableagents.org/ns/uses/explicit`. Such an action, and anything narrower
    than it, is permitted only by a permission that names that action itself. A permission
    for `use`, or for any other broader action, never permits it. This rule limits
    permissions only. It keeps UC-8 and CORE-E-3: with no terms, and with terms that say
    only "use", nothing is passed on.
  - *Adding actions.* A domain profile, or two agents through the shared meaning profile
    (SM-7), MAY add an action narrower than a supported one.
  - *Actions the receiver does not know.* A permission that names an action the receiver
    does not know permits nothing. A prohibition that names one is read as a prohibition
    of every broader action the receiver knows, not only the nearest. When the receiver
    cannot establish all the broader actions of an action it does not know, it cannot
    establish what the prohibition covers: the result is not decided, never permitted. A
    duty the receiver cannot read is a term it does not implement: the result is not
    decided with `unsupported-term`, and the sender can cure it by writing the duty in
    supported terms (UC-4a, UC-4b). Only a duty the receiver can read and has
    established it cannot keep makes the terms not acceptable.
    An action with no known broader action is `unsupported-term` (UC-1).
- **UC-11. Purposes are a taxonomy.** Purposes form a SKOS concept scheme. A domain profile
  adds its purposes in a scheme of its own, each `skos:broader` a purpose in the common
  scheme or another of its own, and maps each to the Data Privacy Vocabulary where a term
  there fits. The schemes have versions, and the configuration fixes them: one version of
  the common scheme, and one version of each domain scheme whose purposes are used under
  it (SM-8). A purpose from a scheme version the configuration does not list is a purpose
  the receiver does not know, whatever files it holds.
  - A prohibition of a purpose covers that purpose and every purpose narrower than it. A
    purpose with several broader purposes is prohibited when any one of them is, at any
    distance. A receiver MUST check every broader purpose, not one branch.
  - A permission for a purpose covers the purposes narrower than it that the fixed
    versions list.
  - A permission that names a purpose the receiver does not know covers nothing. A
    prohibition that names one is read as covering every broader purpose the receiver
    knows. When the receiver cannot establish all the broader purposes of a purpose, its
    own or one the terms name, the result is not decided, never permitted. The reason is
    `unsupported-term` when the purpose is not in a vocabulary version the configuration
    lists (SM-8), and `missing-context` only when the purpose is listed and a broader
    purpose it names could not be fetched or was not stated.

## Which checks draw on it

Inbound conditions of use: can I accept these terms. Outbound mandate: does my principal's own policy
allow this. Outbound disclosure and conditions of use: do the terms on each item allow sending it
to this recipient for this purpose.

Whether an item may be passed on is for the party that supplies it to declare, in the terms on
the item. It is passed on only where those terms permit `share` for that recipient and purpose.
An item that needs terms and has none, or whose terms say only `use`, is not passed on (UC-8,
UC-10). A holder may tighten the terms and never loosen them (CORE-E-6). A purpose that a peer
states in its message gives no permission to pass anything on.

The receiver of an item that was passed on sees the terms that the last sender attached. It does
not see the issuer's own terms, so it cannot check that nobody loosened them. A later version
of the message format carries the issuer's signed terms with the item. Until then the receiver
has the word of the sender, whose own message is signed and in the record.

## Profiles

<!-- generated:profiles-17 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `odrl-rules` | ODRL terms, rules only | Baseline | ODRL 2.2, a stated subset, three-valued evaluation | Standard | `https://answerableagents.org/ns/profile/usage-control/odrl-rules` |
| `odrl-model-tighten` | Rules, and a model that may tighten | Sketch | ODRL 2.2 plus a model that can only narrow | Research | `https://answerableagents.org/ns/profile/usage-control/odrl-model-tighten` |
| `human-approval` | Human approval | Defined | ODRL 2.2 plus approvals bound to the exact action | This work | `https://answerableagents.org/ns/profile/usage-control/human-approval` |
| `solid-access-control` | Solid access control | Sketch | Web Access Control or Access Control Policy; Linked Web Storage access grants | Community draft | `https://answerableagents.org/ns/profile/usage-control/solid-access-control` |
<!-- /generated:profiles-17 -->

### `odrl-rules`

This section is version 0.2 of the profile. It differs from version 0.1, the text its
registry entry pins, in three ways: an inbound result of not decided is no longer a fixed
refusal with `terms-not-acceptable` (UC-4a, UC-4b); the interchange subset is closed and
stated; and unsupported terms are reported and never ignored. Version 0.1 is not changed
by this text (CORE-L-15). A configuration that selects version 0.1, as `baseline/0.1`
does, keeps the behaviour of the pinned text, which does not meet UC-4a. A configuration
takes this section by selecting version 0.2. Version 0.2 has no description in the
registry on 15 December 2026, so it cannot yet be selected.

Terms are ODRL policies. The supported subset is small on purpose:

| Element | Supported |
|---|---|
| Rules | permission, prohibition, duty |
| Actions | `use`, `read`, `store`, `derive`, `share` (pass to a named party or kind of party), `aggregate` |
| Constraints | purpose, recipient or kind of recipient, date and time, elapsed time, count |
| Duties | delete by a date, inform the assigner on sharing |

Evaluation is in code and gives one of three answers.

- Prohibitions are evaluated first. A matching prohibition gives prohibited.
- Otherwise a matching permission whose constraints are all met gives permitted.
- Otherwise the answer is not decided. A constraint whose value is not known, such as a
  purpose that was not stated, gives not decided with `missing-context`.

That is the whole of evaluation (UC-4a). The outcome is the gate's choice under UC-4b, and
this profile adds nothing to it. In particular an inbound result of not decided is not a
fixed refusal with `terms-not-acceptable`: the verdict keeps the reason the evaluation
gave, and the outcome for the message is the one UC-4b gives for what the terms are
attached to.

What a conformance test asserts, in four fixtures. A `deliver` whose statement carries
terms that constrain the purpose, received for a request that stated none, gives that
item the verdict `indeterminate` with `missing-context`; the item is withheld, and where
it was the only evidence of a needed kind the reply is the ask for more of section 5.2 of
Answerable Decision Semantics, naming the kind. A `deliver` whose statement carries a duty
written with a term outside the subset is refused with `unsupported-term`. A `deliver`
whose statement carries a duty to delete within one day, to a receiver whose description
states that it keeps admitted items for at least seven days, gives that item the verdict
`fail` with `terms-not-acceptable`, naming the duty, and the item is withheld. A request
whose own terms allow a use the receiver's principal does not accept is refused with
`terms-not-acceptable`.

The names in the table are this profile's. On the wire a policy carries the ODRL action.
The scheme `https://answerableagents.org/ns/uses` holds the mapping (UC-10):

| Name here | ODRL 2.2 term | How close |
|---|---|---|
| `use` | `odrl:use` | The same. Every other action is narrower than it, as in ODRL, and a prohibition of it reaches them all. What differs is not the action but this profile's rule for permissions: a permission to `use` does not reach `share` (UC-10) |
| `read` | `odrl:read` | The same |
| `store` | `odrl:archive` | Close. Both mean storage that is not transient, and both take a time limit as a constraint. Here the line is drawn at the end of the interaction, which ODRL does not define |
| `derive` | `odrl:derive` | The same |
| `share` | `odrl:distribute` | Close. Here the recipient is always a named party or kind of party. It is under `use` for prohibitions, and needs a permission of its own (UC-10) |
| `aggregate` | `odrl:aggregate` | The same |
| delete by a date | `odrl:delete`, with a `odrl:dateTime` constraint | The same |
| inform the assigner on sharing | `odrl:inform` | The same |
| purpose | `odrl:purpose` | The same |
| recipient or kind of recipient | `odrl:recipient` | The same |
| date and time, elapsed time, count | `odrl:dateTime`, `odrl:elapsedTime`, `odrl:count` | The same |

ODRL is reused as it is. No action or constraint is minted here beside an ODRL one (MW-2).

How each element is written is fixed, so that two implementations read the same policy the
same way.

- A time limit on a permission to `store`, and the time of a duty to delete, is one
  constraint in one of two forms: `odrl:dateTime` with `odrl:lteq` and an
  `xsd:dateTime`, or `odrl:elapsedTime` with `odrl:lteq` and an `xsd:duration` in whole
  days, counted from the time the receiver admitted the item. "Delete within 90 days" is
  the second form with `P90D`. A receiver MUST evaluate both forms. A holder that passes
  an item on MUST state each time limit to the next receiver in the first form, as the
  instant its own limit ends or an earlier one. It MUST NOT pass on the second form,
  which would start the period again (CORE-E-6).
- The terms inside a statement its source signed stay as the source wrote them. A holder
  that passes such a statement on, and whose signed terms state a limit in the second form,
  attaches terms of its own to that item in its message, covered by the message proof
  (UC-2). They repeat the signed terms with each time limit in the first form. The receiver
  applies both sets, and the stricter prevails (UC-9): attached terms never permit what the
  signed terms do not. It keeps both with the item. A holder that cannot state a limit in
  the first form does not pass the item on.
- A statement can arrive more than once. The agent checks each arrival under the terms that
  came with it, and keeps the terms and the time of the first arrival it admitted. A later
  arrival replaces those terms only when the statement's own source sent it with nothing
  attached: then the terms and the time are those of the later arrival. Once an item has been
  deleted, its next arrival is a first arrival. Another holder's terms never tighten or loosen a
  copy the agent already holds, whatever version of this profile the later message is under. An
  item the agent holds under attached terms leaves only in a message that can carry such terms.
- An item is the statement its source signed, named by the digest of that statement. Two
  statements with the same `id` and different content, or from different issuers, are two items.
  Each has its own terms, its own time and its own duties, and the arrival of one never cancels
  or starts a duty on the other.
- A duty to delete covers the item wherever the agent holds its content: in the context, in what
  it took from the item by a mapping, and in the messages that carried it. The agent finds these
  by the item's digest and never by a value that the item or its sender chose, such as an `id`.
  A message that carried the item loses its content and keeps its digest. The other items that
  came in it stay, as do statements that only name the deleted one, its subject or its issuer.
- The messages that prove an agreement are kept for as long as the agreement needs its proof, so
  they cannot carry an item that must be deleted. A `propose` or an `accept` that carries an item
  under a duty to delete is refused with `terms-not-acceptable`, and an agent does not send one.
  Such an item goes in a message of its own.
- A count is `odrl:count` with an `xsd:integer` that is not negative. On a permission to
  `aggregate` it counts the distinct subjects of the inputs. Many inputs about one subject count
  as one, except in that subject's own consent, where it counts the inputs. On any other action it counts
  how many times the action has been done under that permission, the proposed one included. For
  a subject's consent that is the number of answers released under it. An agent that does not
  keep the number gives `missing-context`.
- A purpose or a recipient is `odrl:purpose` or `odrl:recipient` with one or more IRIs. A
  recipient that is a DID, or that the agent's own trust records hold as a party, is that party
  and nobody else. Any other IRI may name a kind of recipient. Where the agent has not
  established whether the recipient is of that kind, the constraint is not decided, with
  `missing-context`.
- A rule has at most one constraint for each left operand, and a constraint has exactly
  one left operand, one operator and one right operand. `odrl:isAnyOf` and
  `odrl:isNoneOf` take one or more IRIs. Every other operator takes one value.
- These are the only combinations in the subset:

  | Left operand | Operators | Right operand |
  |---|---|---|
  | `odrl:purpose`, `odrl:recipient` | `odrl:eq`, `odrl:neq`, `odrl:isAnyOf`, `odrl:isNoneOf` | IRI |
  | `odrl:dateTime` | `odrl:lt`, `odrl:lteq`, `odrl:gt`, `odrl:gteq` | `xsd:dateTime` with a time zone |
  | `odrl:elapsedTime` | `odrl:lt`, `odrl:lteq` | `xsd:duration` in whole days |
  | `odrl:count` | `odrl:lt`, `odrl:lteq`, `odrl:gt`, `odrl:gteq`, `odrl:eq` | `xsd:integer`, not negative |

  Any other operator, left operand, pairing or datatype is outside the subset
  (`unsupported-term`). That includes a date and time with no time zone. It names a different
  instant on each machine, so it cannot be read: a permission that depends on it permits
  nothing, and a prohibition or duty that depends on it is not decided (UC-4).
- The subset has no term for the rule a permission to `derive` names or for the terms
  its output carries, and none is minted here. Version 0.2 leaves both open. In this
  version they are carried by the consent or grant that holds the policy, as the derived
  data specification and the data access profile define it (DER-22, DA-14), and the
  ODRL policy itself carries only the action, the purpose, the count and the times. A
  policy that states either inside ODRL is outside the subset.

Expected results for representative fixtures, each evaluated at 1 December 2026, 12:00
UTC, for an item admitted on 13 November 2026, 12:00 UTC:

| Terms | Proposed use | Result |
|---|---|---|
| Permission to `store`, `odrl:elapsedTime` `odrl:lteq` `P90D` | Storing | Permitted |
| Permission to `store`, `odrl:dateTime` `odrl:lt` `2026-11-30T00:00:00Z` | Storing | Not decided, `indeterminate-policy` |
| Permission to `aggregate`, `odrl:count` `odrl:gteq` `10` | Aggregating over 9 subjects | Not decided, `indeterminate-policy` |
| Permission to `aggregate`, `odrl:count` `odrl:gteq` `10` | Aggregating over 10 subjects | Permitted |
| Permission to `use`, `odrl:purpose` `odrl:isAnyOf` two IRIs | Use for a purpose narrower than the second | Permitted |
| Permission to `use`, `odrl:count` `odrl:lteq` `"3"^^xsd:decimal` | Any | Not decided, `unsupported-term` |
| Permission to `store`, `odrl:elapsedTime` `odrl:gteq` `P1D` | Any | Not decided, `unsupported-term` |
| Permission to `store`, `odrl:dateTime` `odrl:lteq` `2027-01-31T00:00:00`, with no time zone | Any | Not decided, `unsupported-term` |

An agent that sends its own statement, or one its party issued, is not bound as a holder by the
terms it attaches: it has nobody to inform and no time of admission. Every other check applies to
it as to any item: the purpose of the message, the need for the item, and the principal's rules on
what may be disclosed (UNS-9, CORE-OUT-4).

A reply that carries an item is for the purpose that the request it answers stated. Where the
request stated none, or the reply answers the agreement and not a request, it is for the purpose
that the agreement in effect in the same exchange states. Where there is no such agreement, it is
for the purpose its own action states. Where none of these states one, the check gives
`missing-context` (UC-11). A purpose is never taken from the item, from how the agent came to hold
it, or from another exchange.

The duty to inform the assigner arises only when the item is shared. An agent that cannot send
that notice MAY admit the item and use it, and MUST NOT share it: the proposed sharing gives
`fail` with `terms-not-acceptable`, and no approval waives it.

An agent that implements `odrl-rules` evaluates every element in the first table, in
permissions, prohibitions and duties alike. An agent that evaluates fewer does not
implement this profile in full. It MUST list what it lacks in its description (SM-2), and
it gives `unsupported-term` for the rest, which the sender can cure by writing the terms
again within what the description lists (UC-4b). It MUST NOT ignore such a term or read it
as a narrower one.

What a conformance test asserts: one fixture for each action, each constraint and each
duty in the first table, in each form listed here, is evaluated without
`unsupported-term`, and each fixture in the table above gives the result shown. The
reference implementation does not pass this test
on 15 December 2026: its evaluator for terms on an item reads `use`, `read` and `share`,
the purpose, recipient and date-and-time constraints, and the duty to delete in the
elapsed-time form only.

`derive` and `aggregate` are how a source lets less-restricted answers be made from its
data (DER-22). A permission to `derive` is given for a rule or a class of rule, and the
terms the output carries MAY be stated with it. Both are stated beside the policy and not
in it, as the subset above says. A permission to `aggregate` MAY carry a count constraint: the
smallest number of subjects or inputs the result must cover. Without such a permission, a
derived statement carries the terms of every input.

A subject's consent to a subject-scoped query (DA-14) is a permission to `derive`. Where the rule
aggregates it is also a permission to `aggregate`, and a consent that gives only `derive` does
not cover such a rule. A permission to `use` gives both (UC-10). In the consent the
subject is the assigner, the reader the assignee, the holder's records about the subject
the target, with the purpose, a count and an expiry as constraints. The rule and the terms
the output carries are stated in the consent that holds the policy (DA-14). Where the consent
states no terms for the output, the answer carries a permission to `use` for the consent's
purpose, by its reader, until its expiry, and nothing else: no permission to `share`, and no
count, which limits the holder's answers and not their use. The consent's terms name the holder's
records about the subject as their target. On the answer, a rule with that target is a rule about
the answer.

Purposes are terms from the vocabulary named by the shared meaning profile. A purpose is
matched as written or through a stated narrower-than relation; it is never matched by
resemblance. The narrower-than relation is `skos:broader` (UC-11).

The common purposes are the scheme `https://answerableagents.org/ns/purposes`. Each maps to
a purpose of the Data Privacy Vocabulary (`dpv:`).

| Purpose | Meaning | DPV term |
|---|---|---|
| `service-provision` | Doing what the principal or the other party asked for | `dpv:ServiceProvision`, the same |
| `current-interaction` | The interaction in which the data arrived, and nothing after it. The default of CORE-E-3. Narrower than `service-provision` | `dpv:RequestedServiceProvision`, broader |
| `credit-checking` | Assessing whether a party can pay | `dpv-fin:CreditChecking`, the same. The term is in the finance extension of the Data Privacy Vocabulary, `https://w3id.org/dpv/sector/finance#`, not in its core |
| `marketing` | Promoting products or services | `dpv:Marketing`, the same |
| `research` | Research, including statistics over many subjects | `dpv:ResearchAndDevelopment`, the same |
| `legal-compliance` | Doing what a law or a regulator requires | `dpv:LegalCompliance`, the same |

A domain profile adds its own. The mortgage domain profile's `credit-assessment` is narrower
than its `mortgage-application` and than `credit-checking`. So terms that permit
`mortgage-application` permit `credit-assessment`. Terms that prohibit `credit-checking`
prohibit it, and so do terms that prohibit `mortgage-application`: a prohibition on either
branch applies, and a receiver that looked at one branch only would miss the other. Legal bases are not purposes and are not in this scheme.

The assigner of a policy is the party whose data it is or who supplied it. The assignee is
the receiver: a rule for the receiving agent or for the party it acts for applies to it. An ODRL Offer becomes an Agreement when the commitments profile records its
acceptance.

**Example.** Harbour Bank's balance statement arrives with terms: permission to `use` for
the purpose `mortgage-application`, permission to `share` with a regulated lender for that
purpose, duty to delete within 90 days, prohibition on `share` for marketing. Sam's agent
admits it. Later the core proposes including the balance in a request for an insurance
quote. The conditions of use check finds no permission for that purpose: not decided, so the
action stops, and the record shows which term was missing.

### `odrl-model-tighten`

As `odrl-rules`, and a model reads the context to catch what rules miss, such as a request
whose stated purpose does not match what is being asked for. The model's output can change
permitted to not decided or to prohibited. It can never change an answer in the other
direction, and this is enforced by the order of evaluation: the rules run first and the
model is only consulted on a permitted answer. The model's view and its reason are recorded
as an input to the decision, marked as a model's opinion. Sketch only.

### `human-approval`

*Versions.* The narrowing to the outbound case added on 15 December 2026 is version 0.2 of
`human-approval`. Version 0.1 is the text its registry entry pins (`ans:definedAt`), and it
is unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by it.
Version 0.2 has no description in the registry on 17 December 2026, so it cannot yet be
selected.

As `odrl-rules`, and a use the rules leave not decided goes to a person in one case only:
the decision is outbound, and the mandate lets the principal or a designated approver
decide such a case (UC-4b, CORE-C-3). An outbound case the mandate does not open to a
person stops. An inbound result of not decided is never sent to a person by this profile.
It is handled as UC-4b says. The approval
is bound to the exact action: its digest, the recipient, the purpose and an expiry. An
approval for one action does not carry over to another that looks similar. The request the
person sees is built by the gate from the action itself (CORE-OUT-7).

This profile is the safest and the slowest, and it wears people down if overused. A domain profile
that adopts it should say which decisions are expected to reach a person, and the mandate
should cover the routine ones.

### `solid-access-control`

*Versions.* The mapping and the two rules after it, added on 28 December 2026, are version 0.2
of `solid-access-control`, whose status is Defined. Version 0.1 is a Sketch, which is the
status the table above gives until version 0.2 is registered. It is the text its registry entry
pins (`ans:definedAt`), and it is unchanged (CORE-L-15). Version 0.2 has no description in the
registry on 28 December 2026, so it cannot yet be selected.

The data stays in a pod and the terms are translated into access rules on it: who can read
which resource until when. The translation MUST NOT grant more than the mandate and the terms
allow, and the translated rules name the policy they came from.

The mapping is closed:

| A permission in the terms | Access mode it gives the reader it names |
|---|---|
| `read`, `use`, or `share` with that reader as the recipient | Read |
| Any other permission | None |

A permission gives Read only while every constraint on it is met. A permission with a
constraint that is not met now, or that the pod cannot enforce, such as a count, gives none.
Two constraints are treated in their own way. The end of a period is enforced by withdrawing
the rule, as `by-reference-solid` says. The purpose is checked at the gate against the purpose
of the exchange, and it travels in the terms.

Nothing gives a mode that adds to, changes or deletes a resource, or that changes who may use
it. A matching prohibition gives no rule. Where several policies govern the item, a rule is
given only when each of them allows it, and it ends at the earliest end any of them states.

- An access rule, or a mode in one, that no named permission yields is prohibited. It is never
  left not decided, and an approval cannot add it, because prohibited gives stop (UC-4b). The
  gate works out for itself what the terms and the mandate allow, and compares each translated
  rule with that.
- This profile MUST be configured together with a by-reference data access profile. An item
  sent by value is outside what a pod can enforce.

Enforcement is then at the pod, which refuses a read that the rules do not allow, as well as at
the agent's gate. Access rules express less than ODRL: they can say who may read, and they
cannot say what the reader may do next. The purpose, the duties and every other permission
still travel as terms, in the signed pointer.

## Open questions

- Proof of deletion that does not rest on the holder's word. UC-7a says what a receipt
  shows and what it does not.
- Whether the common purposes above are the right set. They are a small start, mapped to
  the Data Privacy Vocabulary; each domain profile still defines its own beneath them.
- Enforcement inside the receiver, for instance by confidential computing. Out of scope
  here; a profile could add it without changing the checks.
