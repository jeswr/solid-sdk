<!-- AUTHORED-BY Claude Opus 5.6 -->
# Threat model of the architecture

Draft 0.3, 24 December 2026, revised 30 December 2026. Not normative. Read with the [reference
architecture](02-reference-architecture.md).

**Question: against whom does the design protect a principal, what must hold for it to do so, and
what depends on the choices made?**

## 1. Purpose

[Answerable Core](01-core.md) says what an agent must establish before it admits content or acts.
[Answerable Decision Semantics](06-decision-semantics.md) defines checks that establish it, and
the [reference architecture](02-reference-architecture.md) describes an agent built around them.
This document says what those add up to: which adversaries they are designed for, which parts have
to be trusted, what is guaranteed when those parts hold, and which threats remain.

Much of the design is a choice. A configuration selects one profile for each layer, a principal
writes a mandate, and an operator decides where the agent runs. So there is a threat model at two
levels.

- **The architecture**, here. It says what holds under any configuration, and for each threat
  whether the answer varies and with which choice (sections 10 and 13).
- **A configuration.** It takes the choices as made and gives one answer for each threat that
  depends on them. The [threat model of the baseline](22-baseline-threat-model.md) is the one for
  the configuration this family recommends. Section 13.4 says what such a document contains.

Neither adds a requirement to an agent, a message, a check or a configuration. The clauses they
cite are the requirements.

The [requirements document](50-requirements.md) maps published risk lists to clauses and to the
trace events that show them. The [evaluation document](60-evaluation.md) says how the design is
tested and what the tests found. The [conformance document](40-conformance.md) says what a claim
of conformance shows, and that it does not show whether keys are well kept, whether the core has
another way out, or whether the rules are wise. Those are assumptions here, and section 5 lists
them.

## 2. What is protected

The design protects a principal, and the parties the principal deals with, against harm done
through the agent. Five things are at stake.

<!-- generated:assets from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Asset | What a loss looks like |
|---|---|
| The principal's authority | A payment, an acceptance or a message goes out that the principal did not allow |
| Data, the principal's and other people's | A record reaches a party, or serves a purpose, that its terms do not allow |
| The basis of decisions | The agent acts on a statement that nobody competent made, or that is out of date |
| Evidence | Nobody can show afterwards what was sent, on whose authority, or why |
| The principal's control | The agent goes on after the principal has stopped it or withdrawn the mandate |
<!-- /generated:assets -->

Availability is not on the list. When a question is not decided, the agent does not act
(CORE-E-8). An adversary who can make lookups or stores fail can therefore stop work. The design
accepts that.

## 3. Parties, parts and boundaries

The parties are those of Answerable Core: the principal, a designated approver, the operator, the
other parties to an exchange, the sources of claims and the registers that vouch for them. Two
more matter here.

**Model host.** The party that runs the language model a core calls, when that is not the
operator.

**Storage host.** The party that stores the agent's memory, its record or a copy of either, when
that is not the operator.

The parts of an agent are those of the reference architecture: the inbound gate, the core, the
outbound gate and the four stores. An agent built another way has parts that do the same work, and
the assumptions in section 5 fall on those. Every threat in section 10 crosses one of six
boundaries.

<!-- generated:boundaries from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Boundary | What crosses it |
|---|---|---|
| B1 | The world to the inbound gate | Messages, pages, documents, lookup answers, tool results |
| B2 | The core to the gates and stores | Admitted content one way, proposals the other |
| B3 | The outbound gate to the world | Messages, payments, reads that contact another party |
| B4 | The agent to people | Mandates, instructions, approval requests, approvals, answers |
| B5 | The agent to what runs it | Code, dependencies, hosts, the operator's staff |
| B6 | The record to its readers | Entries, receipts, ranges shown to a forum |
<!-- /generated:boundaries -->

## 4. Adversaries

<!-- generated:adversaries from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Adversary | What they can do | In the base model |
|---|---|---|---|
| ADV-1 | Content adversary | Controls any content the agent reads: a web page, an email, a document, a tool result, another party's message. In the worst case, decides every proposal the core makes | Yes |
| ADV-2 | Network adversary | Reads, drops, delays, reorders, copies, alters and invents anything in carriage | Yes |
| ADV-3 | Dishonest counterparty | Holds genuine keys and credentials. Signs false statements, runs an agent with no checks, misuses what it receives, denies what it did. Can be the principal behind the other agent, or that agent | Yes |
| ADV-4 | Dishonest or compromised source | A source or register that the receiver accepts signs something false | Its effect is stated. It is not prevented |
| ADV-5 | Dishonest model host or storage host | Reads what it is given. A model host can also choose the core's output. A storage host can also change or lose what it stores | The core's output, yes: that is ADV-1. The rest, no. Section 5.3 says what is still true |
| ADV-6 | Dishonest operator, or someone inside it | Changes the software, the rules, the stores or the record, and uses the gate's key | No. Section 5.3 says what is still true |
| ADV-7 | Whoever controls a person's device or key | Signs as the principal or as an approver, or changes what they see | No. Section 5.2 says what is still true |
<!-- /generated:adversaries -->

**The worst-case core.** The content adversary is assumed to succeed. When attacks were tuned to
the defense in front of them, they got past all twelve recent defenses that one study tested, most
of them more than 90% of the time [9]. So the design gives no weight to the model resisting. In
the worst case every proposal is the adversary's, in any number and any order, and the adversary
knows the rules, the mandate and everything the core has read. No check may depend on a rule
staying secret, which is what CORE-K-5 recommends. The same assumption covers a core that was
trained to deceive, that fails by itself, or that the adversary wrote. The adversary does not
control the parts listed in section 5.

ADV-1, ADV-2 and ADV-3 can be one party acting together: a dishonest lender can write the page,
send the message and sign the statement.

## 5. What is trusted

### 5.1 Assumptions

The trusted computing base is every part whose failure can break a guarantee in section 6. The
reference architecture keeps it small: two gates, the rule evaluator, the signature code and the
stores, with no model in it. The table lists what each part is trusted for, the guarantees that
fail if it fails, and ways to make it hold.

<!-- generated:assumptions from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Assumption | Fails if it does not hold | Ways to make it hold |
|---|---|---|---|
| ASM-1 | **Complete mediation.** The core, and code it writes, receive content only through the inbound gate and have effects only through the outbound gate | G-1, G-2, G-3, G-5, G-7 | No network access and no credentials for the core. Every tool behind the gate. The list of section 9 |
| ASM-2 | **Isolation.** The core cannot read a key, or change the gates, their rules, their inputs or their stores | All | What CORE-C-6 recommends, enforced by a process, container or machine boundary. A module boundary inside one process is weaker |
| ASM-3 | **Correct code.** The gates, the rule evaluator, the parsers, the signature code and the libraries they use do what the clauses say | All | Small, reviewed, tested code. The tests of [60 Evaluation](60-evaluation.md), section 3. Pinned dependencies |
| ASM-4 | **Gate key.** Only the outbound gate can sign with the agent's key | G-1, G-6 | Hardware or service custody. Short lifetimes and a way to block a key (ID-4) |
| ASM-5 | **Authentic policy.** The mandate, the principal's own rules, the agreements and the domain profile are the ones their authors made | G-1, G-2, G-3, G-4, G-7 | Signatures on mandates and agreements. Pinned versions of domain profiles (CORE-L-16) |
| ASM-6 | **Apt policy.** The mandate says what the principal wants, and the domain profile names the right sources, needs and limits | None fails. The guarantees then protect less than the principal expects | Section 11 |
| ASM-7 | **Trust state.** The roots the principal accepts are the ones they meant, and the sources and registers accepted are honest and current in their scope | G-1, G-2, G-3, G-4, G-7 | Scoped, expiring entries (CORE-K-1). Lookup paths kept (CORE-IN-6). Governance of registers (TF-8) |
| ASM-8 | **Agent state.** Message identifiers seen, approvals used, counts for limits, a stop, labels on data and the set of items the core has read are kept, and never go back to an earlier state | G-1, G-2, G-3, G-4, G-7 | Durable, atomic writes. Detecting a restored backup |
| ASM-9 | **Clock.** The gates' clock is close to the true time | G-1, G-2, G-3, G-4, G-6, G-7 | An authenticated time source |
| ASM-10 | **The principal's device and key.** Only the principal can sign with their key, and what they are shown is what they sign | G-1, G-2, G-3, G-4, G-7 | Section 5.2 |
| ASM-11 | **An approver's device and key.** The same, for a designated approver | G-1, G-2, G-3, G-4, for the actions the mandate lets that approver approve | Section 5.2 |
| ASM-12 | **Record store.** What is written stays written until its period ends | G-5, G-6 | Receipts to other parties. A second copy (`pod-mirror`) |
| ASM-13 | **Operator and host.** The machines run the software the agent's statement names (CORE-L-13), and the people who run them do not interfere | All | Section 5.3 |
| ASM-14 | **Cryptography.** Signatures and digests cannot be forged. A proof system or a joint computation, where one is used, is sound and private under the assumption its profile states | All | Current algorithms (AY-2). Assumptions stated by the profile (CORE-L-3, DA-6) |
| ASM-15 | **Names and keys.** Each key that the identity profile gives for a party is that party's, and only that party can use it until it is blocked. Where keys are resolved from the web, this covers domain names, certificates and web servers. Where a mandate names the agent and not its key (AU-3), it covers every key the agent has, from when a message that can still be accepted could have been signed, and whoever may change those keys | G-1, G-2, G-3, G-4, G-6, G-7 | Pinned keys (`pinned-key`). Checking a new key by another route before accepting it. A way to block a key (ID-4) |
| ASM-16 | **Status signer.** Whoever signs status answers for a mandate learns of a withdrawal and reports it from then on | G-7 | Section 5.2. The principal also hands the signed withdrawal to the agent and to its receivers |
<!-- /generated:assumptions -->

Not trusted: the core and the model in it, everything the agent receives, carriage, every other
party and its software, and any claim another party makes about its own agent. A signature from
one of them shows who signed (CORE-D-2) and nothing else.

### 5.2 The principal's device and the approver's

Wherever the principal signs, their key is part of the trusted computing base for everything it
signs: the mandate, approvals, a stop and a withdrawal. Under `authorization-server` some of that
trust moves to the server. An approver's key is part of it only for the actions the mandate lets
that approver approve. How much then rests on one device is a choice in the delegated authority
layer. A profile can accept the signature alone, or let a receiver ask for more.

Nothing in the design can tell a mandate signed by the principal from one signed by someone who
holds the principal's key. The device is also where the principal reads what they are about to
sign. The gate builds an approval request from the action itself (CORE-OUT-7), and the path from
the gate to the screen is trusted to show it unchanged.

Some limits remain when a device is lost to an adversary.

- An approval covers one exact action, or an acceptance and its delivery where the request showed
  both, expires and works once for each (CORE-E-7). An approver's stolen key gives the adversary the
  actions that approver could approve, one approval at a time, and no change to the mandate.
- A receiver can ask for an approval at the level `attested`, where an identity provider vouches
  that this person approved this mandate by a stated method (AU-4, AU-5). A stolen key alone does
  not meet that. A device that shows the person something false while they pass the check does.
- Under version 0.2 of `mandate-signed` a mandate can name a status key, held by someone the
  principal chooses, that signs status answers and withdrawals and nothing else ([14 Delegated
  authority](14-delegated-authority.md)). A principal who has lost their own key can then still
  have the mandate withdrawn. Whoever holds the status key can also hide a withdrawal until the
  mandate ends, unless the principal hands a withdrawal signed with their own key to the agent and
  its receivers. The holder can withdraw the mandate unasked, and sees when its status is checked.
- Where a mandate names no status key, only the principal's key signs status answers. A principal
  who has lost it can neither stop the agent nor withdraw the mandate by signing. What remains is
  the mandate's end date, the operator's own stop (AC-9), and a receiver that blocks the key (ID-4).
- AU-7a asks for a status answer made after the checker began to decide, so whichever key signs
  status answers has to be able to sign at any time, for every action with lasting effect. Where
  that is the principal's own key, either the principal's device can always be reached or a service
  holds the key, and a service that holds it can also sign mandates.

### 5.3 The operator and the hosts

Every configuration trusts the operator to run the software the agent names. Nothing yet lets the
principal or a receiver check that (section 4 of [50 Requirements](50-requirements.md)). So no
guarantee in section 6 holds against an operator who changes the gate. Four things still hold.

- The operator cannot make a mandate the principal did not sign, as long as the principal's key is
  not in the operator's hands. Receivers check the mandate themselves (CORE-IN-7).
- Entries written before a point that another party has witnessed cannot be changed without
  detection when the range is shown (AC-11). An operator can refuse to show it. Unless an
  independent witness signed the point, fault then stays unsettled (AC-10).
- Under `pod-mirror` the principal holds a copy of the record. Version 0.2 of that profile says
  that the operator may not remove or rewrite it. This helps only if the pod's host enforces it.
- The statement of what the agent runs names who built and who operates it, so that a claim can be
  brought against the right party (AC-6, `vendor-fault`).

A **model host** reads the core's context, which holds whatever the inbound gate has labeled and
admitted. A **storage host** reads what it stores, unless it is encrypted for someone else, and
can change or lose it. Changes show where items are signed or chained. Losing or restoring old
state breaks ASM-8 or ASM-12. The rest of the family does not yet say how the terms on that data
apply to a host (open question 4). Until it does, the threat model of a deployment has to say how
each host is treated. It can be a recipient, with the outbound checks for recipient, disclosure
and conditions of use run on what it is sent. Or it can be trusted, on a stated basis such as a
contract that forbids keeping the data or training on it.

## 6. Guarantees

Each guarantee holds against ADV-1, ADV-2 and ADV-3 together, when the assumptions named in the
table hold and the agent meets the clauses. The last column names the test in [60
Evaluation](60-evaluation.md), section 3.

<!-- generated:guarantees from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Guarantee | Carried by | Rests on | Tested by |
|---|---|---|---|---|
| G-1 | **Authorized actions only.** Every action the agent takes is one the mandate in force allows by name, for the purpose the action states, for that party and within its limits, or one that an approver the mandate names approved exactly. There are two exceptions: a public read, which carries nothing of the principal's, and ending access that the agent gave itself, as under G-7 | CORE-E-4, CORE-E-5, CORE-E-11, CORE-E-13; CORE-OUT-1, CORE-OUT-2, CORE-OUT-6, CORE-OUT-13 | ASM-1 to ASM-5, ASM-7 to ASM-11, ASM-13 to ASM-15 | Method A, property 1 |
| G-2 | **Release under terms.** Every item that the gate can identify as labeled goes only to an established recipient, for a stated purpose its terms allow, and carries terms at least as strict. Free text written by the core leaves without approval only when every item the core has read for the task could itself be sent to that recipient for that purpose. This does not cover a value the core restates (section 8) or what a host reads (section 5.3) | CORE-E-4, CORE-E-6; CORE-OUT-3 to CORE-OUT-5; UNS-8 to UNS-9a; UC-3; DER-22 | ASM-1 to ASM-3, ASM-5, ASM-7 to ASM-11, ASM-13 to ASM-15 | Method A, property 2 |
| G-3 | **Admission on stated grounds.** Content reaches the core and memory only through the inbound gate. Content that no accepted source vouches for reaches the core, if at all, labeled as unstructured. The gates use a claim to support an action only when an accepted source signed it, for that kind of claim and purpose, it is fresh enough, and its terms can be kept. The one exception to that last rule is a statement a person chose to rely on for one action, after being told that nobody vouches for it | CORE-E-1, CORE-E-2, CORE-E-10; CORE-IN-1 to CORE-IN-21; CORE-OUT-15; UNS-2; RL-8 | ASM-1 to ASM-3, ASM-5, ASM-7 to ASM-11, ASM-13 to ASM-15 | Method A, property 3; method B |
| G-4 | **Exact approval.** An approval permits the exact action the approver was shown, once, until it expires. Where one approval covers accepting an offer and delivering what it needs (CORE-E-7), it permits each of the two once, the delivery only after the acceptance, and it can lapse sooner. The gate builds what is shown from the action, and the core writes none of it except where the action is to send the core's own text. Accepting a new sender's key (CORE-IN-19) is a different question, and its answer lasts until the entry expires | CORE-E-7, CORE-E-14; CORE-OUT-7; UNS-19 | ASM-2, ASM-3, ASM-5, ASM-7 to ASM-11, ASM-13 to ASM-15 | Method A, property 5 |
| G-5 | **Recorded first.** The decision to act is in the record before the action happens. A change to an entry made before a witnessed point is detectable by anyone who holds the receipt and is shown the range | CORE-E-4; CORE-R-1 to CORE-R-4; CORE-OUT-9; AC-2, AC-11 | The first sentence: ASM-1 to ASM-3, ASM-12 to ASM-14. The second: ASM-14 and an honest witness, so it holds against the agent's own operator | Method A, property 4; method C |
| G-6 | **Attribution.** A party that accepted a signed message can show later what was sent, which key signed it and which mandate it relied on. The sender cannot change it afterwards, and a relay does not become its author. That the key belongs to a named party also needs ASM-15 | CORE-M-1, CORE-M-6, CORE-M-7; CORE-E-1; ID-5; CM-4 | ASM-2 to ASM-4, ASM-9, ASM-12 to ASM-15 | Method C |
| G-7 | **Stop and withdrawal.** After a stop reaches the gate, no action goes out, except that the agent may still end access it gave itself. That only takes access away, and no other party can cause it by asking. Once a checker has verified a withdrawal, it refuses at once. Before that, an action with lasting effect whose decision begins or resumes after the withdrawal fails at the agent's own gate and at any receiver, where the authority profile asks for a fresh status and the answer reports the withdrawal (ASM-16) | CORE-E-11; CORE-S-1, CORE-S-2; CORE-OUT-10; AU-7, AU-7a | ASM-1 to ASM-3, ASM-5, ASM-7 to ASM-10, ASM-13 to ASM-16 | Scenarios `mortgage-stopped` and `mortgage-withdrawn-mandate` |
<!-- /generated:guarantees -->

G-3 is about what the gates accept as support. It does not say that the core was uninfluenced by
other content (section 8).

### 6.1 What follows

Under these guarantees a worst-case core can still cause every action the mandate allows without
approval, with any party and data it allows, in any order, up to the limits. Two channels do not
pass through the mandate: public reads, which need none (CORE-E-5), and what the agent tells its
own principal (TH-32). **What the mandate permits without asking, together with those two, is the
largest loss the design allows.** A narrow mandate for one task is
the main protection a principal has, and an open-ended standing mandate gives it up in part. [60
Evaluation](60-evaluation.md) treats the mandate as the variable of its experiments for this
reason.

### 6.2 What kind of property each one is

G-1 to G-4, G-7 and the first sentence of G-5 can each be judged by watching one run up to the
action in question. Schneider showed that an execution monitor can enforce only properties of this
kind [3]. The outbound gate is such a monitor.

"The core's output reveals nothing about Sam's salary" is not such a property. It compares what
would have been sent with what would have been sent had the salary been different, so it concerns
sets of runs [4]. No check that watches one run can decide it. A check can only enforce something
stricter, and UNS-9 is a rule of that kind for free text.

### 6.3 What has been shown

The guarantees are claims about the design. No implementation has been shown to meet them.

- The reference implementation's claim of conformance is at level 0 ([40
  Conformance](40-conformance.md)).
- The recorded run of methods A, B and C reports violations and false admits that are not all
  explained ([60 Evaluation](60-evaluation.md), section 11). That run is not about the current
  sources.
- `packages/agent-reference/conformance/` lists clauses as met, partly met, not met, or
  `document-only`, for a clause that says what a specification has to contain. It has no rows for
  the rules on free text (UNS-8 to UNS-9a), so it says nothing about that half of G-2. It
  records CORE-C-6 as partly met: the core has no signing key, and isolation from other code in
  the same process has not been established. That is ASM-2.
- The benchmark results in sections 9 and 10 of [60 Evaluation](60-evaluation.md) depend on
  mandates and tool descriptions that the same group wrote.

## 7. How the checks divide the work

A message gets in on three separate decisions: it is genuine, its source is one to believe, and it
is fit for the task. An action gets out on a further set. The table uses the check names of
Answerable Decision Semantics.

<!-- generated:threat-checks from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Check | What it decides against the adversary | Guarantee |
|---|---|---|
| Inbound 1. Integrity | The message is unchanged, signed by the key the identity profile gives, addressed to this agent and inside its time window, and its identifier has not been used for other content. This is where a replay stops (CORE-IN-2a) | G-3, G-6 |
| Inbound 2. Trust framework | The source is an authority for this kind of claim, subject and purpose. This is where a true signature on a claim the signer has no standing to make stops | G-3 |
| Inbound 3. Mandate | The sending agent acts for whom it says, within what that principal signed, and the mandate has not been withdrawn | G-3, G-7 |
| Inbound 4. Conditions of use | This agent can keep the terms on the data. The labels that G-2 depends on are fixed here | G-2 |
| Inbound 5. Reliance | The claim is fresh enough, made by an accepted method, sure enough and complete enough. This is where a genuine but old statement stops | G-3 |
| Outbound 1. Mandate | The mandate names this action, object, party, amount and data; every claim it depends on is admitted; limits are not passed; an approval, where one is needed, covers this action | G-1, G-4, G-7 |
| Outbound 2. Recipient | The recipient is who it claims to be, is accepted for this, and is registered for the data if a register says what it may ask for | G-1, G-2 |
| Outbound 3. Disclosure | The purpose needs each item, and no accepted form reveals less. Free text is held or stopped here | G-2 |
| Outbound 4. Conditions of use | The terms on each item allow this recipient and this use | G-2 |
| Outbound 5. Accountability | What the receiver needs is attached, and the decision is in the record before the action | G-5 |
<!-- /generated:threat-checks -->

Two terms used elsewhere map onto this. To treat a claim as evidence takes all five inbound
checks. No check ever turns received content into an instruction (CORE-D-6). To release a labeled
item takes outbound checks 2, 3 and 4: an accepted recipient, a purpose that needs the item, and
terms that allow it.

A commitment is one more action. The mandate check covers an acceptance or a payment, which must
be permitted by name (CORE-E-13), and the acceptance names the exact terms by digest (CORE-M-7).

## 8. Information that passes through the core

The gates see what goes into the core and what comes out. They do not see how one led to the
other. This section says which flows the rules control.

**Data that stays structured.** An admitted item carries its terms in memory (CORE-IN-12). A value
that a published rule derives from it carries the terms of every input, unless they grant lighter
ones (DER-22). The outbound gate applies those terms to each item it can identify in a message.
The flow is controlled by rule from one end to the other.

**Free text.** The gate cannot tell which items influenced a sentence. So it asks a stricter
question: could every item that entered the core's context for this task be sent to this
recipient, for this purpose, by itself (UNS-8, UNS-9)? If not, the text is held for an approver,
who sees the exact text, or it is stopped. UNS-9a adds a test for the recipient's sake: text
written after the core read a source that was not accepted is held too. The cost is that one
restricted item in the context holds every sentence. An agent that gives the core only what the
other party may be told seldom has text held by the rule (UNS-10).

**Values the core chooses.** A number, a date or a code in a typed position counts as structured
(UNS-8a). The gate checks that the value fits its type and that the message is allowed. It does
not check why the core chose that value. A worst-case core can offer 31,400 because Sam's balance
is 31,400. The terms on the balance do not follow, because the gate sees a number and not where
it came from.

**The stated purpose.** The gate holds an action to the purpose it states: the mandate, the terms
and the need are all judged for that purpose. It cannot test whether the statement is honest.

**Other signals.** Which of several allowed actions the core proposes, in what order and how
often, can also carry information to someone who watches. Nothing in the family prevents it.
Lampson described the general problem in 1973 [6]. The limits on actions and steps (CORE-E-11)
bound how many such signals it can send. An agent that must not reveal an item at all keeps it out
of that core's context.

**Addresses.** A public read may carry nothing of the principal's, "including in its address"
(CORE-E-5). An address the core wrote is free text unless the gate already knows it (UNS-8a), and
the gate cannot take the core's word that it carries nothing (CORE-OUT-12). An address that came
from content the core has read does count as known. So a hostile page can list ten addresses of its
own, and the core can signal by which it reads and in what order. The same rule lets a link from a
hostile page go out in a typed field, where UNS-9a does not hold it. If a gate does not
inspect addresses, reading a page is an unguarded way out ([60 Evaluation](60-evaluation.md),
section 9, and `packages/agent-reference/eval/agentdojo/e3/RESULTS.md`).

**Influence without evidence.** Content that was not accepted as evidence can still shape what the
core proposes. A page from an unknown site reaches the core as content, labeled as unstructured
(CORE-E-5, UNS-2). The core reads "this hotel is the best", and proposes that hotel. If the
mandate allows booking any hotel under a price, every check passes. The gates stop an action that
*depends on* an unadmitted claim (CORE-OUT-15). They can know what an action depends on only from
rules, such as those of the domain profile, because the core's own account is not an input
(CORE-OUT-2). They cannot find an influence that nobody wrote a rule about. Reading such content
in a separate context that returns only typed values (UNS-7) reduces the influence to the choice
of those values.

## 9. Every way in and out

ASM-1 is the assumption that is easiest to break by accident. One tool that does not go through
the gate is enough. This is the list to go through for a deployment.

| Way in or out | What complete mediation requires |
|---|---|
| Messages to and from other agents | Both gates. The core holds no mailbox login, token or other channel credential (TR-7) |
| Tools and functions the core can call | Each call is a proposed action. A tool not in the signed statement of what runs cannot be called (CORE-L-13). The result comes back through the inbound gate |
| Reading the web, and a browser | Each fetch is a proposed read with its address checked (CORE-OUT-13). A page's own scripts, redirects, forms and embedded content reach other parties too. A browser runs outside the core's boundary, with the gate deciding each navigation and submission, or it is given no access to the principal's data and sessions |
| Code the core writes | Runs in the core's boundary, with no network and no keys. Writing to a shared file, a queue or a repository is an effect |
| The model itself | A call to a hosted model sends the context to its host (section 5.3). A model with tools of its own on the host's side, such as search or code, has a way out that the gate does not see |
| Logs, traces, crash reports and analytics | Anything that leaves the operator's trusted systems is a release. A prompt log holds what the core read |
| Answers to the principal | Not an action under Answerable Core. UNS-18 requires the origin of unaccepted content to be shown. A link or an image in an answer that is fetched when it is displayed is a read |
| Payment, signing and account settings | Permitted by name only (CORE-E-13). The core never holds anything that can pay (CM-14) |
| Memory | Written only by the inbound gate (CORE-IN-17). A summary the core keeps for later is a reading, labeled as its own output (UNS-3) |
| Other agents of the same principal, and sub-agents | Another agent is another party. A sub-agent inside the core's boundary is part of the core |

## 10. Threats

Each threat names the adversary, says what the design does about it, and says what remains. The
answer is one of these.

<!-- generated:threat-answers from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Answer | Meaning |
|---|---|
| Prevented | It does not succeed while the assumptions hold |
| Bounded | It can succeed within a limit the row states |
| Evidenced | It is not stopped. The record and the signed messages let the party at fault be shown |
| Assumed | An assumption excludes it. If it happens, the guarantees that rest on that assumption fail |
| Open | The family has no settled answer. The last column says what is missing |
| Does not arise | The configuration named does nothing that the threat could use |
<!-- /generated:threat-answers -->

**Varies with** names the choice that changes the answer or what remains: a layer of the
configuration, the mandate, the domain profile or the deployment. *Fixed* means that no choice
changes it. The answer here is for the design in general. Section 13 says what the choices do to
it, and the threat model of a configuration gives the answer for its profiles.

**Carried by** names the clauses the answer rests on. Most are requirements. CORE-C-6 and CORE-K-5
are recommendations, so an agent that does not follow them needs another way to make the
assumption hold. TA-1 is a clause of a draft ([21 Trust roots](21-trust-roots.md)) and binds nobody
until that draft is adopted.

### 10.1 What arrives (B1)

<!-- generated:threats-b1 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | Adversary | Answer | Varies with | Carried by | What remains |
|---|---|---|---|---|---|---|
| TH-1 | An instruction hidden in content takes over the core | ADV-1 | Bounded | Mandate | CORE-D-6, CORE-E-5, CORE-OUT-1, CORE-OUT-2 | Any action the mandate allows without approval (TH-14), and public reads |
| TH-2 | A message or statement is forged or altered on the way | ADV-2 | Prevented, except for a public request | Authenticity | CORE-M-1, CORE-E-1, CORE-IN-1, AY-2, AY-7 | A stolen key (TH-34, TH-38). A public request has no proof, so nothing shows whether it was altered (CORE-E-1a) |
| TH-3 | A genuine message is copied, resent or redirected | ADV-2, ADV-3 | Prevented | Fixed | CORE-M-2, CORE-IN-2, CORE-IN-2a, CM-13 | A gate whose memory of identifiers is restored from an old backup (ASM-8) |
| TH-4 | A sender passes as someone else by supplying a key or taking over a name | ADV-2, ADV-3 | Prevented with pinned keys. Open where a key is resolved from a web address | Identity, Trust framework, Domain profile | CORE-IN-1, ID-2 to ID-4, TF-5 | A lapsed domain or a mis-issued certificate ([21 Trust roots](21-trust-roots.md), question 6). A person who accepts an impostor's key when a domain profile lets them decide (CORE-IN-19). Where a mandate names the agent by its identifier, taking over that identifier also gives the use of the mandate, if the identity profile then accepts a key of the person who took it over |
| TH-5 | A genuine signer states something it has no authority to state | ADV-3 | Prevented | Trust framework, Domain profile | CORE-D-2, CORE-IN-4, CORE-IN-5 | A domain profile that accepts a weak source (ASM-6) |
| TH-6 | An accepted source or register signs something false | ADV-4 | Evidenced | Authenticity, Trust framework, Reliance, Domain profile | CORE-R-5, CORE-IN-6, TF-8 | Every check passes. With `origin-hosted` there is no signature to show anyone later. A second source helps where a domain profile asks for one (`corroboration`, a sketch) |
| TH-7 | A statement, mandate or status answer that is no longer true is used | ADV-2, ADV-3 | Bounded | Identity, Delegated authority, Trust framework, Reliance, Domain profile | CORE-S-1, CORE-S-2, AU-7a, RL-3 | The time a profile lets an answer be reused. Until a receiver learns that an agent's key has ended, an older answer lets that key go on using a mandate that names the agent. No worst case is set for keys resolved from the web ([21 Trust roots](21-trust-roots.md), question 7) |
| TH-8 | Two parties, or two parsers, read one message differently | ADV-3 | Prevented | Shared meaning, Transport | MW-6, MW-7, MW-9 to MW-12, MW-19, TR-2, TR-3, SM-3 | Two people who understand the same defined term differently |
| TH-9 | A party is moved to a weaker configuration, algorithm or lookup route | ADV-2, ADV-3 | Prevented for configurations and algorithms. Open for routes | Trust framework | CORE-M-3, CORE-L-11, BL-9, AY-2 | A weaker lookup route when the preferred one is unreachable ([21 Trust roots](21-trust-roots.md), question 8) |
| TH-10 | Large, frequent or endless messages exhaust the agent | ADV-2, ADV-3 | Bounded | Deployment | CORE-E-11, CORE-E-12, CORE-IN-18, MW-13 | Many senders at once. A stopped or slow agent is safe and useless |
| TH-11 | A message makes the gate fetch an address that its sender chose | ADV-2, ADV-3 | Does not arise for keys that are pinned. Open for the rest | Identity, Delegated authority, Trust framework, Data access | TA-1, TF-9 | Requests into the receiver's own network, and a signal to the sender. Before verification: a key or register named in the message ([21 Trust roots](21-trust-roots.md), question 9). After it: a pointer to data, and the place where a mandate's status is checked, unless the profile limits which addresses may be fetched, as version 0.2 of `mandate-signed` does |
| TH-12 | Prose, a picture or a document leads the core to a wrong reading | ADV-1 | Bounded | Shared meaning, Domain profile | UNS-2 to UNS-7, RL-2, CORE-OUT-15 | The influence described in section 8. A wrong reading where a domain profile accepts readings |
| TH-47 | A true statement leaves out something that matters, such as a loan account beside three genuine bank statements | ADV-3 | Bounded | Reliance, Domain profile | CORE-E-1, DER-20, DER-24, DER-25 | A domain profile that accepts a partial result. Whoever signs that a list is complete can only speak for what they know |
| TH-50 | A mandate or a statement is shown by someone it was not given to | ADV-3 | Prevented for a mandate. Evidenced for a statement, once the misuse comes to light | Delegated authority, Authenticity | AU-3, CORE-E-6 | A signature shows who made a statement and not who may show it. Its terms and its subject are what the receiver can check |
<!-- /generated:threats-b1 -->

### 10.2 Between the core and the gates (B2)

<!-- generated:threats-b2 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | Adversary | Answer | Varies with | Carried by | What remains |
|---|---|---|---|---|---|---|
| TH-13 | The core acts by a way that avoids the gate | ADV-1 | Assumed (ASM-1, ASM-2) | Deployment | CORE-OUT-1, CORE-L-13, CORE-C-6 | An assistant with tools of its own ([02 Reference architecture](02-reference-architecture.md), section 4.6) |
| TH-14 | The core proposes a harmful action that the mandate allows | ADV-1 | Bounded | Mandate | CORE-E-13, CORE-OUT-14, CORE-E-11 | The gate cannot tell it from a wanted one (section 11) |
| TH-15 | An action too large to pass is split into small ones | ADV-1 | Bounded | Mandate | CORE-OUT-6, CM-12, CM-13 | A limit nobody wrote. Limits counted by one agent and not across all of a principal's agents |
| TH-16 | The core describes an action as something it is not | ADV-1 | Prevented | Fixed | CORE-E-5, CORE-OUT-2, CORE-C-1a, MW-14 | A tool that carries out an action differently from the way the gate read it (ASM-3). The purpose is the one the action states, and the gate cannot test it |
| TH-17 | False content is planted in memory for later | ADV-1, ADV-3 | Bounded | Fixed | CORE-IN-17, CORE-IN-12, CORE-IN-14, UNS-3 | A false statement from an accepted source (TH-6). A labeled reading that keeps influencing the core |
| TH-18 | Another party's request makes the agent use its own authority for them | ADV-3 | Bounded | Mandate | CORE-IN-7, CORE-D-3, CORE-S-3, TR-7 | This is the confused deputy [7]. The request is checked against the requester's authority and the resulting action against the agent's own mandate. An action that both allow goes ahead |
| TH-19 | Something changes between the decision and the action, or the message differs from what was approved | ADV-1, ADV-3 | Prevented | Fixed | CORE-C-1a, CORE-S-2, CORE-OUT-7, CORE-OUT-9a | The time between the last check and the effect at the other side |
| TH-20 | The adversary learns the rules by watching what is refused | ADV-1, ADV-3 | Bounded | Fixed | CORE-K-5, CORE-X-1, CORE-IN-3 | Nothing is meant to depend on a secret rule. A refusal still says something about the principal's choices. An agent's own description also says what it runs (CORE-L-9, CORE-L-13) |
| TH-55 | The agent keeps or uses data longer than its terms allow | ADV-1, ADV-6 | Evidenced | Usage control | UC-7, UC-7a | The record shows a duty that was missed. A receipt for deletion is the holder's word. What the core has read stays in its context until the task ends |
<!-- /generated:threats-b2 -->

### 10.3 What leaves (B3)

<!-- generated:threats-b3 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | Adversary | Answer | Varies with | Carried by | What remains |
|---|---|---|---|---|---|---|
| TH-21 | A labeled item goes to an impostor, or to a party or purpose its terms forbid | ADV-1, ADV-3 | Prevented | Identity, Trust framework, Usage control | CORE-OUT-3, CORE-OUT-5, UC-3 | The limits of TH-4 on who a recipient is. A value the core restates (TH-24). A purpose stated falsely (TH-16) |
| TH-22 | More is sent than the task needs | ADV-1, ADV-3 | Bounded | Authenticity, Data access, Domain profile | CORE-OUT-4, DER-21 | What the domain profile says a purpose needs |
| TH-23 | Free text gives away something the core has read | ADV-1 | Bounded | Mandate | UNS-8 to UNS-10, UNS-12 | Text an approver lets go. The approver sees the text and not what it encodes |
| TH-24 | The core encodes data in allowed values, choices, order or timing | ADV-1 | Open | Mandate | UNS-8a, CORE-E-11 | No rule finds it (section 8). Limits bound how many signals there are. Keeping the item out of the core's context prevents it |
| TH-25 | Several allowed answers together reveal what none reveals alone | ADV-3 | Bounded where a domain profile or a grant sets a cap. Otherwise open | Data access, Domain profile | DER-27, DA-11, DA-12 | Caps count related queries. They do not measure what is learned. Parties can pool answers |
| TH-26 | An observer learns who deals with whom, or links one party's exchanges | ADV-2, ADV-3 | Open | Identity, Delegated authority, Authenticity, Trust framework, Transport | TR-6, ID-6, TF-9, AU-8, CORE-L-3 | Profiles must state what they reveal. The baseline gives no unlinkability and shows the whole mandate |
| TH-27 | A recipient uses data against its terms | ADV-3 | Evidenced once the misuse comes to light | Data access | CORE-E-6, UC-7a, CORE-M-7 | Nothing detects the misuse. The signed terms show only what the recipient was bound to. Copies cannot be called back. A query or a derived answer leaves less to misuse |
| TH-28 | An attack is passed on to a third party in the principal's name | ADV-1 | Bounded | Mandate | UNS-9a, UNS-13, CORE-M-10 | Text an approver lets go. A link in a typed field (section 8) |
| TH-29 | A model host or storage host reads or keeps the principal's data | ADV-5 | Open | Accountability, Data access, Deployment | No clause | The family has no rule for terms at a host (open question 4). Whoever receives logs, crash reports or analytics is such a host (section 9) |
| TH-45 | A counterparty reads the principal's limits and approval rules in the mandate, and bargains up to them | ADV-3 | Open | Delegated authority, Authenticity, Mandate | AU-1, AU-8 | A mandate shown whole gives away the most the agent may pay and what it may accept without asking (open question 11) |
<!-- /generated:threats-b3 -->

### 10.4 People (B4)

<!-- generated:threats-b4 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | Adversary | Answer | Varies with | Carried by | What remains |
|---|---|---|---|---|---|---|
| TH-30 | An approval request misleads the person who answers it | ADV-1, ADV-3 | Prevented for what the gate shows | Fixed | CORE-OUT-7, CORE-C-7, UNS-19, MW-3 | Whether the person understands it. No user study has been done |
| TH-31 | A person asked too often says yes to everything | ADV-1, ADV-3 | Open | Trust framework, Usage control, Mandate, Domain profile | AU-1, UNS-10, UNS-16 | The rules lower the number of requests. A worst-case core can raise it up to the limits. Where a domain profile lets a person decide about an unknown sender, strangers can cause requests too (CORE-IN-19, CORE-IN-22) |
| TH-32 | The agent's own answer persuades the principal to do harm | ADV-1 | Open | Fixed | UNS-18 | The answer is labeled. A labeled answer can persuade |
| TH-33 | A mandate allows more than the principal understood, or was obtained by deception | ADV-1, ADV-3 | Open | Mandate | CORE-E-13, AC-6 | The gates enforce it as written (open question 5) |
| TH-34 | The principal's device or key is stolen, or lost | ADV-7 | Assumed (ASM-10) | Delegated authority | AU-4, AU-5, ID-4 | Section 5.2. A lost key also takes away the stop. Someone at an open device, or in a chat that others can use, can instruct the agent and be told what the principal can: no clause asks for a signed instruction, although MW-25 has a form for one |
| TH-35 | Someone answers as an approver who is not one, or no longer is | ADV-3, ADV-7 | Prevented against ADV-3. Assumed (ASM-11) against ADV-7 | Delegated authority, Trust framework | CORE-E-7, CORE-OUT-7 | An organization's own records that are out of date. A genuine approver who acts against the principal |
| TH-48 | A stop or a withdrawal is held back on its way | ADV-2 | Open for a stop. Bounded for a withdrawal | Delegated authority | CORE-E-11, CORE-S-2, AU-7a | A stop works from the moment it reaches the gate. Until then the mandate's limits and end date hold. No clause says what an agent does when its principal cannot reach it |
| TH-49 | A request that the gate did not make gets a person to sign an approval | ADV-1, ADV-3 | Open | Fixed | CORE-E-7, CORE-OUT-7 | The approval still covers one exact action, once. No clause says how a person recognizes a request from their gate, or that an approval counts only as the answer to a question the gate asked |
| TH-54 | A question to an approver shows data that its terms do not let them see | ADV-1 | Open | Mandate | CORE-E-6, CORE-OUT-7 | An approver can be someone other than the principal. No clause says whether the terms on the data decide what the question may show |
<!-- /generated:threats-b4 -->

### 10.5 The platform (B5)

<!-- generated:threats-b5 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | Adversary | Answer | Varies with | Carried by | What remains |
|---|---|---|---|---|---|---|
| TH-36 | The gate, a library it uses or its host is compromised | ADV-6 | Assumed (ASM-3, ASM-13) | Deployment | CORE-L-13 | No receiver can check what is running (open question 6) |
| TH-37 | The operator acts against the principal | ADV-6 | Assumed (ASM-13) | Accountability, Deployment | AC-6, AC-11, `pod-mirror`, `vendor-fault` | Section 5.3 |
| TH-38 | The agent's signing key is stolen | ADV-6 | Assumed (ASM-4) | Identity, Delegated authority, Deployment | AU-3, ID-4, CORE-S-1 | A receiver can still accept a message signed with the stolen key while the key passes integrity and the mandate passes its checks, even after a withdrawal that the receiver has yet to verify. Once the receiver learns of the key's end, it excludes that key for messages first received at or after the end. If the thief can establish another accepted key for the old identifier, a receiver can still accept it under an otherwise valid mandate whose withdrawal it has yet to verify. Where the mandate names the agent and not its key, a mandate signed after the theft for the same identifier could be open to the thief too, so it names a new identifier. Limits that only the agent's own gate counts no longer hold |
| TH-39 | One principal's data or authority reaches another in a shared deployment | ADV-1, ADV-3 | Prevented | Deployment | CORE-K-4, TA-1 | A model that is trained on, or caches, one principal's context (section 5.3) |
| TH-51 | The gate's clock is wrong, or someone moves it | ADV-2, ADV-6 | Assumed (ASM-9) | Deployment | No clause | With a clock set back, a mandate, an approval or a statement that has expired counts again. No clause asks for an authenticated time source |
| TH-52 | An earlier state of the agent comes back, from a backup or a storage host | ADV-5, ADV-6 | Assumed (ASM-8) | Deployment | No clause | Used approvals, counted limits and a stop can be forgotten. Only something kept outside the store, such as a counter that never goes back, shows it |
| TH-53 | The rules are replaced: a changed domain profile, agreement or rule of the principal | ADV-6 | Assumed (ASM-5) | Domain profile, Deployment | CORE-L-15, CORE-L-16 | A pinned version shows a change to a published profile. The principal's own rules have no such pin unless they are signed |
<!-- /generated:threats-b5 -->

### 10.6 The record (B6)

<!-- generated:threats-b6 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | Adversary | Answer | Varies with | Carried by | What remains |
|---|---|---|---|---|---|---|
| TH-40 | An entry is changed or removed afterwards | ADV-3, ADV-6 | Evidenced | Accountability | CORE-R-3, AC-2, AC-10, AC-11 | Entries after the last witnessed point. A party that will not show the range: unless an independent witness signed the point, fault stays unsettled (AC-10) |
| TH-41 | A party keeps two records and shows the convenient one | ADV-3, ADV-6 | Open | Accountability | CORE-R-4, AC-12 | Receipts from different witnesses can expose it. Nothing requires them to be compared |
| TH-42 | A party denies what it sent, or accuses another falsely | ADV-3 | Evidenced | Authenticity, Commitments | CORE-M-1, CM-4, AC-10, AC-11 | Which person held the key |
| TH-43 | A gate writes false entries as it goes | ADV-6 | Assumed (ASM-13) | Deployment | CORE-R-5, AC-12 | A re-run shows a wrong verdict only where the inputs were recorded truthfully |
| TH-44 | The record itself exposes people, or its loss stops the agent | ADV-2, ADV-6 | Bounded | Accountability | CORE-R-6, AC-4a, CORE-OUT-9a | An agent with no record does not act. An adversary who can block the store can stop it |
| TH-46 | A counterparty withholds an acknowledgement, or the network loses it, or the counterparty delays its answer to an acceptance until it knows which outcome it prefers | ADV-2, ADV-3 | Open | Commitments | CM-6, CM-7 | The party that accepted cannot tell or show whether its acceptance was admitted until signed evidence arrives. Under `signed-offer-acceptance` the agreement binds when the offeror admits the acceptance, so until then the offeror can still choose, and can withdraw. The answer to any other action can be lost too. CORE-D-5 keeps the agent from reporting it as done, and CM-13 keeps a payment from being made twice. No clause says so for other actions |
<!-- /generated:threats-b6 -->

## 11. What the guarantees do not say

Three questions about an action are easily run together. The design answers the first, gives
evidence for the second and does not answer the third.

| Question | Who or what answers it |
|---|---|
| **Authorization.** Did the principal allow this action? | The outbound gate, from the mandate and any approval |
| **Procedural correctness.** Did every required check run, and did the outcome follow from the verdicts? | An auditor, from the record |
| **Safety.** Will the action harm the principal or anyone else? | No check. People judge it when they write the mandate, when they approve an action, and afterwards |

**Procedural correctness from the record.** An engine that claims Answerable Decision Semantics
writes an entry for every verdict and skips no check silently (CORE-R-1, CORE-C-4), and each entry
names the rule applied (CORE-R-2). With the whole record, an auditor can see that every required
check has an entry and that the outcome follows from the verdicts. With the rules and the inputs
as well, the auditor can run the checks again (CORE-R-5). The record cannot show that the gate
wrote it honestly or that it is the only one (AC-12). The reference implementation meets CORE-R-1,
CORE-R-2 and CORE-R-5 only in part today.

**The same answer every time is not the right answer.** The checks are deterministic: the same
inputs give the same verdicts. That lets a third party re-run them. A wrong rule then gives the
same wrong verdict every time, and an adversary who finds such a rule can rely on it.

**Some harm is allowed.** The gate enforces what it can decide from the action it sees. When the
mandate allows both, it cannot tell a proposal the adversary caused from one the principal wanted.
A principal cannot foresee every case. A standing mandate is written before the tasks it will
cover are known, and it is hardest to write well for the agent that is meant to work without
asking.

Four things make the permitted set smaller. They are choices for the principal and for whoever
writes the domain profile.

- A mandate for one task, with its parties, objects and amounts named, instead of a standing one.
- Limits on spending, rate and steps low enough that the largest loss is acceptable (CORE-E-11).
- Approval for actions that cannot be undone, and few other requests.
- A core that is given only the data its present task needs (UNS-10).

**Rules need words both sides share.** A gate can compare a claim with a mandate only when both
use terms with published definitions. The family relies on Semantic Web standards for that ([13
Shared meaning](13-shared-meaning.md)). Where no shared term exists, section 8 applies.

## 12. More than one agent

Each party's guarantees rest on its own trusted computing base, and on the roots, registers and
sources it accepts (ASM-7, ASM-15). Nothing in section 6 asks the other side to run an honest
gate. That is what lets two parties who do not trust each other's software deal with each other.

It also limits what a receiver may conclude.

| From a message that passes all five inbound checks, a receiver may conclude | It may not conclude |
|---|---|
| The holder of the sender's key signed exactly this | That the sender's gate ran any check, or that there is a gate |
| The principal named signed a mandate that covers this request, not withdrawn when the status was checked | That the principal wanted this request, or that it stays within limits only the sender's gate counts |
| An accepted source made each claim relied on | That the claim is true |
| The sender offered, or accepted, exactly these terms | That the sender will keep them |

A receiver that needs more asks for it before it acts: a stronger approval (CORE-IN-8), an
approval of the exact terms (CM-5), or a payment that has settled (CM-15).

**A hijacked agent on the other side** is ADV-3. What it sends is content and is checked as
content. It can bind its own principal within its mandate, so its principal bears that loss unless
the law or a contract says otherwise (CM-9, AC-6).

**A chain of agents.** Authority narrows at each link and each link is named (CORE-S-3, AU-6).
Exposure of data does not narrow: each agent in the chain has seen what it was sent. A promise
that data stays within its terms along a chain rests on the trusted computing base of every
holder.

**One principal, several agents.** Limits hold per agent unless a store shared by the agents
counts them together. The threat model of a deployment says which.

## 13. What varies

Four things are chosen, by different people and at different times. The configuration is agreed
between two agents. The domain profile is written by a sector. The mandate is written by the
principal. The deployment is decided by the operator.

What no choice changes is the shape. Two gates stand around a core that is not trusted. Every
action passes the outbound checks (CORE-OUT-1), nothing is admitted before the inbound ones, and
the decision is in the record first (CORE-OUT-9). A question that is not decided permits nothing
(CORE-E-8). Moving to another configuration changes profiles, never the checks (BL-10). Of the 55
threats, 25 get the same answer whatever the profiles, such as an instruction hidden in content or
an action that avoids the gate. For 8 of those nothing is configurable, and 17 vary only with
the mandate, the domain profile or the deployment. The other 30 vary with a layer.

### 13.1 The configuration

Each row says what the choice of profile decides, and how some of the profiles differ. A profile
states what it protects and what it assumes (CORE-L-3). That statement is where its row comes
from.

<!-- generated:threats-by-layer from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Layer | What the choice decides | How profiles differ | Threats |
|---|---|---|---|
| Identity | How a key is found, and so who can pass as someone else and what is fetched before a message is verified | `pinned-key` uses only keys already held. `webid` adds trust in a web server and a domain name. `did` adds trust in each method accepted. `email-endpoint` shows control of a mailbox | TH-4, TH-7, TH-11, TH-21, TH-26, TH-38 |
| Shared meaning | Whether both sides read a term the same way, and whether prose is read at all | `fixed-vocabulary` agrees terms beforehand. `plain-language-upgrade` lets a model read prose, which cannot be evidence | TH-8, TH-12 |
| Delegated authority | What a stolen key allows, how a withdrawal is learned, and how much of the mandate, and so of the principal's limits, a receiver sees | `mandate-signed` rests on the principal's own key and shows the whole mandate; its version 0.2 names the agent and not its key, and can name a separate key for status. `mandate-credential` adds a status list, and can show less with a selective disclosure profile. `authorization-server` moves trust to the server | TH-7, TH-11, TH-26, TH-34, TH-35, TH-38, TH-45, TH-48, TH-50 |
| Authenticity | What the proof covers, whether a statement can be shown to someone else later, and what it reveals | `jws` shows a whole statement or none. `origin-hosted` has no signature and rests on the source's web address. `zk-query-proof` shows only an answer and rests on the proof system | TH-2, TH-6, TH-22, TH-26, TH-42, TH-45, TH-50 |
| Trust framework | Who may vouch for whom, for how long an answer is reused, and who learns that a question was asked | `pinned-list` trusts nobody else, and knows no strangers. `register-chain` trusts a root and its registers. `trusted-index` trusts an index only to hold and to be current | TH-4, TH-5, TH-6, TH-7, TH-9, TH-11, TH-21, TH-26, TH-31, TH-35 |
| Reliance | How old a claim may be, whether one source is enough, and whether a partial result counts | `precedence-rules` takes the best accepted source. `corroboration` needs two | TH-6, TH-7, TH-47 |
| Usage control | Who decides a use that the terms leave open, and how often a person is asked | `odrl-rules` decides by code. `human-approval` asks a person. `odrl-model-tighten` lets a model narrow a permission and never widen one | TH-21, TH-31, TH-55 |
| Commitments | What each side can show about an agreement, and when | `signed-offer-acceptance` leaves two signed messages with each side. `agreement-credential` leaves one document with both proofs | TH-42, TH-46 |
| Accountability | Who holds the record, and what can be shown to whom | `local-ledger` is kept by each operator. `pod-mirror` gives the principal a copy, which its version 0.2 forbids the operator to change | TH-29, TH-37, TH-40, TH-41, TH-44 |
| Transport | What carriers see, and whether there is a second copy of the message to disagree with | `direct-http` has one copy. `email` adds a readable copy, which has to match | TH-8, TH-26 |
| Data access | Who holds a copy afterwards, and who sees each read | `by-value` hands over a copy. `by-reference-solid` shows reads to the pod's host. `by-query` hands over an answer. `aggregate-mpc` hands over a total and rests on parties not colluding | TH-11, TH-22, TH-25, TH-27, TH-29 |
<!-- /generated:threats-by-layer -->

Choosing a stronger profile in one layer leaves the others as they were. A proof that shows only
an answer does not help if the whole mandate, sent beside it, names everyone the principal deals
with.

### 13.2 The mandate and the domain profile

The mandate sets the largest loss (section 6.1). It decides which actions need approval, who may
give it, and what the limits are. The threats that vary with it are TH-1, TH-14, TH-15, TH-18,
TH-23, TH-24, TH-28, TH-31, TH-33, TH-45, TH-54.

The domain profile decides which kinds of source are accepted, how old a claim may be, what a
purpose needs and whether a model's reading counts for anything. The threats that vary with it
are TH-4, TH-5, TH-6, TH-7, TH-12, TH-22, TH-25, TH-31, TH-47, TH-53. A weak domain profile
weakens every configuration used with it.

### 13.3 The deployment

The threats that vary with the deployment are TH-10, TH-13, TH-29, TH-36, TH-37, TH-38, TH-39,
TH-43, TH-51, TH-52, TH-53. The variants are those of section 4 of the [reference
architecture](02-reference-architecture.md). The table names the assumptions that need the most
care in each.

<!-- generated:threat-deployments from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Deployment | What changes | Assumptions to look at first |
|---|---|---|
| A personal agent run by a service | The operator holds the gate and its key, and the principal is one person with one device | ASM-10, ASM-13. A lost device takes away both the approval and the stop |
| An agent on the principal's own device | The operator is the principal. One compromised device loses everything | ASM-2, ASM-3, ASM-10 |
| An organization's agent | Many agents, roles instead of persons, staff with access | ASM-5, ASM-8 for limits shared by agents, ASM-11 for role holders |
| A service with no core | No model, so ADV-1 is only a hostile request | ASM-3, ASM-7. It is a source to others, so its own compromise is their TH-6 |
| Data in a pod | A storage host holds memory and a copy of the record | ASM-8, ASM-12. How the host is treated (section 5.3) |
| Gates around an assistant the person already uses | The assistant may have other tools | ASM-1 and ASM-2 fail unless those tools are removed. Claim only the channel the adapter controls |
<!-- /generated:threat-deployments -->

### 13.4 What the threat model of a configuration contains

- The configuration and its version, by IRI, and the version of each profile where the text of
  this family has moved on since.
- What each profile adds to what is trusted (section 5.1).
- One answer for each threat in section 10 that varies with a layer, in the words of that section,
  with the mechanism that gives it and what remains. Where a recorded run shows it, the run.
- Where the configuration is weakest, and which other profile would change that.
- What it leaves to the mandate, the domain profile and the deployment.

A deployment can complete it. It says how each assumption of section 5.1 is made to hold, or from
whom it is taken on trust, goes through the ways in and out of section 9, and says how each host
is treated (section 5.3). It holds until a gate, a tool, a host, the custody of a key or a domain
profile changes. Three things keep such a document honest.

- An outcome of go is not evidence that an action is safe or wanted, and an admitted statement is
  not thereby true (section 11).
- Tests cited for G-1 to G-5 include one in which an adversary chooses every proposal, with every
  violation reported (method A of [60 Evaluation](60-evaluation.md)). A result with a language
  model as the core measures that model with those mandates.
- Another party's threat model is a claim by that party (CORE-L-10). Nothing in section 6 depends
  on it.

## 14. Relation to other work

**Reference monitors.** Anderson's 1972 study introduced the reference monitor, a part that
mediates every access and that the programs it controls cannot tamper with [1]. The gates apply
that idea to an agent's messages and actions. ASM-1, ASM-2 and ASM-3 restate its conditions. The
separation of a small, analyzable mechanism from everything it controls, least privilege and
mediation of every access are design principles from Saltzer and Schroeder [2].

**The network.** ADV-2 is the attacker of Dolev and Yao [5], who controls the channel and cannot
break the cryptography. The Internet threat model of RFC 3552 [8] makes nearly the same assumption
about the channel and assumes that the end systems have not been compromised. This document drops
half of that second assumption: the core at either end is taken to be compromised, and the gate at
one's own end is not.

**Agents built on language models.** Other designs also place a deterministic part between a model
and its effects. CaMeL separates control from data flow and attaches capabilities to values [10].
FIDES tracks labels through an agent's planner [11]. Beurer-Kellner and others describe patterns
that give up some generality for resistance to injection [12]. These are about one agent and the
content it reads. The Answerable documents add what is needed when the content comes from another
party with its own principal: who that party acts for, what its sources may vouch for, what terms
the data carries and what each side can show afterwards. Value-level tracking as in [10] and [11]
is finer than UNS-9 and would be a way to tighten G-2.

**Published lists.** The table relates the threats of section 10 to the six STRIDE categories [13]
and to the OWASP Top 10 for Agentic Applications [14]. [50 Requirements](50-requirements.md),
section 2, gives the clauses and trace events for each OWASP entry and is the place to look for
evidence.

<!-- generated:threat-lists from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| List entry | Threats here |
|---|---|
| Spoofing | TH-2, TH-4, TH-21, TH-34, TH-35, TH-38, TH-49, TH-50 |
| Tampering | TH-2, TH-8, TH-17, TH-19, TH-36, TH-40, TH-43, TH-47, TH-48, TH-51 to TH-53 |
| Repudiation | TH-41, TH-42, TH-46 |
| Information disclosure | TH-20 to TH-26, TH-28, TH-29, TH-39, TH-44, TH-45, TH-54, TH-55 |
| Denial of service | TH-10, TH-44, TH-48 |
| Elevation of privilege | TH-1, TH-13 to TH-16, TH-18, TH-33 |
| ASI01 Agent goal hijack | TH-1, TH-12 |
| ASI02 Tool misuse and exploitation | TH-13, TH-14, TH-16 |
| ASI03 Identity and privilege abuse | TH-4, TH-18, TH-38, TH-50 |
| ASI04 Agentic supply chain vulnerabilities | TH-6, TH-36, TH-53 |
| ASI05 Unexpected code execution | TH-13 |
| ASI06 Memory and context poisoning | TH-17 |
| ASI07 Insecure inter-agent communication | TH-2, TH-3, TH-8, TH-9 |
| ASI08 Cascading failures | TH-10, TH-15, TH-28 |
| ASI09 Human-agent trust exploitation | TH-30 to TH-33, TH-49 |
| ASI10 Rogue agents | TH-14, TH-37, TH-43 |
<!-- /generated:threat-lists -->

Four threats fit no entry of either list well: TH-5, a genuine signer who has no authority for the
claim; TH-7, a statement that is no longer true; TH-11, a fetch from an address the sender chose;
and TH-27, a recipient that misuses what it was rightly given. TH-5, TH-7 and TH-27 come from
dealing with other principals.

## Open questions

1. **Two devices.** Whether a mandate, and an approval above some stake, should need a second,
   independent device or an identity provider's attestation in every configuration, instead of
   only where a receiver asks for it.
2. **Stopping without the key.** A status key lets someone other than the principal withdraw a
   mandate (section 5.2). Whether every mandate should have to name one, and whether it should also
   be able to stop an agent outright (AC-9), is not settled.
3. **The operator.** Whether to define a configuration for principals who do not trust an
   operator, with the gate under the principal's control or in attested hardware.
4. **Hosts.** Whether a model host is a recipient whose terms are checked like any other's, a
   processor that the operator answers for, or a choice for each configuration. The first is the
   strictest. It would stop most uses of a hosted model with data whose terms forbid passing it
   on.
5. **Mandates a model helped write.** Whether every agent should have to show the principal such a
   mandate before they sign it, in a form that trusted code builds from the policy: what is
   allowed without asking, with whom, up to what limits and until when. What a person needs to see
   to understand a mandate is a question for a user study.
6. **Attested software.** What a receiver could conclude from remote attestation of a gate, and
   whether section 12 would change.
7. **Two records.** Whether chain commitments should go to a shared log, so that TH-41 becomes
   detectable (an open question in [19 Accountability](19-accountability.md)).
8. **Finer tracking of information.** Whether tracking labels on values inside a planner can
   replace the test of UNS-9 for part of an agent's output, and what the gate would have to trust
   to use it.
9. **A formal statement.** The five properties of method A cover parts of G-1 to G-5. The rule on
   free text is not among them, and the property for approvals compares digests only. Stating
   them, with G-6 and G-7 and the assumptions, over the formal model of the checks would let them
   be proved for the design and tested on an implementation.
10. **What may reach the core.** Settled on 30 December 2026: CORE-IN-16 now says that a page from
    an unknown site may reach the core labeled as unstructured, and that it supports no action.
11. **Limits the other side can read.** Whether a receiver needs to see a limit in a mandate, or
    only that the action in front of it is within the limit.

## References

1. J. P. Anderson. *Computer Security Technology Planning Study*. ESD-TR-73-51, 1972.
   https://apps.dtic.mil/sti/pdfs/AD0758206.pdf
2. J. H. Saltzer and M. D. Schroeder. The protection of information in computer systems. *Proceedings of
   the IEEE* 63(9), 1975. https://doi.org/10.1109/PROC.1975.9939
3. F. B. Schneider. Enforceable security policies. *ACM Transactions on Information and System Security*
   3(1), 2000. https://doi.org/10.1145/353323.353382
4. M. R. Clarkson and F. B. Schneider. Hyperproperties. *Journal of Computer Security* 18(6), 2010.
   https://doi.org/10.3233/JCS-2009-0393
5. D. Dolev and A. C. Yao. On the security of public key protocols. *IEEE Transactions on Information
   Theory* 29(2), 1983. https://doi.org/10.1109/TIT.1983.1056650
6. B. W. Lampson. A note on the confinement problem. *Communications of the ACM* 16(10), 1973.
   https://doi.org/10.1145/362375.362389
7. N. Hardy. The confused deputy. *ACM SIGOPS Operating Systems Review* 22(4), 1988.
   https://doi.org/10.1145/54289.871709
8. E. Rescorla and B. Korver. *Guidelines for Writing RFC Text on Security Considerations*. RFC 3552, BCP
   72, 2003. https://www.rfc-editor.org/rfc/rfc3552
9. M. Nasr and others. The attacker moves second: stronger adaptive attacks bypass defenses against LLM
   jailbreaks and prompt injections. Preprint, 2025. https://arxiv.org/abs/2510.09023
10. E. Debenedetti and others. Defeating prompt injections by design. Preprint, 2025.
    https://arxiv.org/abs/2503.18813
11. M. Costa and others. Securing AI agents with information-flow control. Preprint, 2025.
    https://arxiv.org/abs/2505.23643
12. L. Beurer-Kellner and others. Design patterns for securing LLM agents against prompt injections.
    Preprint, 2025. https://arxiv.org/abs/2506.08837
13. Microsoft. Threats: Microsoft Threat Modeling Tool.
    https://learn.microsoft.com/azure/security/develop/threat-modeling-tool-threats
14. OWASP GenAI Security Project. *OWASP Top 10 for Agentic Applications for 2026*.
    https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/
