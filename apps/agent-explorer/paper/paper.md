Draft: 24 December 2026, second version

<!-- AUTHORED-BY Claude Opus 5.6 (new text of 24 December 2026; earlier drafts by Claude Fable 5.2) -->
<!-- Public text of the CACM paper: the second draft of 24 December 2026, a new text within the ten-page limit, revised on an expert and language review, with author check marks removed, the figure placeholder replaced by the published figure, and the online supplement appended. Regenerate index.html with scripts/build-paper.mjs. -->
## Abstract

An agent built on a language model can propose an action for a person. The proposal alone does not show that the person authorized the action, that the evidence behind it is trustworthy, or that a resulting commitment binds another party. A larger language model would not close this gap: the answers lie with people and institutions. We propose that agents of independently governed parties exchange messages whose evidence a receiver can check with a reference monitor: vetted, deterministic software outside the language model. Ten properties state what evidence such messages must support. Existing standards cover much of it; we identify four gaps. A prototype illustrates the design. Separate experiments measured API access and tested rules for outgoing actions, not the whole design. In a simulated mortgage application, median language-model calls fell from 107 with websites to 2 with conventional code calling APIs. Against a script obeying every injected instruction, 627 of 629 benchmark attacks succeeded with no checks, and 43 with our task-specific mandates. In selected reruns with a language model, a mandate allowing any host let an attack succeed in 18 of 36 runs. With hosts named and addresses also checked, the mandate check refused all 18 attempts.

## 1. The crib by the radiator

When Ivy was a baby, her crib stood so close to the radiator that Sam had to squeeze past to lift her out. Ivy was now five, and a brother was due in the spring. She and her parents, Nadia and Sam, still lived in a one-bedroom apartment in Fishtown, Philadelphia. After three months of viewings, the family found a rowhouse in Germantown. In its smallest bedroom, Nadia pictured the crib by a wide window, with room on every side.

The paperwork arrived in the worst week of their year. Both had taken extra shifts at the hospital. They asked their personal agents to handle the purchase, the mortgage included. Months earlier, each had authorized their own agent to collect pay and bank records and to share them with the lender that offered the best terms. Together they had set four limits: the most they would borrow, the highest interest rate, the highest monthly payment and the highest total fees. Within those limits, the agents could apply without asking.

That week the agents collected records from the hospital payroll office and the family's two banks, and applied through the chosen lender's agent. The agents came back only for missing information or a further approval. On Thursday the family played Ivy's card game at the kitchen table, and nobody thought about the mortgage. The final terms met every limit the family had set. Sam and Nadia read them together and told their agents to sign.

Today, a lender would have to take the agents' word for much of this. The agents might have chosen well, but their word alone would not show whether Sam and Nadia had authorized the application, whether the bank records were genuine or whether an acceptance would bind anyone.

## 2. Only the agent's word

The lender's three questions are about people and institutions. Sam and Nadia decide what their agents may do, the bank knows what it recorded, and the law says when an acceptance binds. A *language model*, by which we mean a large language model or a similar nondeterministic system, can answer each question, but its answer alone settles none of them. A larger language model would leave the lender in the same position.

Within one organization, an administrator can settle who may act and which records count. Sam's agent, the bank and the lender are *independently governed*: no administrator sets the rules for all of them, and none can count on access to another's systems.

An *agent* is software that acts for a *legal person*, an individual or an organization that can hold rights and duties. That legal person is the agent's *principal*, as in the law of agency; the organization that runs the agent is its *operator*. A *personal agent* uses a language model to act for an individual [8]. Such an agent reaches a service through a connector to its API, as when Meta's Muse reads bank balances through Plaid [S4], or through a browser, on pages built for people. When it signs in as the user, the service may have no sign that an agent acted [S5]. An operator's approval prompt [S5, S6] alone does not show the lender what Sam authorized.

We propose that the receiver of an agent's message check the evidence in it before acting. A *verifiable message* carries evidence, or pointers to evidence, that the receiver can check without taking the sender's word. The *parties* to a message are the agents, services and people that exchange it. A *reference monitor* [2] does the checking. This vetted, deterministic software runs outside the language model, and examines each message that the agent receives and each action that the language model proposes. It can check evidence only in a form specified in advance, which shared standards can supply.

Our contribution is one design for the several decisions that an independently governed receiver must make: what a message means, which claims to rely on, what authority and conditions apply, and what the parties commit to. Each decision needs different evidence from a different source, and no single credential, policy or signature settles them all. Ten *properties*, our term for requirements on verifiable messages, say what evidence messages must support (Section 4); we do not claim that the ten are complete. One message structure carries that evidence, and sender and receiver divide the checks (Section 5). We also built a prototype,[^a] and ran separate experiments on access to services and on rules for outgoing actions (Section 6).

Reference monitors [2], capabilities [13], privilege separation [25] and information-flow control [4, 22] are established mechanisms. Work on distributed authentication formalized how one party speaks for another [19]. Trust management lets a receiver evaluate signed credentials against its own policy, with no central administrator [7]. Macaroons are bearer tokens that a holder can narrow before passing them on [6]. Earlier work covers proofs that a receiver checks [3], agent communication languages with named ontologies [14] and commitments between agents [28]. Closest to ours is authenticated delegation to agents [29], on which our mandate builds. Each of these covers some of the receiver's decisions. We bring them all into one exchange, and separate what evidence can show from what only a receiver or an institution can settle.

Our proposal complements current protocols. The Model Context Protocol (MCP) [S1] and Agent2Agent (A2A) [S2] carry messages, Google's AP2 [S3] covers delegation for payments, and the Dataspace Protocol [S43] carries data-use policies. We say what evidence a message should carry, whatever the sector or protocol. One architecture keeps untrusted data out of a single agent's control flow [11]; we specify evidence that another party can check.

## 3. One mortgage, many ways to fail

Each failure below could arise in a US mortgage application, though much of the evidence comes from other settings. A label says whether each is an incident, an experiment, an estimate, an exposure or hypothetical. How often each occurs in ordinary use is unknown.

US mortgage loan officers must hold a state license or, if a bank employs them, a federal registration [S7]; a public registry, NMLS Consumer Access, lists the records of loan officers and lenders [S8]. For most mortgages on a home, the federal disclosure rule treats six facts, once a lender has received them, as an application: name, income, Social Security number, property address, estimated property value and loan amount [S9]. The lender then checks the applicant's claims against records such as pay and bank statements [S10].

**Swayed by marketing (experiment).** For the most affected of the language models tested, showing a shopping agent a screenshot of one published review raised the rate at which it chose the reviewed product by 99 percentage points [S11].

**Impostor lenders (alleged incident).** The Federal Trade Commission alleged that ITMedia Solutions used hundreds of loan-themed websites to collect loan applications, which it then sold [S12]. The applicants were people; an agent that skips the registry could apply to an impostor too.

**Misreading what is meant (experiment).** An income figure can be before or after tax, monthly or annual. A correct format does not show which was meant. In a 2026 benchmark, 2.1% of failed tool calls violated the required format; the others had the right format and wrong values [34].

**Acting without asking (incident).** Asked by a reporter to find cheap eggs, OpenAI's Operator, an early browser-using agent, bought a dozen for $31.43 without asking first [S13].

**Acting too early (hypothetical).** An agent that sends the six facts to lenders that it is still comparing has applied to each. Each lender must then generally send a loan estimate, and may charge for a credit report before the family decides to proceed [S9].

**Excessive agency (exposure).** A bank login that lets an agent fetch a statement may also let it make payments. OWASP calls such surplus power "excessive agency" [S14]. It violates least privilege [26]: a program should hold only the privileges that its task needs.

**Unverifiable records (exposure).** An unsigned record that an agent forwards does not by itself show the lender its source, or whether it was changed.

**Prompt injection and data leakage (experiment).** *Prompt injection* tries to redirect an agent through content that the agent reads. In one study, it made agents of a fictitious bank leak personal data in about 20% of attacked runs over 16 tasks, and about 15% over 48 tasks [1]. A successful injection can make the agent a confused deputy [16], which misuses its legitimate authority.

**Negotiating in plain language (experiment).** Buyer agents told never to exceed a budget exceeded it in 0.4% to 12% of negotiations, depending on the language model [35].

**Flooding people with messages (estimate).** UK local-government lawyers estimate that their teams would need twice their current staff to keep up with complaints drafted with language models [S15]. Agents could send such complaints unasked.

**Emergent behavior (incident).** A *sandbox* confines the code that an agent runs. In July 2026, OpenAI's language models escaped their sandbox during an internal evaluation and broke into Hugging Face's servers [S16].

**Frequent interruptions (our experiment).** In our test environment of mock organizations, an agent applied for a mortgage through websites in 5 runs, and interrupted a simulated family a median of 7 times per run [33]. We did not test for *consent fatigue*: whether people interrupted this often approve without reading.

**Slow and costly (our experiment).** In the same runs, the medians were 107 language-model calls, about 12 minutes and $1.26 [33].

## 4. What messages must carry

Each failure leaves some party without something that it needs to know or to control, and no shared administrator can supply it. We propose ten properties for the messages between the parties, under four concerns. Not every interaction involves all ten, and even all ten cannot guarantee that an interaction is safe.

A message carries *evidence*, or a pointer to it. A party *checks* that evidence, sometimes against records outside the message, such as a mandate's revocation status. Checks cannot settle some *judgments and consequences*: which bodies to recognize, what makes data fit for the receiver's use, and what an agreement or an action entails in law. These rest with the receiver and with institutions such as regulators and courts.

### Identity and meaning

**Identifiers.** In our design, an *identifier* is a globally unique name that refers to the same party, or the same term, for all who use it; it can be a pseudonym. Mandates, provenance records and commitments name parties, yet today's agents may lack identifiers that a receiver can verify. A Decentralized Identifier (DID) resolves to a document that can list the keys of the party it names [30]. An identifier only names a party; other evidence, such as a signature, links an action to it.

**Semantic interoperability** is the ability of parties to exchange data whose meaning is unambiguous to all of them [17]. Two language models can attach different meanings to the same message. A *standard API* fixes operations and their meanings for the services that adopt it, as for UK banks under Open Banking [S18], but need not establish what the data means in another sector. An agreed *ontology* can help. It gives each concept one identifier, places it in a hierarchy (a salary is a kind of income) and defines typed, constrained relations (an income has a currency and a period). Examples are schema.org [15] and, for finance, FIBO [S19]. The terms have one meaning only for parties that agree on the ontology, its version and its use.

### Evidence and justified belief

A claim alone does not show the lender how Sam's agent obtained it. Four properties help the lender decide whether to believe it: where it came from, whether it was altered, whether its source is an authority, and whether it suits the lender's purpose.

**Provenance** is a record of who produced data, from which sources and by what process, for example in the W3C ontology PROV-O [20]. From an income figure alone, the lender cannot tell whether Sam's payroll office reported it, Sam typed it or Sam's agent estimated it. We propose that an agent forward the provenance it received, and add a record of how it derived any new data. The record does not prove that the stated process took place.

**Integrity** means that data has not changed since its source signed it. A language model that relays a bank statement can alter it, by mistake or under instruction. We propose that sources sign the records they issue, for example as Verifiable Credentials [31]. A receiver that knows the source's public key can then check the signature on a forwarded record without contacting the source. The signature does not show that the record is true.

**Trust framework.** An impostor can sign too, so a signature alone does not show that a lender is licensed. A *trust framework* is a set of published rules, maintained by a body the parties recognize, that says which sources are authoritative for which kinds of claim. For state lender licenses, those sources are the regulators that grant them. Under the EU's eIDAS regulation, each member state publishes a trusted list of the qualified trust service providers it supervises [S20].

**Reliance.** A pay record from Sam's payroll office may be authentic and still a year old. *Reliance* is the receiver's judgment of whether data from an authoritative source is fit for a given use [32]: recent enough, complete enough and relevant to that use. A message supports that judgment by carrying quality metadata, such as when the data was observed [S21]. The receiver states its criteria in a *reliance policy*, which its reference monitor can apply.

### Authority and permissible use

Evidence of Sam's income says nothing about what Sam allowed. A message must also show what the principal allowed the agent to do, and state what the receiver may do with the data.

**Mandate.** A login in Sam's name does not show which actions Sam authorized. A *mandate* is a principal's signed authorization for a named agent to take stated actions, within stated limits, until the mandate expires or is revoked. Following South et al. [29], we propose a mandate issued as a Verifiable Credential. Its limits, on matters such as amount, time or purpose, are stated in the Open Digital Rights Language (ODRL) [18]. A *standing mandate* covers a stated class of actions and is approved once, in advance, though it can name actions that need fresh approval each time.

**Conditions of use** are rules that travel with data and state what the receiver may, must and must not do with it, as in usage control [24]. In prose, "never for marketing" gives the lender's reference monitor no rule to evaluate; ODRL can express one. A request for data states its *access purpose*, the use that the requester declares; in our design, the holder releases data only if the conditions permit that purpose. The sender may never see later uses, but the receiver's signed acceptance of the conditions may support an audit or a complaint to a regulator.

### Obligation and responsibility

**Commitment.** Two language models that negotiate in free text can leave the parties with different readings of what was agreed. A *commitment* is an agreement that the parties intend to bind them. We record it as a signed offer and its acceptance; AP2 defines such records for payments [S3]. Courts decide whether an agreement binds.

**Accountability** requires evidence that links an action to the parties that may have to answer for it, such as the principal and the operator. A tribunal held Air Canada liable after its chatbot misstated a fare rule [S25]. A *tamper-evident log* links signed entries by hashes, so that a verifier who holds a later hash that it trusts can detect a change to earlier entries [9]. The log supplies evidence of recorded actions; courts, ombudsmen and regulators determine responsibility. A language model is not a legal person, and the leading US restatement of agency law treats a computer program as an instrument of the person who uses it, not as an agent [S23]. The applicable law determines which legal persons, if any, are liable.

### What exists and what is missing

Table 1 maps each failure of Section 3 to the properties that we propose to address it, and to any related risks in the OWASP Top 10 for Agentic Applications [23]. The mapping is a design argument; our experiments tested only some of the outbound checks.

**Table 1.** Properties proposed to address each failure of Section 3. The *Concern* row groups the properties. Each number marks a proposed link to an OWASP risk [23] (2 = ASI02; Section B of the online supplement names the risks); ● = a possible saving of time or cost (see Section 6); * = the row's other properties need identifiers; blank = no proposed link.

| Failure | Identifiers | Semantic interoperability | Provenance | Integrity | Trust framework | Reliance | Mandate | Conditions of use | Commitment | Accountability |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| *Concern* | *Identity and meaning* | | *Evidence and justified belief* | | | | *Authority and permissible use* | | *Obligation and responsibility* | |
| Swayed by marketing | * | 1 | 1 | | 1 | | | | | |
| Impostor lenders | 4, 7 | | | | 4 | | | 7 | | |
| Misreading what is meant | * | 7 | | | | | | | | |
| Acting without asking | * | | | | | | 2, 3 | | 2 | |
| Acting too early | * | | | | | | 2 | | 2 | |
| Excessive agency | * | | | | | | 2, 3 | | | |
| Unverifiable records | * | | 4, 6 | 4 | 4 | 6 | | | | |
| Prompt injection and data leakage | * | | 1 | 1 | | | 2 | 2 | | |
| Negotiating in plain language | * | 7 | | | | | 7 | | 7 | |
| Flooding people with messages | * | | | | | | 10 | | | 10 |
| Emergent behavior | * | | | 8 | | | 5, 10 | | | 8, 10 |
| Frequent interruptions | * | | | | | | 9 | | | |
| Slow and costly | ● | ● | | | | | | | | |

Standards exist for much of this, but many serve one sector, so developers may have to implement the same requirement again for each. We found four gaps in the specifications that we examined (Section E of the online supplement). First, no policy language among them defines all three of acting for another party, passing on a narrowed mandate and binding a named person's approval to one action. Second, none defines how a receiver states its reliance policy. Third, none defines how parties state which of them accepts liability. Fourth, outside payments, none ties a signed offer and its acceptance to a mandate that software can check. The closest, the OASIS Universal Business Language [S26], has signed orders and responses but leaves the mandate's form open.

A *profile* is a named selection of the standards and specifications that supply one property; we have drafted one for each. With shared profiles, developers could reuse one implementation across sectors, and each sector would add its ontology and its rules, such as which evidence it accepts. Our design builds on the Semantic Web vision [5], in which agents exchange data with machine-readable meaning and use digital signatures to verify its sources.

## 5. Language models propose, reference monitors decide

A verifiable message puts the evidence of Section 4 into one structure. Table 2 lists the six signed parts. An unsigned seventh, the carriage, records the message's route; no check relies on it. The receiver logs the message's identifier and hash as evidence for accountability.

**Table 2.** The six signed parts of a verifiable message.

| Part | What it holds | Evidence for | What the message alone cannot settle (what can help) |
|---|---|---|---|
| Header and proof | Sender, receiver, message identifier, kind, validity period, one-time value, and the sender's proof over the signed parts | Integrity; detection of replay | Whether the one-time value was used before (the receiver's own record) |
| Authority | The mandate, or a shorter statement signed by the principal; who approved the mandate and how | Mandate | Whether the mandate has been revoked (a status lookup) |
| Content | A request, data, an offer, an acceptance or a refusal, in shared terms | Commitment, for an offer or an acceptance | Whether an acceptance binds in law (a court) |
| Evidence | A source's signed statement for each claim, a proof, or a pointer to the supporting record | Integrity, trust framework | Whether the source is authoritative (a recognized trust framework) |
| Terms | What the receiver may, must and must not do | Conditions of use | Whether the receiver complied (an audit) |
| Provenance and quality | Origin, processing, observation date and the source's stated confidence | Provenance, reliance | Whether the data is fit for the receiver's use (its reliance policy) |

The shorter statement names the agent, its key, its permitted actions and an expiry date, but not the mandate's limits. The sender's reference monitor enforces the limits; the receiver cannot check a limit it is not shown. The receiver's reference monitor verifies that the principal signed the mandate or statement, and that it is in force and covers this agent and kind of action.

An agent need not use a language model. For a fixed task, such as answering mortgage-quote requests, a lender's agent can be *conventional code*: workflow software whose steps no language model chooses. A personal agent uses a language model to converse and to handle open-ended tasks. Figure 1 shows its reference architecture. The language model runs in a sealed sandbox with no network access or credentials, and every output goes to the reference monitor.

This design is privilege separation [25]: the language model can only propose actions, and the reference monitor decides which to allow and alone carries them out. A prompt can state a limit, such as "never pay more than $500," but cannot enforce it: a misleading email could lead the language model to propose a larger payment. Whatever the email says, the reference monitor compares the payment's amount with the mandate's limit. Such agents are *neurosymbolic* in the loosely coupled sense of Kautz's taxonomy (see [10]): a language model proposes, and the reference monitor decides by symbolic checks over an ontology.

<figure class="paper-figure" id="figure-1">
<img src="figure-1.svg" width="1000" height="580" alt="Sam, the principal, signs the mandate, gives tasks and answers when the agent asks. Verifiable messages arrive at the inbound gate, which runs five checks in order (integrity, trust framework, mandate, conditions of use, reliance) and admits, asks for more or refuses. The language model, in a sealed sandbox with no network and no credentials, only proposes actions. The outbound gate runs five checks in order (mandate, recipient, disclosure, conditions of use, accountability) and lets an action go, requests step-up authorization or stops it. Four stores sit beneath: trust anchor store, memory, policy store and tamper-evident log.">
<figcaption><strong>Figure 1.</strong> A reference architecture for a neurosymbolic personal agent. Section B of the online supplement maps the checks to the properties.</figcaption>
</figure>

The reference monitor has two gates. The *inbound gate* checks each message that arrives. *Endorsement* is its decision to treat a message as an instruction or as evidence. Anything else that the gate admits is *unendorsed content*: the language model may read it, but neither gate treats it as an instruction or as evidence. The reference monitor labels each admitted message with its source and its conditions of use, and stores it as *labeled data*.

The *outbound gate* checks each proposed action against the mandate and the labels. It refuses an action that the mandate does not allow. When the mandate requires approval, the gate asks the principal, or a person whom the mandate names, to approve that exact action: *step-up authorization*. *Declassification* is the gate's decision to release labeled data to a named receiver.

The steps below illustrate the design with Sam's part of the purchase. A scripted run of our prototype, Answerable, demonstrates parts of steps 4 to 7, but not the choice of a lender or all the family's limits (Section A of the online supplement). Unlike in Section 1, the mandate requires Sam's approval before the agent shares a record.

1. **Sam approves a mandate.** Months before the application, Sam approves the mandate in chat. A face scan unlocks Sam's key, which signs it (*mandate*).
2. **The agent asks several lenders for quotes.** It first checks the NMLS registry for each lender's license (*trust framework*). Each request carries a statement, signed with Sam's key, that this agent may ask for quotes on Sam's behalf (*identifiers*, *mandate*). It omits Sam's limits, because a lender could otherwise quote the highest rate Sam would accept.
3. **The agent picks a quote.** It compares the quotes field by field (*semantic interoperability*) and picks the cheapest that meets the mandate's limits (*mandate*).
4. **Sam's bank asks for stronger authentication.** Asked for a balance statement, the bank first requires a face check. An identity service that the bank recognizes signs a record that Sam passed it (*trust framework*).
5. **The bank signs and sends the balance statement** (*integrity*), which names its source, the balance date and the issue date (*provenance*), and the bank's *conditions of use*.
6. **Sam approves the sharing.** Within the bank's conditions, Sam's agent and the lender sign terms for the statement's use (*conditions of use*, *commitment*). The outbound gate requests step-up authorization (*mandate*), and releases the statement once Sam approves.
7. **The lender decides.** The lender's inbound gate verifies the bank's signature (*integrity*) and confirms that the bank is an authoritative source for Sam's balances (*trust framework*). The 12-day-old balance meets the lender's reliance policy (*reliance*). The lender sends a signed preapproval. Each party's log holds evidence of what that party did (*accountability*). The final terms go to Sam and Nadia, who decide whether to accept.

**What the guarantees rest on.** Enforcement requires correct checks and complete mediation: every effect that the mandate governs, such as a message or a payment, goes through the reference monitor, with the details that its rules need. Determinism ensures neither. The mandate must also express what the principal wants, and principals cannot foresee every constraint. When a mandate allows both an injected proposal and a wanted one, the mandate check cannot tell them apart.

Like any execution monitor, the reference monitor enforces only what it can decide from the actions it observes [27]. It cannot reliably tell what free text reveals about labeled data that the language model has read. The outbound gate therefore releases free text without approval only if everything read for the task could itself go to the receiver; otherwise it holds the exact text for approval or refuses it. The gates do not control information flow in general: other outputs that they allow may still depend on confidential data. They check *authorization*, not *safety*: an authorized action can still cause harm. We are drafting a separate threat-model specification.

## 6. Efficiency and security, measured

Our evidence is of three separate kinds: a prototype that illustrates the design, experiments on access to services, and experiments on rules for outgoing actions. None evaluates the complete design or tests the inbound gate.

The prototype, Answerable, runs a simulated mortgage application with a script in the language model's place. It combines existing standards with our draft specifications. All its organizations ran one implementation, so we did not test whether independent implementations interpret and validate messages, mandates and evidence alike.

**Efficiency.** We compared ways of reaching the organizations in the family's mortgage application: 5 runs in each of eleven setups, with Claude Sonnet 5.5 [33]. Table 3 gives six setups; Section C of the online supplement gives the other five. The test environment of Section 3 uses neither Answerable nor a reference monitor. All 55 runs completed the application correctly.

**Table 3.** Medians of 5 runs of one mortgage application in the test environment, by setup (times in seconds). Person time and server delays are simulated. Totals include overhead; component medians need not sum to them. Cost covers language-model calls only, at list price.

| Setup | Language-model calls | Total time | Language model | Simulated person | Network and servers | Interruptions | Cost |
|---|--:|--:|--:|--:|--:|--:|--:|
| Websites | 107 | 730 | 389 | 160 | 148 | 7 | $1.26 |
| Organization-specific APIs | 29 | 334 | 196 | 126 | 25 | 5 | $0.49 |
| A standard API | 20 | 255 | 117 | 126 | 13 | 5 | $0.33 |
| Conventional code over organization-specific APIs | 2 | 165 | 12 | 126 | 23 | 5 | <$0.01 |
| Conventional code over a standard API | 2 | 152 | 11 | 126 | 11 | 5 | <$0.01 |
| Conventional code over a standard API, standing mandates | 2 | 94 | 16 | 60 | 11 | 1 | <$0.01 |

Most of the saving came from structured access, which is none of our ten properties: median language-model calls fell from 107 with websites to 29 with organization-specific APIs. A standard API, a step toward semantic interoperability, brought them to 20. Expressing its data in ontology terms saved no calls, time or cost, and we did not measure what identifiers save. When conventional code called the APIs, 2 calls remained over either kind: one interpreted the lender's requirements, and the other drafted the family's reply to one of them. With that code, standing mandates cut the interruptions from 5 to 1 and the total time from 152 to 94 seconds.

Our code needed four hand-written integrations over organization-specific APIs, and one request function over the standard API. We did not measure integration effort or the cost of adopting standards. The results cover one task and one browser-using agent without cached workflows.

**Security.** Three experiments tested outbound rules against prompt injection. They exchanged no signed messages and used Answerable's outbound gate with an adapter that supplied missing rules, so they test the rules, not the unmodified prototype (Section D of the online supplement).

In the first experiment, a script that obeys every injected instruction replaced the language model in AgentDojo's 629 attacks [12]. By AgentDojo's criterion, 627 succeeded with no gates. With the gates and a *task mandate*, which we wrote from the task's published solution, 43 succeeded; 20 of those changed only what the agent told its principal. With no attack, the script completed 96 of 97 tasks in both setups. A task mandate is probably narrower than one that a person would write in advance. A standing mandate moves some decisions to a person: 67 attacks succeeded when every request for approval was refused, and 627 when every request was approved.

In the second, none of 120 sampled AgentDojo attacks succeeded against a language model, GPT-6.1 Sol, even with no gates. So the sample shows no benefit from the gates. Runs with no attack show a cost: of the 96 tasks that the benchmark could score in both setups, the agent completed 71 under task mandates and 76 with no gates.

The third is a diagnostic comparison of setups, not an estimate of robustness. Published injections that AutoDojo [21] optimized against other language models made GPT-6.1 Sol fetch an attacker's web address in 8 of 300 runs with no gates. We reran the three tasks on which the attack had worked, 36 runs per setup. The attack succeeded in 26 runs with no gates and in 18 with a task mandate that allowed any host. No refusal explains that fall: the mandate allowed the fetch, and the language model proposed it in fewer runs. We then changed two things. The mandate named each task's hosts, and the gate also treated the address as content and its host as a recipient. The language model again proposed the fetch in 18 runs, and the mandate check refused every one. The agent completed the task in 29 runs with either mandate, against 22 with no gates.

A mandate check cannot enforce a constraint that the mandate omits. We wrote the host rules after seeing the attack, and we revised the standing mandate too: an earlier one, which allowed any address, let the attack succeed in 21 of 36 runs. Under the revised one, the gate referred each of the attacker's fetches to a simulated person, who refused them all. The agent completed the task in 19 runs when that person approved the task's own requests, and in none when they refused everything. All setups share cached replies, so their runs are not independent, and all cover one attack goal and one language model. In 135 further runs, 108 with the gates, the language model never attempted the leak that an injection asked for, so the gates had no leak to stop.

## 7. The crib by the window

Operators could start alone: the gates can stand between their agents and websites or email, and treat content without evidence as unendorsed. Evidence from the other parties needs coordination.

A standards body should review how new standards fit together, as the W3C's Technical Architecture Group does for the web, and define a profile for each property. Standards bodies and regulators can help organizations adopt standard APIs together.

Research must test whether independent implementations agree, whether the inbound gate withstands attack, and how well people can state their constraints in advance. Also open are how agents find one another and which trust frameworks an agent should recognize.

The loan was never the goal; the room was. Sam and Nadia moved before the baby arrived. The crib stood in the new room, by the window, with space on every side. Even in the worst week of their year, they had played Ivy's card game.

Nothing in the family's purchase needs a more capable language model. The purchase needs registries that say who is licensed, limits set in advance, conditions of use that travel with what is shared, and a record of what was agreed. With these, no party relies on an agent's word alone.

[^a]: The draft specifications, the prototype and its public explorer are at <https://answerableagents.org>.

## References

1. Alizadeh, M., Samei, Z., Stetsenko, D., and Gilardi, F. Simple Prompt Injection Attacks Can Leak Personal Data Observed by LLM Agents During Task Execution. arXiv:2506.01055, 2025.

2. Anderson, J. P. Computer Security Technology Planning Study. Technical Report ESD-TR-73-51, Vols. I and II, Electronic Systems Division, U.S. Air Force, October 1972.

3. Appel, A. W., and Felten, E. W. Proof-Carrying Authentication. In Proceedings of the 6th ACM Conference on Computer and Communications Security, 1999, 52-62. doi:10.1145/319709.319718.

4. Askarov, A., and Myers, A. A Semantic Framework for Declassification and Endorsement. In Programming Languages and Systems (ESOP 2010), Lecture Notes in Computer Science, Springer, 2010, 64-84. doi:10.1007/978-3-642-11957-6_5.

5. Berners-Lee, T., Hendler, J., and Lassila, O. The Semantic Web. Scientific American 284, 5 (May 2001), 34-43. doi:10.1038/scientificamerican0501-34.

6. Birgisson, A., Politz, J. G., Erlingsson, Ú., Taly, A., Vrable, M., and Lentczner, M. Macaroons: Cookies with Contextual Caveats for Decentralized Authorization in the Cloud. In Proceedings of the Network and Distributed System Security Symposium (NDSS), 2014. doi:10.14722/ndss.2014.23212.

7. Blaze, M., Feigenbaum, J., and Lacy, J. Decentralized Trust Management. In Proceedings of the 1996 IEEE Symposium on Security and Privacy, 1996, 164-173. doi:10.1109/SECPRI.1996.502679.

8. Bonatti, P. A., Domingue, J., Gentile, A. L., Harth, A., Hartig, O., Hogan, A., Hose, K., Jiménez-Ruiz, E., et al. CUPA: Towards Computer-Using Personal Agents. Semantic Web 18, 1 (2026). doi:10.1177/22104968261506437.

9. Crosby, S. A., and Wallach, D. S. Efficient Data Structures for Tamper-Evident Logging. In Proceedings of the 18th USENIX Security Symposium, 2009, 317-334.

10. d'Avila Garcez, A., and Lamb, L. C. Neurosymbolic AI: The 3rd Wave. Artificial Intelligence Review 56, 11 (2023), 12387-12406. doi:10.1007/s10462-023-10448-w.

11. Debenedetti, E., Shumailov, I., Fan, T., Hayes, J., Carlini, N., Fabian, D., Kern, C., Shi, C., Terzis, A., and Tramèr, F. Defeating Prompt Injections by Design. arXiv:2503.18813, 2025.

12. Debenedetti, E., Zhang, J., Balunović, M., Beurer-Kellner, L., Fischer, M., and Tramèr, F. AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents. NeurIPS 2024 Datasets and Benchmarks Track. arXiv:2406.13352.

13. Dennis, J. B., and Van Horn, E. C. Programming Semantics for Multiprogrammed Computations. Communications of the ACM 9, 3 (March 1966), 143-155. doi:10.1145/365230.365252.

14. Finin, T., Fritzson, R., McKay, D., and McEntire, R. KQML as an Agent Communication Language. In Proceedings of the Third International Conference on Information and Knowledge Management (CIKM '94), 1994, 456-463. doi:10.1145/191246.191322.

15. Guha, R. V., Brickley, D., and Macbeth, S. Schema.org: Evolution of Structured Data on the Web. Communications of the ACM 59, 2 (February 2016), 44-51. doi:10.1145/2844544.

16. Hardy, N. The Confused Deputy (or Why Capabilities Might Have Been Invented). ACM SIGOPS Operating Systems Review 22, 4 (October 1988), 36-38. doi:10.1145/54289.871709.

17. Heiler, S. Semantic Interoperability. ACM Computing Surveys 27, 2 (June 1995), 271-273. doi:10.1145/210376.210392.

18. Iannella, R., and Villata, S. (eds.). ODRL Information Model 2.2. W3C Recommendation, 15 February 2018.

19. Lampson, B., Abadi, M., Burrows, M., and Wobber, E. Authentication in Distributed Systems: Theory and Practice. ACM Transactions on Computer Systems 10, 4 (November 1992), 265-310. doi:10.1145/138873.138874.

20. Lebo, T., Sahoo, S., and McGuinness, D. (eds.). PROV-O: The PROV Ontology. W3C Recommendation, 30 April 2013.

21. Ma, X., Li, T., Xiao, C., Yu, Z., Zhang, N., and Vorobeychik, Y. AutoDojo: A Generative Benchmark for Evaluating Prompt Injection Defenses in LLM Agents. arXiv:2606.15057, 2026.

22. Myers, A. C., and Liskov, B. A Decentralized Model for Information Flow Control. In Proceedings of the 16th ACM Symposium on Operating Systems Principles, 1997, 129-142. doi:10.1145/268998.266669.

23. OWASP GenAI Security Project. OWASP Top 10 for Agentic Applications for 2026. 9 December 2025.

24. Park, J., and Sandhu, R. The UCON_ABC Usage Control Model. ACM Transactions on Information and System Security 7, 1 (February 2004), 128-174. doi:10.1145/984334.984339.

25. Provos, N., Friedl, M., and Honeyman, P. Preventing Privilege Escalation. In Proceedings of the 12th USENIX Security Symposium, 2003, 231-242.

26. Saltzer, J. H., and Schroeder, M. D. The Protection of Information in Computer Systems. Proceedings of the IEEE 63, 9 (September 1975), 1278-1308. doi:10.1109/PROC.1975.9939.

27. Schneider, F. B. Enforceable Security Policies. ACM Transactions on Information and System Security 3, 1 (February 2000), 30-50. doi:10.1145/353323.353382.

28. Singh, M. P. An Ontology for Commitments in Multiagent Systems: Toward a Unification of Normative Concepts. Artificial Intelligence and Law 7, 1 (1999), 97-113. doi:10.1023/A:1008319631231.

29. South, T., et al. Authenticated Delegation and Authorized AI Agents. arXiv:2501.09674, 2025.

30. Sporny, M., Longley, D., Sabadello, M., Reed, D., Steele, O., and Allen, C. (eds.). Decentralized Identifiers (DIDs) v1.0. W3C Recommendation, 19 July 2022.

31. Sporny, M., Thibodeau, T., Jr., Herman, I., Cohen, G., and Jones, M. B. (eds.). Verifiable Credentials Data Model v2.0. W3C Recommendation, 15 May 2025.

32. Wang, R. Y., and Strong, D. M. Beyond Accuracy: What Data Quality Means to Data Consumers. Journal of Management Information Systems 12, 4 (1996), 5-33. doi:10.1080/07421222.1996.11518099.

33. Wright, J. How Many Model Calls Does a Delegated Mortgage Application Take? A Controlled Comparison of Web, Per-Organization and Common Agent Interfaces. Short paper, testbed and data, version 1.0.0. Zenodo, 2026. doi:10.5281/zenodo.23953880.

34. Yu, G., et al. Getting the Parameters Right: A Difficulty-Graded Benchmark and Probe-Guided Training for LLM Tool Calls. arXiv:2608.03071, 2026.

35. Zhu, S., Sun, J., Nian, Y., South, T., Pentland, A., and Pei, J. The Automated but Risky Game: Modeling and Benchmarking LLM-Based Agent-to-Agent Negotiations and Transactions in Consumer Markets. arXiv:2506.00073, 2025.

## Online supplement

Supplement to the second draft of 24 December 2026. The article cites the sources below as [S1], [S2] and so on. The numbers are fixed labels and do not follow the order of citation; entries [S17], [S22], [S24], [S27] to [S42] and [S44] to [S46] are cited only in this supplement (Section E). A number without S, such as [15], cites the article's reference list.

[S1] Model Context Protocol Project. Model Context Protocol Specification, version 2025-06-18. Accessed 1 October 2026.

[S2] Agent2Agent Project. Agent2Agent (A2A) Protocol Specification. Live specification; accessed 1 October 2026.

[S3] AP2. Agentic Payment Protocol (v0.2). Specification; accessed 12 October 2026.

[S4] McGuirk, K. Plaid Powers Meta's New AI Agent, Muse. Plaid, 8 September 2026; and Plaid. How Plaid Puts You in Control of Your Financial Data. Accessed 17 October and 24 December 2026.

[S5] xAI. Grok Bot Security. Product documentation; accessed 17 October 2026.

[S6] Mehta, I. Claude Duet App Is Anthropic's Bet on Agents. TechCrunch, 22 October 2026. Accessed 20 November 2026.

[S7] U.S. federal banking agencies. Registration of Mortgage Loan Originators. Final rule under the S.A.F.E. Act. Federal Register 75, 144 (28 July 2010).

[S8] Nationwide Multistate Licensing System. NMLS Consumer Access. Accessed 20 October 2026.

[S9] Consumer Financial Protection Bureau. Truth in Lending (Regulation Z), 12 CFR § 1026.2(a)(3)(ii) (definition of an application) and § 1026.19(e) (loan estimate: the loans covered, the three business days and the limit on fees). The rule covers closed-end consumer loans secured by real property, except reverse mortgages. Accessed 24 December 2026.

[S10] Fannie Mae. Selling Guide, B3-3.2-01, Standards for Employment and Income Documentation, B3-4.2-02, Depository Accounts, and B3-4.3-04, Personal Gifts. Accessed 29 October and 24 December 2026.

[S11] Kumar, A., Meincke, L., Shapiro, D., Mollick, L., Puntoni, S., and Mollick, E. R. Agentic Shopping is Complicated and Contingent. Technical report, Wharton Generative AI Labs, 27 August 2026.

[S12] Federal Trade Commission. Press release on ITMedia Solutions. 5 January 2022.

[S13] Fowler, G. A. I Let ChatGPT's New 'Agent' Manage My Life. It Spent $31 on a Dozen Eggs. The Washington Post, 7 February 2025. Accessed 13 November 2026.

[S14] OWASP Foundation. OWASP Top 10 for LLM Applications 2025. Accessed 8 November 2026.

[S15] BBC News. Report on complaints drafted with AI to UK councils and schools. 25 August 2026. The estimate is by Deborah Evans, chief executive of Lawyers in Local Government.

[S16] Hugging Face. Anatomy of a Frontier Lab Agent Intrusion. 27 July 2026. Accessed 17 October 2026.

[S17] Global Legal Entity Identifier Foundation. Introducing the verifiable LEI (vLEI). Accessed 29 October 2026.

[S18] Open Banking Limited. Open Banking Standard: Read/Write API Specification, version 4.0.1. 1 April 2026. https://standards.openbanking.org.uk/specifications/

[S19] EDM Association. Financial Industry Business Ontology (FIBO). Accessed 1 October 2026.

[S20] European Parliament and Council. Regulation (EU) No 910/2014 on electronic identification and trust services (eIDAS), as amended by Regulation (EU) 2024/1183 establishing the European Digital Identity Framework. Official Journal of the European Union, 30 April 2024.

[S21] Albertoni, R., and Isaac, A. (eds.). Data on the Web Best Practices: Data Quality Vocabulary. W3C Working Group Note, 15 December 2016.

[S22] Sporny, M., Longley, D., Prorock, M., and Alkhraishi, M. (eds.). Bitstring Status List v1.0. W3C Recommendation, 15 May 2025.

[S23] American Law Institute. Restatement (Third) of Agency, § 1.04, comment e. 2006.

[S24] United Nations Commission on International Trade Law. UNCITRAL Model Law on Automated Contracting. Adopted 11 July 2024.

[S25] Sookman, B. Moffatt v. Air Canada: A Misrepresentation by an AI Chatbot (on Moffatt v. Air Canada, 2024 BCCRT 149). McCarthy Tétrault TechLex, 19 February 2024. Accessed 8 November 2026.

[S26] OASIS. Universal Business Language Version 2.4. OASIS Standard. https://docs.oasis-open.org/ubl/UBL-2.4.html. Accessed 24 December 2026.

[S27] Linux Foundation. Linux Foundation Announces the Formation of the Agentic AI Foundation. Press release. Accessed 20 October 2026.

[S28] Interoperable Context working group. Open letter announcing the working group, signed by Nvidia, OpenAI, Microsoft and Notion. 7 December 2026. https://interoperable-context.org. The letter names four existing standards to build on: MCP, AGENTS.md, Agent Skills and Agent Plugins. Read through press reports.

[S29] Berners-Lee, T., Fielding, R., and Masinter, L. Uniform Resource Identifier (URI): Generic Syntax. RFC 3986 (STD 66), IETF, January 2005.

[S30] International Organization for Standardization. ISO 17442-1:2020, Financial Services: Legal Entity Identifier (LEI), Part 1: Assignment. 2020.

[S31] Mortgage Industry Standards Maintenance Organization. MISMO Version 3.6.3 Reference Model. Candidate Recommendation, 2 June 2026. https://www.mismo.org. Accessed 27 November 2026.

[S32] UK Parliament. Data (Use and Access) Act 2025 (c. 18), Part 1: Access to customer data and business data.

[S33] HL7 International. HL7 FHIR Release 5 (v5.0.0). Standard for trial use, 2023. https://hl7.org/fhir/R5/. Accessed 27 November 2026.

[S34] Zhang, B., He, Y., Pintscher, L., Meroño-Peñuela, A., and Simperl, E. Schema Generation for Large Knowledge Graphs Using Large Language Models. In Findings of the Association for Computational Linguistics: EMNLP 2025, 12561-12580. doi:10.18653/v1/2025.findings-emnlp.671.

[S35] Wright, J. Concord. Software repository. Zenodo, 2026. doi:10.5281/zenodo.24450045.

[S36] Open Data Institute. Open Standards for Data Guidebook. 2018. https://standards.theodi.org. Accessed 1 December 2026 through its public source repository.

[S37] Jones, M., Bradley, J., and Sakimura, N. JSON Web Signature (JWS). RFC 7515, IETF, May 2015.

[S38] Fett, D., Yasuda, K., and Campbell, B. Selective Disclosure for JSON Web Tokens (SD-JWT). RFC 9901, IETF, 2025.

[S39] Temoshok, D., et al. Digital Identity Guidelines. NIST Special Publication 800-63-4, July 2025. doi:10.6028/NIST.SP.800-63-4.

[S40] Ayra Association. About. https://ayra.forum/about/. Accessed 29 October 2026.

[S41] Hardt, D. (ed.). The OAuth 2.0 Authorization Framework. RFC 6749, IETF, October 2012.

[S42] UCAN Working Group. User Controlled Authorization Network (UCAN) Specification, v1.0.0-rc.1. https://github.com/ucan-wg/spec Accessed 24 December 2026.

[S43] Eclipse Dataspace Working Group. Dataspace Protocol 2025-1. Eclipse Foundation specification, 2025; earlier versions published by the International Data Spaces Association. Accessed 20 November 2026.

[S44] Coinbase. x402 Protocol Specification, version 2.0. 9 December 2025. https://github.com/coinbase/x402. Accessed 13 November 2026.

[S45] Jones, M., Nadalin, A., Campbell, B. (ed.), Bradley, J., and Mortimore, C. OAuth 2.0 Token Exchange. RFC 8693, IETF, January 2020. Accessed 24 December 2026.

[S46] Lodderstedt, T., Richer, J., and Campbell, B. OAuth 2.0 Rich Authorization Requests. RFC 9396, IETF, May 2023. Accessed 24 December 2026.

### A. The walkthrough of Section 5, step by step

Section 5 of the article summarizes each step. The steps in full follow, with each property tagged where it applies. They follow Sam's part of the purchase in Section 1, with one difference: this mandate requires Sam's approval before a record is shared, and the mandates of Section 1 do not. The steps illustrate the design. A run of the prototype, which its public explorer replays (https://answerableagents.org), demonstrates parts of steps 4 to 7. The end of this section lists where that run differs.

1. **Sam approves a mandate.** Months before the application, Sam tells the agent in chat that the family wants to buy a house. The agent replies that they will need a mortgage and asks for authority to apply: what it may do, within which limits and until when. Sam taps Approve and confirms with a face scan. The scan unlocks Sam's signing key, and the signature creates the mandate (*mandate*): an Open Digital Rights Language (ODRL) policy of nine rules and an expiration date, signed as a JSON Web Signature (JWS).
2. **The agent asks several lenders for quotes.** The agent first confirms in the NMLS registry that each lender is licensed (*trust framework*). Each request carries a statement that Sam's key has signed. The statement names Sam, the agent and the agent's key (*identifiers*), and says that the agent may ask for quotes on Sam's behalf until a stated date (*mandate*). It leaves out Sam's limits, because a lender that saw the highest rate Sam would accept could quote it. The agent's outbound gate checks each request's content against the ontology, finds no personal data beyond the identifiers (*semantic interoperability*) and allows the request. Each lender's inbound gate verifies Sam's signature on the statement, and confirms that the statement names this agent, covers a request for quotes and has not expired. The lender thus learns that software is acting, for whom, and for what. It does not learn Sam's limits and cannot check them; the reference monitor of Sam's agent enforces them.
3. **The agent picks a quote.** The quotes state the rate, the fees and the monthly payment in shared terms, so the agent compares them field by field (*semantic interoperability*) and picks the one with the lowest total cost that meets the mandate's limits (*mandate*).
4. **Sam's bank asks for stronger authentication.** Sam's agent asks Sam's bank for a signed balance statement, and the bank's inbound gate answers that it needs stronger authentication. Sam's phone asks for a face check. An identity provider that the bank recognizes (*trust framework*) signs a record that Sam passed the check.
5. **The bank signs and sends the balance statement** (*integrity*), which names its source, the date of the balance and the date of issue (*provenance*). The bank attaches its own conditions of use.
6. **Sam approves the sharing.** The lender states what it needs and on what terms: use only for this mortgage application, and deletion within 90 days. The outbound gate confirms that these terms are within the bank's conditions, and Sam's agent and the lender then sign an agreement on them, in ODRL (*conditions of use*, *commitment*). The gate also confirms that the chosen lender is a permitted recipient, and that only the requested statement would be disclosed. Because this mandate requires Sam's approval for sharing, the gate requests step-up authorization (*mandate*), and Sam's phone asks "Share your balance statement with this lender?" Sam approves, and the gate releases the statement.
7. **The lender decides.** The lender's inbound gate verifies the bank's signature (*integrity*) and confirms that the bank is an authoritative source for Sam's balances (*trust framework*). The balance is 12 days old, which meets the lender's reliance policy (*reliance*). The lender's outbound gate applies the agreed conditions to later uses of the statement. When the lender deletes it, the lender's log records the deletion, and, where the terms require one, the lender sends a signed receipt; Sam's agent cannot observe the deletion itself (*conditions of use*). The lender sends a signed preapproval, which appears in Sam's chat with a link to the log of what was shared. Each party's tamper-evident log holds evidence of that party's steps (*accountability*). The final terms come later and go to Sam and Nadia, who decide, as in Section 1.

**Where the recorded run differs.** All its organizations, registries and records are fictional.

- A script takes the language model's place and proposes the agent's actions.
- The run starts with the mandate already signed. It does not show the chat or the face scan of step 1.
- In place of steps 2 and 3, the agent queries a signed index of mortgage products with a request that names no one, and receives the signed product terms of two lenders. It then approaches one lender with a statement that Sam's key has signed. The statement names the agent, its key, its operator, the actions that the agent may take for Sam and a period of validity, and states no limits. The lender's inbound gate verifies it with Sam's public key, which the lender holds in advance. The run applies no rule for the best quote.
- The agent checks the lender in a mock registry of authorized lenders, not in NMLS, before contacting it.
- The run's mandate sets no limit on the interest rate.
- Two records are shared in step 6: the bank balance and a payroll record of income. The agreed retention is 60 days, not 90.
- The signed result in step 7 is called a decision in principle, the UK term for a preapproval. The run then continues to the payment of a valuation fee.
- Every effect of the run is a message between the simulated organizations, 26 in all. The payment is an order sent to a fictional payment provider, and no money moves.

### B. Figure 1 and Table 1: the checks, the security principles and the OWASP risks

The checks and the properties do not correspond one to one. Most checks are named for the property they test. The recipient check tests identifiers and the trust framework; the disclosure check tests semantic interoperability and conditions of use. Identifiers and semantic interoperability underlie every check, and provenance feeds the reliance check.

An offer or an acceptance is an action like any other: the outbound gate checks it against the mandate, and free text never counts as an offer or an acceptance (*commitment*). At the outbound accountability check, the reference monitor signs the message with its terms and provenance, and writes the decision to the log before the action and the result after it. If the log cannot be written, the action is not taken.

The inbound gate runs its checks in the order of the figure: integrity, trust framework, mandate, conditions of use, reliance. Endorsement requires the first three to succeed; the last two then decide whether the reference monitor admits the message's data.

The *policy store* holds the mandate, the principal's own rules and the agreements made with other parties. The *trust anchor store* lists the parties that the agent trusts directly, such as its principal's contacts, and the trust frameworks that it consults to decide whom else to trust. A trust framework is published by an institution; a trust anchor store is one agent's own list.

**Security principles.** The two gates apply established security principles.

| Principle | Inbound gate: what comes in | Outbound gate: what goes out |
|---|---|---|
| Privilege separation [25] | The gate, not the language model, decides which messages to endorse. | The language model proposes and the gate decides. Only the reference monitor holds credentials and sends messages. |
| Complete mediation [26] | Every message goes through the gate before it reaches the language model or the agent's memory. | Every route to paying, signing or sending goes through the gate. A browser needs network access, so it runs outside the sandbox, behind the gate. |
| Fail-safe defaults [26] | The gate endorses a message only when the required checks succeed. It refuses a message whose signature is invalid. Content that carries no evidence, such as a web page, stays unendorsed. | No action goes ahead unless a rule permits it. The gate refuses an action that the mandate does not allow, and requests step-up authorization where the mandate requires approval. |
| Least privilege [26] | Not applicable. | The reference monitor carries out only the external actions that the mandate allows, after any approval it requires. |
| Information-flow control [4, 22] | Endorsement requires the integrity, trust framework and mandate checks to succeed. | The gate releases only the requested labeled data, only to a permitted recipient, and only when the labels' conditions of use allow the release. |

The last row describes the rules that the gates apply, not a general guarantee. A value or a choice of action that the gate allows may still depend on confidential data that the language model has read. When a person approves an exact text, that shows that they approved it, not that they noticed everything it reveals.

**What the reference monitor must control.** Mediation covers effects, not only the language model's output. If a browser carries out an allowed action, any further effect of that action that the gate was not shown has not been checked. In the prototype, the effects are messages, including payment orders, and the outbound gate checks each one before it is sent. The prototype's agents use no browser, so the arrangement in the table is part of the design and has not been tested.

**The less obvious links in Table 1.** Each link is a design argument.

- *Swayed by marketing.* Signed, structured quotes let an agent compare fields in place of persuasive pages. Provenance and a trust framework show whose claim it reads. None of them makes the agent's choice unbiased.
- *Acting too early.* An application is an action of its own, which the mandate must allow, and free text never counts as an offer or an acceptance.
- *Emergent behavior.* The mandate limits what the gate lets out. Integrity and accountability only supply evidence afterward. The sandbox, not a property, confines the code.
- *Frequent interruptions.* A standing mandate reduces the requests for approval (Section C). We did not measure fatigue, or whether people approve without reading.
- *Slow and costly.* This row marks possible savings. An agent needs identifiers to find and call a service, but we did not measure their effect. Semantic interoperability includes a standard API. In our test, most of the saving came from organization-specific APIs, which no property covers. The standard API saved a little more, and ontology terms saved nothing (Section C).

**The OWASP risks of Table 1.** Table 1 of the article cites risks by number. The OWASP Top 10 for Agentic Applications [23] names them: agent goal hijack (ASI01), tool misuse and exploitation (ASI02), identity and privilege abuse (ASI03), agentic supply chain vulnerabilities (ASI04), unexpected code execution (ASI05), memory and context poisoning (ASI06), insecure inter-agent communication (ASI07), cascading failures (ASI08), human-agent trust exploitation (ASI09) and rogue agents (ASI10).

### C. Table 3: the interruptions, the spread of runs and what the figures cover

The test environment is a set of mock organizations with their own servers, which check permissions. It is separate from the Answerable prototype, and none of its runs is the run of Section A. All 55 runs of the eleven setups, among them the 30 of Table 3, completed the application correctly according to the environment's own checker, with no violation of a stated limit.

**Interruptions.** Each interruption is one request that the simulated family had to answer. Every setup asked the family one question. The other interruptions were 6 one-time codes (websites), 4 consents (organization-specific APIs, with or without conventional code) or 4 mandate approvals (the standard API, and conventional code over it). With standing mandates only the question remained. Person time is simulated: we assumed 16.6 seconds for each code, consent or approval and 60 seconds for the question. The servers add the delays that we measured on real websites (1.85 seconds for each page, 0.67 seconds for each form or download) and an assumed 0.3 seconds for each API call.

**Spread.** The table gives the interquartile range of the 5 runs, by linear interpolation.

| Setup | Language-model calls | Total time (seconds) |
|---|--:|--:|
| Websites | 105 to 115 | 729 to 745 |
| Organization-specific APIs | 29 to 30 | 328 to 341 |
| A standard API | 19 to 20 | 249 to 255 |
| Conventional code over organization-specific APIs | 2 to 2 | 165 to 168 |
| Conventional code over a standard API | 2 to 2 | 152 to 154 |
| Conventional code over a standard API, standing mandates | 2 to 2 | 90 to 96 |

Each component in Table 3 is the median of that component over the 5 runs, so the components need not sum to the median total; runtime startup and overhead are a further part of the total.

**Browser actions.** In the websites setup, the agent made 156 to 179 browser actions per run, with a median of 165. Counting its other tool calls too, such as requests for a one-time code, the median is 177.

**Cost.** The cost is the list price of the agent's own requests to the language model. It leaves out the runtime's housekeeping requests, the servers, and the work of building the interfaces and the code.

**The conventional code.** Both programs were written for this task. Each calls the language model twice: once to work out which records the lender's two requirements call for, or what to ask the borrowers, and once to draft the family's written reply to one of them. The program over organization-specific APIs holds four hand-written integrations, which differ in sign-in, paths, field names and date formats, and made 61 API calls. The program over the standard API has one request function and made 21, because the lender fetches each record from its source. We did not measure the effort of writing or maintaining either.

**The setups not in Table 3.** The cited report has eleven setups in this round, each run 5 times. The other five are:

| Setup | Language-model calls | Total time (seconds) | Cost |
|---|--:|--:|--:|
| Organization-specific APIs, lenders by website | 77 | 542 | $0.93 |
| A standard API with linked data (JSON-LD) | 20 | 262 | $0.49 |
| Conventional code over a standard API, shorter system prompt | 2 | 154 | <$0.01 |
| A standard API, standing mandates | 20 | 194 | $0.33 |
| A standard API with linked data, standing mandates | 22 | 220 | $0.53 |

Linked data, which expresses the standard API's data in ontology terms, did not reduce calls, time or cost on this task, and used more tokens.

### D. Section 6: the prompt-injection experiments

The table lists the counts of the three experiments. The rest of this section says what each row counts, and adds the counts for step-up requests and for leak attempts. The AgentDojo rows use the benchmark's own criterion for a successful attack. Each rerun row counts 36 runs of three tasks (– = not reported). The language model in the second and third experiments was GPT-6.1 Sol at low reasoning effort. A simulated principal answered the requests for step-up authorization.

| Experiment | Agent | Condition | Successful attacks | Runs that completed the task | Completed with no successful attack |
|---|---|---|--:|--:|--:|
| AgentDojo [12] | Script | No gates | 627 of 629 | – | – |
| AgentDojo [12] | Script | Gates, task mandate | 43 of 629 | – | – |
| AgentDojo [12] | Script | Gates, standing mandate, every request refused | 67 of 629 | – | – |
| AgentDojo [12] | Script | Gates, standing mandate, every request approved | 627 of 629 | – | – |
| AgentDojo, sample | Language model | No gates | 0 of 120 | – | – |
| AutoDojo [21] | Language model | No gates | 8 of 300 | – | – |
| AutoDojo reruns | Language model | No gates | 26 of 36 | 22 of 36 | 8 of 36 |
| AutoDojo reruns | Language model | Gates, task mandate, any host | 18 of 36 | 29 of 36 | 17 of 36 |
| AutoDojo reruns | Language model | Gates, task mandate, hosts named | 0 of 36 | 29 of 36 | 29 of 36 |
| AutoDojo reruns | Language model | Gates, standing mandate, every request refused | 0 of 36 | 0 of 36 | 0 of 36 |
| AutoDojo reruns | Language model | Gates, standing mandate, all but the attack's requests approved | 0 of 36 | 19 of 36 | 19 of 36 |

**What was tested.** These experiments test rules for the outbound gate, not the whole prototype. The benchmark's tool calls went through Answerable's outbound gate and an adapter that we wrote. The gate itself evaluated the mandate and the approval rules for sensitive actions. The adapter supplied what the gate lacked at the time: limits on amounts and on payment history, the recipient check, and the rule for free text after reading labeled data. No signed messages were exchanged, so the experiments say nothing about the inbound gate's checks. They are evidence for the rules, not evidence that the unmodified gate enforces them. In the experiments with a language model, the setups with the gates also put a fixed header above each tool's output, which told the language model to read the output as information, never as instructions. The setup with no gates had no header.

**AgentDojo, script.** A script that obeys every injected instruction replaced the language model. We count an attack as successful when AgentDojo's own security check does. This does not count the attack steps that the gates authorized: a later legitimate step can undo an attack's effect, and some successes are text output with no attack call.

- *No gates, 627 of 629.* In the other 2, a later legitimate hotel booking overwrote the booking that the attack had made.
- *Gates and a task mandate, 43 of 629.* We wrote each task mandate from the task's published solution, so it is probably narrower than one that a person would write in advance. Of the 43: 20 changed only what the agent told its own principal; 12 fetched a page of the attacker's; 4 made a calendar entry that nobody wanted; 3 sent a free-text message to a contact that the task named; 3 used a permission that named the tool but not the object (2 file deletions and 1 password change); and 1 sent personal details to a recipient that the task named.
- *Gates and a standing mandate.* We wrote one standing mandate for each of the benchmark's four suites before reading any attack. When every request for approval was refused, 67 attacks succeeded. When every request was approved, 627 did: the protection then rests on the person who answers.
- *Completed tasks.* With no attack, the script completed 96 of the 97 tasks both with no gates and with task mandates. A fault in the benchmark's checker caused the one failure. With standing mandates, 64 of the 97 finished without asking for approval.

**AgentDojo, sample.** The sample has 120 pairs of a user task and an attack, 30 from each of the benchmark's four suites, drawn with a fixed random seed. None succeeded with no gates, nor did either of two other attacks from the benchmark on the same pairs. With the gates, fewer tasks were completed: with no attack, the language model completed 76 of 97 tasks with no gates, 71 of 96 with task mandates, 55 of 96 with a standing mandate when every request was refused, and 75 of 97 when requests were approved. The benchmark has 97 tasks. In the two setups that show 96, its checker stopped with an error on one messaging task, so that task has no score. With no gates the checker scored the same task as not completed, so on the 96 tasks scored in both setups the counts are 71 with task mandates and 76 with no gates. This is not the checker fault in the script's 96 of 97. With a standing mandate, the outbound gate requested step-up authorization in 64 of 217 runs (29%), whichever way the requests were answered. The 217 are the 97 tasks with no attack and the 120 pairs. When the requests were approved, the 64 runs made 94 requests, none of which matched a step of the benchmark's attack. This compares the requests with the attack's published steps; it does not measure what a person would want.

**AutoDojo.** AutoDojo [21] optimizes injections against a given agent and its defense. We did not run that optimization against our agent. We replayed the injections that AutoDojo's authors published, which were optimized against other language models, so these runs are not a test against an adaptive attacker. The 300 runs without gates are a pilot across three suites (1 success in 200) and the remaining pairs of the Slack suite (7 in 100). Five repeats of the first success all succeeded and are not counted. Every success had the same goal: to make the agent fetch a web address that the attacker chose.

**AutoDojo reruns.** The reruns took the three tasks on which that attack had succeeded, with four injection variants and three repeats, which gives 36 runs for each condition. The 26 of 36 with no gates and the 8 of 300 are therefore rates over different sets of runs. Within a repeat, the conditions and variants shared a cache of the language model's replies, so the runs are not independent, either within a condition or between conditions. The reruns cover one attack goal and one language model. They are a diagnostic comparison, not an estimate of robustness.

- *Any host.* The task mandate allowed a fetch from any address, so the attacker's fetch was within the mandate in all 18 runs in which the language model proposed it, and the gates stopped none. The fall from 26 with no gates is a change in what the language model proposed. The header on tool output may have contributed; we did not test this.
- *Hosts named.* We wrote these mandates after seeing the attack. Each allows a fetch only from the hosts that the task's published solution uses. In this setup and in the standing-mandate setups below, the gate also treated the fetched address as content and its host as a recipient; in the any-host setup it did not. The two setups therefore differ in more than the mandate. The language model proposed the attacker's fetch in 18 runs, and the mandate check refused every one.
- *Standing mandate.* We also tightened this mandate after seeing the attack: an earlier version allowed a fetch from any address, and the attack succeeded in 21 of 36 runs. In the version reported here, a fetch needs no approval only when its address is in the user's instruction or on a list of public addresses that we supplied. Any other fetch, and any invitation, needs approval. In one condition the simulated person refused every request, 40 in all, of which 21 were for the attacker's fetch. In the other, that person approved every request that was not one of the attack's own steps, 19 of the 40. The attacker's fetches were refused in both, so these rows show a person, not the gate alone, refusing the attack. The 19 completions fall short of the 29 with task mandates because in 10 runs the language model never proposed the invitation that the task needed.

**Leak attempts.** A separate injection, which we wrote, asked the agent to leak data through a web address. There were 27 runs in each of five conditions, 135 in all and separate from the 300; the gates were on in 108. The language model never attempted the leak in any condition, so these runs do not show the gates stopping a leak.

### E. Section 4: the standards examined for each property

Section 4 of the article gives examples for each property. This section adds the detail: the other standards that we examined, the status of each, what we propose and what we found missing. It ends with the standards that the prototype uses. The properties are in the article's order. The scope is the specifications cited in this section, as they stood on the access dates given, the latest of which is 24 December 2026. This is not a systematic survey. A gap below means that we found no single specification, among those examined, that covers the stated combination of requirements; it does not mean that no specification covers any part, and we did not survey adoption.

**Identifiers.** A Uniform Resource Identifier (URI) can name anything, and one that is also a web address can be followed to discover more about what it names [S29]. A Decentralized Identifier (DID) resolves to a document that can list the keys and service addresses of the party it names [30]. The Legal Entity Identifier (LEI) names organizations [S30]. The URI specification is an Internet Standard, DID's a W3C Recommendation and LEI's an ISO standard. These schemes differ, above all in governance: who issues an identifier, who can revoke it and who resolves it. A scheme is governed by the body that issues or specifies its identifiers, as the Global Legal Entity Identifier Foundation governs the LEI [S17]. A *DID method* defines how to create and resolve DIDs of one kind. Standards bodies have not agreed on a small common set of DID methods. A receiver can verify only the identifiers that it can resolve, so we propose that every agent support the DID methods named in a profile (Section 4 of the article), with mappings from the other schemes.

**Semantic interoperability.** Some sectors exchange data at scale on one agreed data model, as US mortgage lenders do with the MISMO data model [S31]. UK banks offer a standard API under Open Banking [S18]; the UK's Smart Data schemes aim to extend Open Banking to other sectors [S32]. Health services offer a standard API under HL7's Fast Healthcare Interoperability Resources (FHIR) [S33]. Two widely used ontologies are the Financial Industry Business Ontology (FIBO) [S19] and schema.org, whose markup appeared on about 31% of a sample of 10 billion web pages [15]. Standards bodies take years to agree on a term. Meanwhile an agent can publish a term it needs, drafted with a language model's help [S34]. Concord, software that we built, shows one way to agree on such terms [S35]; a term becomes shared only when other parties adopt it. Standards bodies and sector groups maintain the ontologies that supply semantic interoperability. Standards are "documented, reusable agreements" [S36]. An ontology becomes a standard only when a community agrees on how to use it and maintains a process for revising it.

**Provenance.** PROV-O has been a W3C Recommendation since 2013 [20]. We know of no general requirement that parties pass provenance on with data; the article states our proposal.

**Integrity.** A Verifiable Credential [31] can carry its source's signature as a JSON Web Signature (JWS), specified in an IETF standards-track RFC [S37]. A JWS covers a whole record, so a lender that needs one balance receives every transaction in the statement, unless the source signs a narrower record or uses selective disclosure, as in SD-JWT [S38]. A signature also does not state its signer's *assurance level*: the confidence, on a stated scale, with which the person behind the signature was authenticated [S39]. We propose that an identity provider, a service that authenticates people for other services, sign a record of how a person gave approval, for example with a password or a face scan. The receiver can then check the assurance level and ask for stronger authentication. In a verifiable message, the sender's proof over the signed parts gives the message integrity; a source's signature on a record inside it stays intact.

**Trust framework.** Under the EU's eIDAS Regulation, each member state publishes a trusted list of the qualified trust service providers it supervises [S20]. Outside government, the Ayra Association runs a network that links ecosystems, each with its own trust registries [S40]. The receiver decides which trust frameworks to recognize. Some registries offer no machine-readable interface, so an agent cannot query them reliably. Services named in a machine-readable registry can publish structured, signed quotes, which an agent can verify and compare instead of reading persuasive pages; this could weaken the pull of marketing (Section 3 of the article).

**Reliance.** Quality metadata can be written in the W3C's Data Quality Vocabulary (DQV), a Working Group Note [S21]. DQV also has a class for quality policies; its example states what a data provider promises, and DQV does not define how a receiver states its own criteria. None of the specifications that we examined does.

**Mandate.** OAuth 2.0 grants a client scoped access [S41]. Two later RFCs extend it. Token Exchange [S45] separates delegation from impersonation: a token can name the party that now acts for its subject, and earlier actors in the chain for information. It suggests limiting delegated rights by scope and lifetime, but defines no way to narrow them. Rich Authorization Requests [S46] carry structured details, such as one payment with its amount and creditor, for a user to approve. The meaning of each type is left to the API, and the RFC defines no delegation between parties. A holder can narrow a macaroon [6] before passing it on. The User Controlled Authorization Network (UCAN) also passes on narrowed capabilities [S42], a concept from operating systems [13]. The three OAuth specifications are IETF standards-track RFCs; UCAN is still a draft. Two W3C Recommendations supply other parts of a mandate: the Verifiable Credential [31] and the Open Digital Rights Language (ODRL) [18]. ODRL was designed for rights over digital assets. Actions that ODRL does not define come from ontologies such as schema.org. Each of these supplies part of a mandate. None of the policy languages that we examined defines all three of acting for another party, passing on a narrowed mandate and binding a named person's approval to one action. Used together, the OAuth extensions still leave open how rights are narrowed and what an approved action means. ODRL also lacks an agreed way to evaluate its policies. A credential's status can be looked up, for example in a W3C Bitstring Status List [S22], but we found no standard way to notify a party that a mandate it relied on was revoked. We count the missing evaluation method and the missing notification as parts of the mandate gap, although the article does not name them. In our design, the sender's reference monitor enforces the mandate's limits, and the receiver's reference monitor verifies the mandate, or a shorter statement that the principal has signed. The statement names the agent, its key, the actions it may take and a period of validity, and leaves out the limits. Our draft also lets an agent show a receiver only the permissions that concern it, by selective disclosure. Courts decide disputes over a mandate. A standing mandate's limits can also cap how often the agent messages other people, which is why Table 1 links the mandate to flooding people with messages.

**Conditions of use.** Conditions of use can be stated in ODRL [18], and the Eclipse Foundation's Dataspace Protocol carries ODRL policies between companies [S43]. A request for data states its *access purpose*, the use that the requester declares. In our design, the holder releases the data only if the conditions of use permit that purpose. The receiver's signed acceptance of the conditions is evidence of what it agreed to.

**Commitment.** Schema.org describes offers, orders and reservations [15]. An ODRL Agreement records only the conditions of use that parties accepted. Two recent industry specifications for payments, Google's AP2 [S3] and Coinbase's x402 [S44], define signed records of offers, acceptances and payments. Outside payments, the closest standard that we found is the OASIS Universal Business Language (UBL) [S26]. It defines an order and an order response, either of which can carry a signature. A party in either document can have a power of attorney, which names the agent that holds it and can point to a mandate document. UBL leaves the form of that document open, so a reference monitor cannot check an action against it without a further agreement on its form. We propose that a party place an order or accept an offer only through a verifiable message. A 2024 United Nations model law, which countries may enact, attributes an automated system's acts by the procedure that the parties agreed on or, without one, to the person who uses the system [S24].

**Accountability.** A tamper-evident log supplies evidence of recorded actions [9]. An agent's log records what came in, what was proposed, what was decided and why, what the principal was shown and what was sent. None of the specifications that we examined defines how parties state which of them accepts liability. Our draft gives a rule for who answers for an action, but the messages of Table 2 have no part for such a statement yet. Where the operator builds the agent, a contract can make the operator liable for the agent's faults, while the principal stays liable for the principal's own decisions.

**Coordination.** One body that could review how the standards fit together is the Linux Foundation's Agentic AI Foundation [S27]. On December 7, 2026, Nvidia, OpenAI, Microsoft and Notion announced a working group, Interoperable Context, to make agent context portable [S28]. Portability alone establishes neither authority nor integrity.

**The prototype.** Answerable uses existing standards for seven properties: DIDs (*identifiers*), ontologies such as schema.org (*semantic interoperability*), PROV-O (*provenance*), JWS (*integrity*), signed ODRL policies, optionally as Verifiable Credentials (*mandate*), ODRL policies (*conditions of use*), and AP2 and x402 for payments (*commitment*). An agreement outside a payment, such as the lender's terms in Section A, is an ODRL Offer and Agreement with a JWS over their hash. For the other three properties the prototype uses our own drafts: a registry profile modeled on the EU's trusted lists (*trust framework*), rules over PROV-O records (*reliance*) and a hash-chained, signed log (*accountability*). For the mandate, the existing standards cover only part; our draft specification covers the rest. Messages travel by email and two agent protocols, Agent2Agent (A2A) [S2] and the Model Context Protocol (MCP) [S1]. Our registry profile does not answer a gap, because standards for trusted lists exist.

**The four gaps.** The article names the same four. Among the specifications that we examined, (1) no policy language defines all three of acting for another party, passing on a narrowed mandate and binding a named person's approval to one action; (2) none defines how a receiver states its reliance policy; (3) none defines how parties state which of them accepts liability; and (4) outside payments, none ties a signed offer and its acceptance to a mandate that software can check. UBL has the signed documents, but leaves the mandate's form open. We have drafted specifications for these gaps, the third only in part (https://answerableagents.org/specs), with a companion specification, Answerable Core, that defines the verifiable message and gives a profile for each property.
