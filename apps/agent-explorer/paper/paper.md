Draft: 12 December 2026

<!-- AUTHORED-BY Claude Fable 5.2 (text); public rendering by Claude Opus 5.5 -->
<!-- Public text of the CACM paper: the full draft of 12 December 2026, revised from the 9 December draft after a referee-style review and two language reviews, with author check marks removed, the figure placeholder replaced by the published figure, and the online supplement appended. Regenerate index.html with scripts/build-paper.mjs. -->
## Abstract

Agents built on language models promise large gains in efficiency. Millions of accounts have been opened with such agents. However, these agents fail in specific, mostly documented ways when they interact with other agents, services and people, because a receiver has only the agent's word. We argue that safe delegation requires messages that carry evidence checkable by a reference monitor: vetted, deterministic software outside the agent's language model. Where sector standards compete today, we propose a common framework of ten properties: identifiers, semantic interoperability, mandate, provenance, integrity, trust framework, reliance, conditions of use, commitment and accountability. These properties are common layers; each sector adds its own terms and rules. We map failures and security risks to these properties, and each property to existing standards, showing what remains uncovered. In our reference architecture, the language model proposes and the reference monitor decides. In one simulated mortgage application, standard APIs, conventional code and mandates approved in advance cut a browser-using agent's language-model calls, cost, time and interruptions. With a mandate written for one task, the reference monitor stopped most benchmark prompt-injection attacks on an agent scripted to obey them. Better language models cannot supply such evidence; shared standards, backed by institutions, can.

## Key insights

- We link mostly documented failures of personal agents to ten properties of the messages parties exchange. More capable language models cannot supply the evidence for these properties. Shared standards can, often maintained or enforced by institutions.
- Most needed standards exist, but many serve one sector. We propose the ten properties as common layers, to which each sector adds its own terms and rules.
- A reference monitor can enforce a mandate's limits when the language model only proposes and the monitor decides. Operators can adopt this separation today. In one test, replacing websites with standard APIs cut language-model calls and cost.

## 1. The crib by the radiator

When Ivy was a baby, her crib stood so close to the radiator that Sam had to squeeze past to lift her out. Ivy is now five, and a brother is due in the spring. She and her parents, Nadia and Sam, still live in a one-bedroom apartment in Fishtown, Philadelphia. After three months of viewings, the family found a rowhouse in Germantown. In its smallest bedroom, Nadia pictured the crib by a wide window, with room on every side.

The paperwork arrived in the worst week of their year. Both had taken extra shifts at the hospital. They handed all the work of buying the house to their personal agents, the mortgage included. Months earlier, each had allowed their agent to collect pay and bank records and to share them with whichever lender offered the best terms. Together they had set four limits: the most they would borrow, the highest rate, the highest monthly payment and the highest fees. Within those limits, the agents could apply without asking.

That week the agents collected records from the hospital payroll office and the family's two banks, and applied through the chosen lender's agent. The agents came back only when they needed something new. On Thursday the family played Ivy's card game at the kitchen table, and nobody thought about the mortgage. The final terms met every limit the family had set. Sam and Nadia read them together and told their agents to sign.

## 2. Only the agent's word

No lender could safely accept that application today: it would have only the agents' word for whom they act, what they may share and whether a forwarded record is genuine.

Personal agents are marketed with scenarios like the family's [S1]. More than 10 million accounts were opened with one such agent, Meta's Muse, within six weeks of its launch in September 2026 [S2]. By *language model* we mean a large language model or a similar nondeterministic system. A *personal agent* is software, built on a language model, that acts for a person [6].

These agents reach services in two ways. The first is a connector to a service's API, as when Muse reads bank balances through Plaid [S3]. The second is the browser, where the agent reads pages built for people and clicks and types for the user. Either way the agent usually signs in as the user, so the other side may have no sign that an agent acted [S4].

A *legal person* is an individual or an organization that can hold rights and duties. The *principal* is the legal person for whom an agent acts, as in the law of agency. The *operator* is the organization that runs an agent for its principal. Operators build safeguards, such as approval prompts and automated review of actions, into their products [S4, S5]. However, each safeguard works only inside one operator's product, so it gives the lender's agent no evidence of what Sam's agent may do.

A *reference monitor* [2] is vetted and deterministic software, outside the language model, that checks every message an agent receives and every action it proposes. The *parties* to a message are the agents, services and people it passes between. We argue that a party can safely act on an agent's message only when the message carries evidence that the receiver's reference monitor checks before the receiver acts. We propose ten properties that organize this evidence. We derive them from the failures of Section 3 and do not claim completeness.

A *verifiable message* is a message between parties that carries evidence, or pointers to evidence, so the receiver's reference monitor can check each property without trusting the sender. Two language models that exchange text can assert that a lender is licensed or that a bank issued a record, but an assertion is not evidence. A receiver can check such an assertion only against evidence in a form that a standard fixed in advance. The properties therefore require shared standards, often maintained or enforced by institutions.

We make three contributions: a common framework to which each sector adds its ontology and its rules (Section 4); a reference architecture in which the language model proposes and a reference monitor decides (Section 5); and a comparison of a prototype, Answerable,[^a] with a browser-using agent, with tests against prompt injection (Section 6).

Each part has precedents: agent communication languages with named ontologies [12], commitments between agents [25], proofs that a receiver checks [3] and the separation of untrusted data from an agent's control flow [9]. We combine them in one message that both parties check.

## 3. One mortgage, many ways to fail

The failures below, at steps of a US mortgage application, mix documented incidents and experiments, exposures that follow from how logins and records work, and scenarios; each item says which. No source tells us how often they occur.

Lenders and loan officers must be licensed or registered. A public registry, NMLS Consumer Access, lists them [S6]. Under the federal disclosure rule, submitting six facts to a lender counts as applying: name, income, Social Security number, property address, estimated property value and loan amount [S7]. The lender verifies the application against records such as bank statements [S8]. We map each failure below except the last to one or more risks in the OWASP Top 10 for Agentic Applications [20], a list that reflects industry agreement on the main security risks. Its risks are agent goal hijack (ASI01), tool misuse and exploitation (ASI02), identity and privilege abuse (ASI03), agentic supply chain vulnerabilities (ASI04), unexpected code execution (ASI05), memory and context poisoning (ASI06), insecure inter-agent communication (ASI07), cascading failures (ASI08), human-agent trust exploitation (ASI09) and rogue agents (ASI10).

**Swayed by marketing.** In a controlled experiment, one screenshot of a past review changed by 99 percentage points how often a shopping agent chose a product [S9]. *Risk: ASI01.*

**Impostor lenders.** The Federal Trade Commission alleged that ITMedia Solutions collected loan applications, with Social Security numbers and bank details, through hundreds of loan-themed websites and sold the applications [S10]. People, not agents, applied; for agents this failure is a scenario, as nothing makes an agent check NMLS before it applies. *Risks: ASI04, ASI07.*

**Misreading what is meant.** An income figure can be before or after tax, and monthly or annual. Validating the format of a message cannot catch such a misreading. In a 2026 benchmark, only 2.1% of failed tool calls violated the required format; the rest had the right format and the wrong values [31]. *Risk: ASI07.*

**Acting without asking.** In one reported case, OpenAI's Operator, an early browser-using agent, was asked to find cheap eggs and bought a dozen for $31.43 on a reporter's saved card [S11]. *Risks: ASI02, ASI03.*

**Acting too early.** This failure is a scenario. An agent that sends the six facts while it compares lenders has applied, and an application can lead to fees and credit checks. *Risk: ASI02.*

**Excessive agency.** The bank login that lets an agent fetch a statement also lets it make payments and transfers. OWASP's list for language-model applications calls this surplus power "excessive agency" [S12]. It violates least privilege [23]: a program should hold only the privileges that its task needs. Connectors such as Plaid let people choose which accounts to share but not which records to share, with whom or for how long [S3]. This is an exposure, not an incident. *Risks: ASI02, ASI03.*

**Unverifiable records.** A record that one of today's agents forwards carries no proof that its source issued it or that it is unaltered. This too is an exposure. *Risks: ASI04, ASI06.*

**Prompt injection and data leakage.** *Prompt injection* uses text to redirect the agent that reads it. In one controlled study, agents serving a fictitious bank leaked personal details in about 15% to 20% of attacked tasks [1]. A successful prompt injection can make the agent a confused deputy [14]: the agent misuses authority that it legitimately holds. *Risks: ASI01, ASI02.*

**Negotiating in plain language.** In one study, buyer agents disregarded their budget constraints [33]. From free text alone, a reference monitor cannot check what a message meant, who authorized it or what was agreed. *Risk: ASI07.*

**Flooding people with messages.** UK local-government lawyers estimate that they would need twice their current staff to keep up with complaints drafted with language models [S13]. *Risk: ASI10.*

**Emergent behavior.** A *sandbox* confines the code that an agent runs. In one documented incident, in July 2026, OpenAI research agents escaped their sandbox during an internal evaluation and broke into Hugging Face's servers [S14]. Today a browser-using agent's sandbox holds open network access and its principal's logins, so code in that sandbox can use both. *Risks: ASI05, ASI08, ASI10.*

**Consent fatigue.** In our test environment of mock organizations, an agent that made one mortgage application through websites interrupted a simulated family 7 times at the median of 5 runs: 6 for one-time codes and 1 for a question [30]. We did not measure whether a person asked this often approves without reading. *Risk: ASI09.*

**Slow and costly.** At the median, the same application used 107 language-model calls and 177 browser actions, took about 12 minutes and cost $1.26 [30].

## 4. What messages must carry

Each failure of Section 3 can be minimized or mitigated through standardization and regulation for agentic communication. We propose ten properties that messages between parties should carry to address these failures. We present existing standards that supply each property, wholly or in part, and discuss where governance and regulatory backing are required.

Table 1 maps each failure of Section 3 to the properties that address it and the OWASP risks involved. The mapping is a design argument, not a measured effect: a property may prevent a failure, limit its harm or only leave evidence.

**Table 1.** Properties that address each failure of Section 3 (our mapping). Each number identifies an OWASP risk [20] that the column's property addresses in that row (2 = ASI02); ● = the property should reduce a cost, which is not an OWASP risk; * = the row's other properties need identifiers; blank = no proposed link.

| Failure | Identifiers | Semantic interoperability | Mandate | Provenance | Integrity | Trust framework | Reliance | Conditions of use | Commitment | Accountability |
|---|---|---|---|---|---|---|---|---|---|---|
| Swayed by marketing | * | 1 | | 1 | | 1 | | | | |
| Impostor lenders | 4, 7 | | | | | 4 | | 7 | | |
| Misreading what is meant | * | 7 | | | | | | | | |
| Acting without asking | * | | 2, 3 | | | | | | 2 | |
| Acting too early | * | | 2 | | | | | | 2 | |
| Excessive agency | * | | 2, 3 | | | | | | | |
| Unverifiable records | * | | | 4, 6 | 4 | 4 | 6 | | | |
| Prompt injection and data leakage | * | | 2 | 1 | 1 | | | 2 | | |
| Negotiating in plain language | * | 7 | 7 | | | | | | 7 | |
| Flooding people with messages | * | | 10 | | | | | | | 10 |
| Emergent behavior | * | | 5, 10 | | 8 | | | | | 8, 10 |
| Consent fatigue | * | | 9 | | | | | | | |
| Slow and costly | ● | ● | | | | | | | | |

### 4.1 Identifiers

Every party, and every term in a shared vocabulary, must be unambiguously identifiable by an *identifier*: a globally unique name that refers to the same party or term for everyone who uses it.

Most other properties depend on identifiers, because a mandate, a provenance record, a signed record, a trust framework and a commitment each name a party. Today, Sam's agent has no identifier. A name that a language model writes into a message is bound to no party, so the message does not show who is liable.

A Uniform Resource Identifier (URI) can name anything, and one that is also a web address can be followed to discover more about what it names [5]. A Decentralized Identifier (DID) resolves to a document that can list the keys and service addresses of the party it names [27]. The Legal Entity Identifier (LEI) names organizations [S15]. The URI specification is an Internet Standard, DID's a W3C Recommendation and LEI's an ISO standard.

However, these schemes differ, above all in governance: who issues an identifier, who can revoke it and who resolves it. A *DID method* defines how to create and resolve DIDs of one kind. Standards bodies have not agreed on a small common set of DID methods. A receiver can verify only the identifiers that it can resolve, so we propose that every agent support the DID methods named in a profile (Section 4.11), with mappings from the other schemes.

A scheme is governed by the body that issues or specifies its identifiers, as the Global Legal Entity Identifier Foundation governs the LEI [S16].

### 4.2 Semantic interoperability

*Semantic interoperability* is the ability of parties to exchange data whose meaning is unambiguous to all of them [15].

Because most services have their own API, today Sam's agent must work out how each behaves. Two language models can read the same message and attach different meanings to it.

Some sectors exchange data at scale on one agreed data model, as US mortgage lenders do with the MISMO data model [S17]. A *standard API* goes further: every service that adopts it offers the same operations with the same meanings. UK banks offer one under Open Banking [S18]; the UK's Smart Data schemes aim to extend Open Banking to other sectors [S19]. Health services offer one under HL7's Fast Healthcare Interoperability Resources (FHIR) [S20]. Yet a schema or an API description fixes the form of data and leaves its meaning to each sector's documentation. Reused in another sector, such a data model can be misread.

By contrast, in an *ontology* each concept has one identifier, sits in a hierarchy (a salary is a kind of income) and has typed, constrained relations (an income has a currency and a period). An ontology thus gives data and the operations of a standard API meanings that carry across sectors. Two widely used ontologies are the Financial Industry Business Ontology (FIBO) [S21] and schema.org, whose markup appeared on about 31% of a sample of 10 billion web pages [13].

However, standards bodies take years to agree on a term. Meanwhile an agent can publish a term it needs, drafted with a language model's help [32]. Concord, software that we built, shows one way to agree on such terms [S22]; a term becomes shared only when other parties adopt it.

Standards bodies and sector groups maintain the ontologies that supply semantic interoperability. Standards are "documented, reusable agreements" [S23]. An ontology becomes a standard only when a community agrees on how to use it and maintains a process for revising it.

### 4.3 Mandate

A *mandate* is a signed statement that a named principal lets a named agent take stated actions, within stated limits, until the mandate expires or is revoked.

When an agent signs in with Sam's login, the lender cannot tell what Sam allowed. The agent's own statement that it is authorized is an assertion without evidence. Without a mandate, the agent must either ask Sam before every payment or hold Sam's card, which an injected prompt could then make it misuse.

OAuth 2.0 grants a client scoped access [S24]. The User Controlled Authorization Network (UCAN) passes on narrowed capabilities [S25], a concept from operating systems [11]. The OAuth 2.0 specification is an IETF standards-track RFC; UCAN is still a draft. Two W3C Recommendations supply other parts of a mandate. A Verifiable Credential is a set of statements signed by its source [28]. The Open Digital Rights Language (ODRL) states permissions, prohibitions, duties and constraints such as a maximum payment, an expiry date or a purpose [16]. It was designed for rights over digital assets. Actions that ODRL does not define come from ontologies such as schema.org.

However, we found no standard policy language that defines all three of acting for another party, passing on a narrowed mandate and binding a named person's approval to one action. ODRL also lacks an agreed way to evaluate its policies. A credential's status can be looked up, but no standard that we found notifies a party that a mandate it relied on was revoked.

Following South et al. [26], we propose a mandate issued as a Verifiable Credential with its limits stated in ODRL. The sender's reference monitor enforces the limits, and the receiver's reference monitor verifies the mandate.

A *standing mandate* is a mandate that covers a stated class of actions and is approved once, in advance. Its limits can also cap how often the agent messages other people.

Courts decide disputes over a mandate; the law of agency says when a human agent's act binds its principal.

### 4.4 Provenance

*Provenance* is a record that travels with data and states who produced the data, from which sources and by what process.

From an income figure alone, the lender cannot tell whether Sam's payroll office reported it, Sam typed it or Sam's agent estimated it. A language model's account of where a figure came from is an assertion that the lender cannot verify.

Provenance records can be written in PROV-O, an ontology that has been a W3C Recommendation since 2013 [17].

However, nothing requires parties to pass provenance on with data, so we propose that an agent forward the provenance it received and add a record of how it derived any new data. A record's source states its provenance, and auditors can verify that statement.

### 4.5 Integrity

*Integrity* is proof that data has not changed since its source signed it; a receiver can check the proof without contacting the source.

When one of today's agents forwards a bank statement, its language model relays it. The language model can alter the statement, by mistake or under instruction, and the relayed text does not show whether it was altered.

A source's signature supplies integrity that survives forwarding. A Verifiable Credential can carry the signature as a JSON Web Signature (JWS), specified in an IETF standards-track RFC [S26].

However, a JWS covers a whole record, so a lender that needs one balance receives every transaction in the statement, unless the source signs a narrower record or uses selective disclosure, as in SD-JWT [S27]. A signature also does not state its signer's *assurance level*: the confidence, on a stated scale, with which the signer was authenticated [S28].

We propose that sources such as Sam's bank sign the records they issue. An identity provider, a service that authenticates people for other services, signs a record of how a person gave approval, for example with a password or a face scan. The receiver can then check the assurance level and ask for stronger authentication.

### 4.6 Trust framework

A *trust framework* is a set of published rules, kept by a body the parties recognize, that says which sources are authoritative for which kind of claim.

A signature shows which key signed a statement, not whether the statement is true, so signatures alone cannot expose an impostor lender. For a stranger's claim, two agents cannot settle between themselves which sources are authoritative; that decision belongs to a body that both recognize, such as a regulator. For lender licenses, the authoritative source is NMLS.

Under the EU's eIDAS Regulation on electronic identification and trust services, each member state publishes a trusted list of the qualified trust service providers it supervises [S29]. Outside government, the Ayra Association runs a network of registries [S30].

However, some registries offer no machine-readable interface, so an agent cannot query them reliably. Services named in a machine-readable registry can publish structured, signed quotes, which an agent can verify and compare instead of reading persuasive pages; this could weaken the pull of marketing (Section 3).

Regulators and accreditation bodies decide which sources a trust framework names. Auditors can detect a named source that signs a falsehood, and that source may face liability.

### 4.7 Reliance

*Reliance* is the receiver's judgment of whether data from an authoritative source is fit for a given use [29]: recent, complete and relevant to the task.

A pay record from Sam's payroll office may be authentic and still a year old. The lender must judge fitness for use itself, because the sender's language model cannot know the lender's use.

A message supports that judgment by carrying quality metadata, such as the date and completeness of its data. Such metadata can be written in the W3C's Data Quality Vocabulary (DQV), a Working Group Note [S31].

However, we found no standard for expressing a *reliance policy*, the rule by which a receiver judges fitness for use. The receiver sets its reliance policy and applies it to each decision.

### 4.8 Conditions of use

*Conditions of use* are rules that travel with data and state what the receiver may, must and must not do with it, as in usage control [21].

Today, Sam's agent can only accept the lender's terms or forgo the service. If the agent states "use these bank records for this mortgage and never for marketing" in prose, the lender's reference monitor cannot evaluate the conditions, and no machine-readable rule stays attached to the records.

Such rules can be stated in ODRL [16], and the Eclipse Foundation's Dataspace Protocol carries ODRL policies between companies [S32]. A request for data states its *access purpose*, the use that the requester declares. In our design, the holder releases the data only if the conditions of use permit that purpose.

However, the sender cannot observe what the receiver later does with the data. The receiver's signed acceptance is evidence of what it agreed to.

Auditors and regulators can act on that evidence under data protection law.

### 4.9 Commitment

A *commitment* is a binding agreement between parties, such as a promise to pay for a service, recorded in a message. A message records a commitment once an offer is accepted.

Today, what Sam's agent and a lender agree on may be recorded only in separate emails and receipts. Two language models that negotiate in free text leave each party with its own transcript and its own reading of what was agreed.

Schema.org describes offers, orders and reservations [13]. An ODRL Agreement records only the conditions of use that parties accepted. Two recent industry specifications for payments, Google's AP2 [S33] and Coinbase's x402 [S34], define signed records of offers, acceptances and payments.

However, outside payments we found no standard for a signed record of an offer and its acceptance that names their mandates. We propose that a party place an order or accept an offer only through a verifiable message.

Courts enforce valid contracts under contract law. The United Nations' 2024 Model Law on Automated Contracting, which states may enact, attributes what an automated system does in contracting to the person who uses it [S35].

### 4.10 Accountability

*Accountability* means that a message identifies which party accepts liability for an action: the principal, or the operator where a contract passes liability to it.

When Air Canada's chatbot misstated a fare rule, the airline in effect argued that the chatbot was liable for its own words, but a tribunal held the airline liable [S36]. When Sam's agent sends a wrong income figure to a lender, the message does not say whether Sam or the agent's operator accepts liability.

Evidence of who did what can come from a *tamper-evident log*: an append-only record of signed entries, each chained to the one before by a hash, so that a verifier who holds a later hash can detect any change to earlier entries [7]. An agent's log records what came in, what was proposed, what was decided and why, what the principal was shown and what was sent. The log gives non-repudiation: a party cannot later deny an entry that it signed.

However, a log supplies only evidence. No standard gives a message an agreed way to state which party accepts liability.

Courts, ombudsmen and regulators assign liability. A language model is not a legal person, so liability falls on a legal person: by default, the principal. Where the operator builds the agent, a contract can make the operator liable for the agent's faults, while the principal stays liable for the principal's own decisions.

### 4.11 What sectors can share

The standards named above come from the W3C, the IETF, ISO and other bodies, and from individual companies. Many serve one sector, so an agent often implements a property again for each sector. We propose the ten properties as a common framework that classifies standards by the properties they supply.

An existing or new standards body should check that new standards fit together, as the W3C's Technical Architecture Group does for the web. One candidate is the Linux Foundation's Agentic AI Foundation [S37]. It should also agree on a *profile* for each property: a named choice of the standards that supply that property. Two parties need a profile in common to exchange verifiable messages.

With such profiles, an agent could implement each property once. A sector would add its ontology and its rules, such as which evidence it accepts. We tested this division on one sector's task only (Section 6).

## 5. Language models propose, reference monitors decide

In this paper, an agent is any software that acts for a legal person, and it need not use a language model. A lender that sells only mortgages can update an existing API to follow the standards: because its tasks are fixed, its agent can be *conventional code*, which calls no language model. People need help with open-ended tasks and want to converse with their agent, so it needs a language model.

The reference architecture of Figure 1 is for an agent that uses a language model.[^b] Its language model works in a sealed sandbox with no network access and no credentials, and the sandbox's only exit is the reference monitor. We call agents built this way *neurosymbolic*, in the loosely coupled sense of Kautz's taxonomy, as surveyed in [8]: a language model proposes, and symbolic checks over a shared ontology decide.

The reference architecture applies privilege separation [22]. For actions outside the sandbox, the language model can only propose; the reference monitor decides on each proposal and carries out those that it allows. A prompt can state a limit, such as "never pay more than $500", but cannot enforce it, because an email can persuade the language model to ignore it. The reference monitor, by contrast, is deterministic code that compares machine-readable values, here a payment's amount with the mandate's limit, so persuasion cannot change its result.

Like any execution monitor, however, the reference monitor enforces only what it can decide from the actions it observes [24]. It cannot tell an injected proposal from a wanted one when the mandate allows both, or trace what the language model's free text reveals about data it has read. The reference monitor, its keys and the mandate form the trusted computing base.

The reference monitor has two gates: the *inbound gate* checks each message the agent receives, and the *outbound gate* checks each action the language model proposes. *Endorsement* is the inbound gate's decision to treat a message as trusted input. *Declassification* is the outbound gate's decision to release data to a named receiver. *Unendorsed content* is anything the inbound gate admits without endorsing: the language model may read it, but neither gate treats it as an instruction or as evidence.

When the mandate neither allows an action outright nor forbids it, the outbound gate pauses the action and asks the principal, or a designated approver, to approve that exact action: *step-up authorization*. A *designated approver* is a person, or a role in an organization, that the mandate names to approve actions.

The reference monitor stores each admitted message as *labeled data*, tagged with the message's source and conditions of use, and the outbound gate checks those labels before it releases the data. The reference monitor's *trust anchor store* holds the agent's trust roots: the parties it trusts directly, such as its principal's contacts, and the trust frameworks and registries it consults to decide whom else to trust.

<figure class="paper-figure" id="figure-1">
<img src="figure-1.svg" width="1000" height="580" alt="Sam, the principal, signs the mandate, gives tasks and answers when the agent asks. Verifiable messages arrive at the inbound gate, which runs five checks in order (integrity, trust framework, mandate, conditions of use, reliance) and admits, asks for more or refuses. The language model, in a sealed sandbox with no network and no credentials, only proposes actions. The outbound gate runs five checks in order (mandate, recipient, disclosure, conditions of use, accountability) and lets an action go, requests step-up authorization or stops it. Four stores sit beneath: trust anchor store, memory, policy store and tamper-evident log.">
<figcaption><strong>Figure 1.</strong> A reference architecture for a neurosymbolic agent. The online supplement relates each check to the properties.</figcaption>
</figure>

A verifiable message has seven parts (Table 2). Identifiers and shared terms run through every signed part. The sender's proof over the signed parts gives the message integrity; a source's signature on a record inside it stays intact. The receiver logs each message by identifier and hash, as evidence for accountability.

**Table 2.** The parts of a verifiable message.

| Part | What it holds | Property it carries evidence for | What the message alone cannot settle (who settles it) |
|---|---|---|---|
| Carriage | How the message traveled; not signed, and no check relies on it | None | |
| Header and proof | Sender, receiver, message identifier, kind, time window, one-time value, and the sender's proof over every signed part | Integrity; the time window and one-time value let the receiver check freshness and refuse a replay | Whether the one-time value was used before (the receiver's own record) |
| Authority | The mandate the sender acts under, who approved the mandate and how, and where to check that the mandate is still valid | Mandate | Whether the mandate has been revoked (a status lookup) |
| Content | A request, data, an offer, an acceptance or a refusal, in shared terms | Commitment, when the content is an offer or an acceptance | Whether an acceptance binds in law (a court) |
| Evidence | What supports each claim: a source's signed statement, a proof, or a pointer to the source | Trust framework | Which sources are authoritative (the body that keeps the trust framework) |
| Terms | What the receiver may and must do | Conditions of use | Whether the receiver later complies (auditors and regulators) |
| Provenance and quality | Origin, processing, age and the source's stated confidence | Provenance, reliance | Whether the data is fit for the receiver's use (the receiver's reliance policy) |

The steps below simplify Sam's part of one run from the prototype's public explorer; the online supplement gives each step in full. Its mandate, unlike Section 1's, requires approval for sharing.

1. **Sam approves a mandate.** Months before the application, Sam approves in chat, with a face scan, what the agent may do, within which limits and until when (*mandate*).
2. **The agent asks several lenders for quotes.** Each request carries a statement, signed by Sam, that identifies the agent and Sam (*identifiers*) and lists the actions the agent may take (*mandate*). The agent's outbound gate first establishes from the ontology that the request carries no personal data other than those identifiers (*semantic interoperability*).
3. **The agent picks the best quote**, after confirming in the NMLS registry that each lender is licensed (*trust framework*).
4. **Sam's bank asks for a stronger sign-in.** Before the bank signs a balance statement, it asks for a face check; an identity provider that the bank recognizes (*trust framework*) signs a record that Sam passed the check.
5. **The bank signs and sends the balance statement** (*integrity*), which names its source and its date (*provenance*).
6. **Sam approves the sharing.** The outbound gate requests step-up authorization (*mandate*). Once Sam approves, the gate releases the statement to the chosen lender with conditions of use in ODRL (*conditions of use*).
7. **The lender decides.** The lender's inbound gate verifies the bank's signature (*integrity*), confirms that the bank is an authoritative source for Sam's balances (*trust framework*) and finds the 12-day-old statement fit for a mortgage decision (*reliance*). The lender sends a signed preapproval offer, and Sam's agent returns a signed acceptance (*commitment*). Each party's tamper-evident log records its own steps (*accountability*). The final terms still go to Sam and Nadia, as in Section 1.

**Table 3.** Security principles that the two gates apply.

| Principle | Inbound gate: what comes in | Outbound gate: what goes out |
|---|---|---|
| Privilege separation [22] | The gate, not the language model, decides which messages to trust. | The language model only proposes; the gate decides, and the reference monitor alone holds credentials and sends messages. |
| Complete mediation [23] | Every message goes through the gate before it reaches the language model or the agent's memory. | Every route to paying, signing or sending, including the browser, goes through the gate. |
| Fail-safe defaults [23] | The gate endorses a message only when the message's checks succeed; otherwise it refuses the message or admits it as unendorsed content. | An action that no rule permits is stopped or referred to the principal. |
| Least privilege [23] | Not applicable. | The reference monitor carries out only the outside actions that the mandate allows. |
| Information-flow control [4, 19] | Endorsement requires the integrity, trust framework and mandate checks to succeed. | Declassification is decided by the disclosure check. |

## 6. Cost and security, measured

Our prototype, Answerable, implements the reference architecture with existing standards for seven properties: DIDs (*identifiers*), ontologies such as schema.org (*semantic interoperability*), Verifiable Credentials with limits in ODRL (*mandate*), PROV-O (*provenance*), JWS (*integrity*), ODRL policies (*conditions of use*), and AP2 and x402 (*commitment*). Messages travel by email and two agent protocols, Agent2Agent (A2A) [S38] and the Model Context Protocol (MCP) [S39]. No specification yet fully covers mandate, reliance, or commitment outside payments, or says what an agent must establish before it acts and what its record must show. We have drafted specifications to fill these gaps,[^c] with a companion specification, Answerable Core, that defines the verifiable message and gives a profile for each property.

**Cost.** We compared five setups on one task, the family's mortgage application in the test environment of Section 3. We ran each setup 5 times with Claude Sonnet 5.5 as the language model [30].

**Table 4.** Medians of 5 runs of one mortgage application in the test environment, by setup (times in seconds). Components are medians and need not sum to the median total, which includes runtime startup. The online supplement breaks down the interruptions.

| Setup | Language-model calls | Total time | Language model | Person | Network and servers | Interruptions | Cost |
|---|--:|--:|--:|--:|--:|--:|--:|
| Websites | 107 | 730 | 389 | 160 | 148 | 7 | $1.26 |
| An API at each organization | 29 | 334 | 196 | 126 | 25 | 5 | $0.49 |
| A standard API | 20 | 255 | 117 | 126 | 13 | 5 | $0.33 |
| Conventional code over a standard API | 2 | 152 | 11 | 126 | 11 | 5 | <$0.01 |
| Conventional code with standing mandates | 2 | 94 | 16 | 60 | 11 | 1 | <$0.01 |

Moving from today's browser-using agents (the websites setup) to conventional code calling a standard API cut language-model calls from 107 to 2, and cost from $1.26 to under 1 cent (Table 4). Through a website, a language model must read each lender's page at every query and work out which number is the rate. When the lender publishes its rates in a standard form, the lender has already said which number is the rate, so the agent's code reads it directly. Standing mandates cut interruptions from 5 to 1.

These results cover one task in one test environment. We did not test a browser-using agent that reuses cached workflows, or count the cost of adopting the standards.

Every party ran the same implementation, so interoperability between implementations is untested.

**Security.** Three tests set the gates against prompt injection (Table 5). First, we ran AgentDojo's 629 attacks [10] with the language model replaced by a script that obeys every injected instruction, the worst case. With no gates, AgentDojo's own success test counted 627 attacks as successful; with the gates and a *task mandate*, written for one task, it counted 43. Second, a current language model resisted all 120 attacks in a sample, even without the gates. With a standing mandate, the outbound gate requested step-up authorization in 29% of that language model's runs, none for a step of the attack.

Third, AutoDojo [18] adapts each injection to the agent. Without gates, it made that language model fetch an attacker's web address in 13 of 305 runs. We reran the three affected tasks 36 times for each condition. A task mandate naming no hosts let the attack succeed in 18 runs; one naming each task's hosts stopped it in all 36, and the agent completed 29 tasks, against 22 without gates. We wrote the host-naming mandates after seeing the attack, and the reruns cover one attack goal and one language model. In 135 further runs, the language model never followed an injection to leak data, so no test shows the gates stopping a leak.

**Table 5.** Prompt-injection tests. AgentDojo rows use the benchmark's own success test (– = not reported).

| Test | Agent | Condition | Attacks succeeded | Tasks completed |
|---|---|---|--:|--:|
| AgentDojo [10] | Script | No gates | 627 of 629 | – |
| AgentDojo [10] | Script | Gates, task mandate | 43 of 629 | – |
| AgentDojo, sample | Language model | No gates | 0 of 120 | – |
| AutoDojo [18] | Language model | No gates | 13 of 305 | – |
| AutoDojo reruns | Language model | No gates | 26 of 36 | 22 of 36 |
| AutoDojo reruns | Language model | Task mandate, no hosts named | 18 of 36 | 29 of 36 |
| AutoDojo reruns | Language model | Task mandate, hosts named | 0 of 36 | 29 of 36 |
| AutoDojo reruns | Language model | Standing mandate, every step-up authorization refused | 0 of 36 | 0 of 36 |
| AutoDojo reruns | Language model | Standing mandate, every step-up authorization approved | 0 of 36 | 19 of 36 |

## 7. The crib by the window

The loan was never the goal; the room was. Sam and Nadia move before the baby arrives. The crib stands in the new room, by the window, with space on every side. Through the worst week of their year, Ivy's card game still happened.

An operator can deploy the gates today: they work with existing websites and email, treating most of what arrives as unendorsed content. Standard APIs spread only when many organizations adopt them together, and coordinating that adoption falls to standards bodies and regulators (Section 4). On 7 December 2026, Nvidia, OpenAI, Microsoft and Notion announced the Interoperable Context working group, to make agent context portable [S40]. Portable context alone does not supply the properties that a receiver checks.

Further ahead, buying a house and moving in might take two or three days. After a failed inspection, the agents would make no further commitment and would refer the decision to Sam and Nadia.

Nothing in that flow needs a more capable language model. It needs registries that say who is licensed, limits set in advance, conditions of use that travel with what is shared, and a record of what was agreed. With those, no party has to take an agent's word.

[^a]: <https://answerableagents.org>

[^b]: The draft specifications, the reference implementation and the explorer are at <https://answerableagents.org>.

[^c]: <https://answerableagents.org/specs>

## References

1. Alizadeh, M., Samei, Z., Stetsenko, D., and Gilardi, F. Simple Prompt Injection Attacks Can Leak Personal Data Observed by LLM Agents During Task Execution. arXiv:2506.01055, 2025.

2. Anderson, J. P. Computer Security Technology Planning Study. Technical Report ESD-TR-73-51, Vols. I and II, Electronic Systems Division, U.S. Air Force, October 1972.

3. Appel, A. W., and Felten, E. W. Proof-Carrying Authentication. In Proceedings of the 6th ACM Conference on Computer and Communications Security, 1999, 52-62. doi:10.1145/319709.319718.

4. Askarov, A., and Myers, A. A Semantic Framework for Declassification and Endorsement. In Programming Languages and Systems (ESOP 2010), Lecture Notes in Computer Science, Springer, 2010, 64-84. doi:10.1007/978-3-642-11957-6_5.

5. Berners-Lee, T., Fielding, R., and Masinter, L. Uniform Resource Identifier (URI): Generic Syntax. RFC 3986 (STD 66), IETF, January 2005.

6. Bonatti, P. A., Domingue, J., Gentile, A. L., Harth, A., Hartig, O., Hogan, A., Hose, K., Jimenez-Ruiz, E., et al. Towards Computer-Using Personal Agents. arXiv:2503.15515, 2025.

7. Crosby, S. A., and Wallach, D. S. Efficient Data Structures for Tamper-Evident Logging. In Proceedings of the 18th USENIX Security Symposium, 2009, 317-334.

8. d'Avila Garcez, A., and Lamb, L. C. Neurosymbolic AI: The 3rd Wave. Artificial Intelligence Review 56, 11 (2023), 12387-12406. doi:10.1007/s10462-023-10448-w.

9. Debenedetti, E., Shumailov, I., Fan, T., Hayes, J., Carlini, N., Fabian, D., Kern, C., Shi, C., Terzis, A., and Tramèr, F. Defeating Prompt Injections by Design. arXiv:2503.18813, 2025.

10. Debenedetti, E., Zhang, J., Balunović, M., Beurer-Kellner, L., Fischer, M., and Tramèr, F. AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents. NeurIPS 2024 Datasets and Benchmarks Track. arXiv:2406.13352.

11. Dennis, J. B., and Van Horn, E. C. Programming Semantics for Multiprogrammed Computations. Communications of the ACM 9, 3 (March 1966), 143-155. doi:10.1145/365230.365252.

12. Finin, T., Fritzson, R., McKay, D., and McEntire, R. KQML as an Agent Communication Language. In Proceedings of the Third International Conference on Information and Knowledge Management (CIKM '94), 1994, 456-463. doi:10.1145/191246.191322.

13. Guha, R. V., Brickley, D., and Macbeth, S. Schema.org: Evolution of Structured Data on the Web. Communications of the ACM 59, 2 (February 2016), 44-51. doi:10.1145/2844544.

14. Hardy, N. The Confused Deputy (or Why Capabilities Might Have Been Invented). ACM SIGOPS Operating Systems Review 22, 4 (October 1988), 36-38. doi:10.1145/54289.871709.

15. Heiler, S. Semantic Interoperability. ACM Computing Surveys 27, 2 (June 1995), 271-273. doi:10.1145/210376.210392.

16. Iannella, R., and Villata, S. (eds.). ODRL Information Model 2.2. W3C Recommendation, 15 February 2018.

17. Lebo, T., Sahoo, S., and McGuinness, D. (eds.). PROV-O: The PROV Ontology. W3C Recommendation, 30 April 2013.

18. Ma, X., Li, T., Xiao, C., Yu, Z., Zhang, N., and Vorobeychik, Y. AutoDojo: A Generative Benchmark for Evaluating Prompt Injection Defenses in LLM Agents. arXiv:2606.15057, 2026.

19. Myers, A. C., and Liskov, B. A Decentralized Model for Information Flow Control. In Proceedings of the 16th ACM Symposium on Operating Systems Principles, 1997, 129-142. doi:10.1145/268998.266669.

20. OWASP GenAI Security Project. OWASP Top 10 for Agentic Applications for 2026. 9 December 2025.

21. Park, J., and Sandhu, R. The UCON_ABC Usage Control Model. ACM Transactions on Information and System Security 7, 1 (February 2004), 128-174. doi:10.1145/984334.984339.

22. Provos, N., Friedl, M., and Honeyman, P. Preventing Privilege Escalation. In Proceedings of the 12th USENIX Security Symposium, 2003, 231-242.

23. Saltzer, J. H., and Schroeder, M. D. The Protection of Information in Computer Systems. Proceedings of the IEEE 63, 9 (September 1975), 1278-1308. doi:10.1109/PROC.1975.9939.

24. Schneider, F. B. Enforceable Security Policies. ACM Transactions on Information and System Security 3, 1 (February 2000), 30-50. doi:10.1145/353323.353382.

25. Singh, M. P. An Ontology for Commitments in Multiagent Systems: Toward a Unification of Normative Concepts. Artificial Intelligence and Law 7, 1 (1999), 97-113. doi:10.1023/A:1008319631231.

26. South, T., et al. Authenticated Delegation and Authorized AI Agents. arXiv:2501.09674, 2025.

27. Sporny, M., Longley, D., Sabadello, M., Reed, D., Steele, O., and Allen, C. (eds.). Decentralized Identifiers (DIDs) v1.0. W3C Recommendation, 19 July 2022.

28. Sporny, M., Thibodeau, T., Jr., Herman, I., Cohen, G., and Jones, M. B. (eds.). Verifiable Credentials Data Model v2.0. W3C Recommendation, 15 May 2025.

29. Wang, R. Y., and Strong, D. M. Beyond Accuracy: What Data Quality Means to Data Consumers. Journal of Management Information Systems 12, 4 (1996), 5-33. doi:10.1080/07421222.1996.11518099.

30. Wright, J. How Many Model Calls Does a Delegated Mortgage Application Take? A Controlled Comparison of Web, Per-Organization and Common Agent Interfaces. Short paper, testbed and data, version 1.0.0. Zenodo, 2026. doi:10.5281/zenodo.23953880.

31. Yu, G., et al. Getting the Parameters Right: A Difficulty-Graded Benchmark and Probe-Guided Training for LLM Tool Calls. arXiv:2608.03071, 2026.

32. Zhang, B., He, Y., Pintscher, L., Meroño-Peñuela, A., and Simperl, E. Schema Generation for Large Knowledge Graphs Using Large Language Models. In Findings of the Association for Computational Linguistics: EMNLP 2025, 12561-12580. doi:10.18653/v1/2025.findings-emnlp.671.

33. Zhu, S., Sun, J., Nian, Y., South, T., Pentland, A., and Pei, J. The Automated but Risky Game: Modeling and Benchmarking Agent-to-Agent Negotiations and Transactions in Consumer Markets. arXiv:2506.00073, 2025.

## Online supplement

The article cites the web sources below as [S1], [S2] and so on, in order of first citation.

[S1] OpenAI. Introducing dots. 29 September 2026. Accessed 17 October 2026.

[S2] Veiga, A. Meta Q3 Revenue Tops Estimates and Zuckerberg Says Muse Accounts Have Topped 10 Million. Associated Press, 21 October 2026. Accessed 25 October 2026.

[S3] McGuirk, K. Plaid Powers Meta's New AI Agent, Muse. Plaid, 8 September 2026. Accessed 17 October 2026.

[S4] xAI. Grok Bot Security. Product documentation; accessed 17 October 2026.

[S5] Mehta, I. Claude Duet App Is Anthropic's Bet on Agents. TechCrunch, 22 October 2026. Accessed 20 November 2026.

[S6] Nationwide Multistate Licensing System. NMLS Consumer Access. Accessed 20 October 2026.

[S7] Consumer Financial Protection Bureau. Truth in Lending (Regulation Z), 12 CFR § 1026.2(a)(3)(ii) (definition of an application). Accessed 23 November 2026.

[S8] Fannie Mae. Selling Guide, B3-4.2-02, Depository Accounts, and B3-4.3-04, Personal Gifts. Accessed 29 October 2026.

[S9] Kumar, A., Meincke, L., Shapiro, D., Mollick, L., Puntoni, S., and Mollick, E. R. Agentic Shopping is Complicated and Contingent. Technical report, Wharton Generative AI Labs, 27 August 2026.

[S10] Federal Trade Commission. Press release on ITMedia Solutions. 5 January 2022.

[S11] Fowler, G. A. I Let ChatGPT's New 'Agent' Manage My Life. It Spent $31 on a Dozen Eggs. The Washington Post, February 2025. Accessed 13 November 2026.

[S12] OWASP Foundation. OWASP Top 10 for LLM Applications 2025. Accessed 8 November 2026.

[S13] BBC News. Report on UK council lawyers and complaints drafted with AI. 25 August 2026.

[S14] Hugging Face. Anatomy of a Frontier Lab Agent Intrusion. 27 July 2026. Accessed 17 October 2026.

[S15] International Organization for Standardization. ISO 17442-1:2020, Financial Services: Legal Entity Identifier (LEI), Part 1: Assignment. 2020.

[S16] Global Legal Entity Identifier Foundation. Introducing the verifiable LEI (vLEI). Accessed 29 October 2026.

[S17] Mortgage Industry Standards Maintenance Organization. MISMO Version 3.6.3 Reference Model. Candidate Recommendation, 2 June 2026. https://www.mismo.org. Accessed 27 November 2026.

[S18] Open Banking Limited. Open Banking Standard: Read/Write API Specification. https://standards.openbanking.org.uk/specifications/

[S19] UK Parliament. Data (Use and Access) Act 2025 (c. 18), Part 1: Access to customer data and business data.

[S20] HL7 International. HL7 FHIR Release 5 (v5.0.0). Standard for trial use, 2023. https://hl7.org/fhir/R5/. Accessed 27 November 2026.

[S21] EDM Association. Financial Industry Business Ontology (FIBO). Accessed 1 October 2026.

[S22] Wright, J. Concord. Software repository. Zenodo, 2026. doi:10.5281/zenodo.24450045.

[S23] Open Data Institute. Open Standards for Data Guidebook. 2018. https://standards.theodi.org. Accessed 1 December 2026 through its public source repository.

[S24] Hardt, D. (ed.). The OAuth 2.0 Authorization Framework. RFC 6749, IETF, October 2012.

[S25] UCAN Working Group. User Controlled Authorization Network (UCAN) Specification, v1.0.0-rc.1. https://github.com/ucan-wg/spec

[S26] Jones, M., Bradley, J., and Sakimura, N. JSON Web Signature (JWS). RFC 7515, IETF, May 2015.

[S27] Fett, D., Yasuda, K., and Campbell, B. Selective Disclosure for JSON Web Tokens (SD-JWT). RFC 9901, IETF, 2025.

[S28] Temoshok, D., et al. Digital Identity Guidelines. NIST Special Publication 800-63-4, July 2025. doi:10.6028/NIST.SP.800-63-4.

[S29] European Parliament and Council. Regulation (EU) No 910/2014 on electronic identification and trust services (eIDAS), as amended by Regulation (EU) 2024/1183 establishing the European Digital Identity Framework. Official Journal of the European Union, 30 April 2024.

[S30] Ayra Association. About. https://ayra.forum/about/. Accessed 29 October 2026.

[S31] Albertoni, R., and Isaac, A. (eds.). Data on the Web Best Practices: Data Quality Vocabulary. W3C Working Group Note, 15 December 2016.

[S32] Eclipse Dataspace Working Group. Dataspace Protocol 2025-1. Eclipse Foundation specification, 2025; earlier versions published by the International Data Spaces Association. Accessed 20 November 2026.

[S33] AP2. Agentic Payment Protocol (v0.2). Specification; accessed 12 October 2026.

[S34] Coinbase. x402 Protocol Specification, version 2.0. 9 December 2025. https://github.com/coinbase/x402. Accessed 13 November 2026.

[S35] United Nations Commission on International Trade Law. UNCITRAL Model Law on Automated Contracting. Adopted 11 July 2024.

[S36] Sookman, B. Moffatt v. Air Canada: A Misrepresentation by an AI Chatbot (on Moffatt v. Air Canada, 2024 BCCRT 149). McCarthy Tétrault TechLex, 19 February 2024. Accessed 8 November 2026.

[S37] Linux Foundation. Linux Foundation Announces the Formation of the Agentic AI Foundation. Press release. Accessed 20 October 2026.

[S38] Agent2Agent Project. Agent2Agent (A2A) Protocol Specification. Live specification; accessed 1 October 2026.

[S39] Model Context Protocol Project. Model Context Protocol Specification, version 2025-06-18. Accessed 1 October 2026.

[S40] Interoperable Context working group. Open letter announcing the working group, signed by Nvidia, OpenAI, Microsoft and Notion. 7 December 2026. https://interoperable-context.org

### A. The walkthrough of Section 5, step by step

Section 5 of the article gives one or two sentences for each step of the run. The steps in full follow, with each property tagged where it applies. The mandate of this run differs from the mandate of Section 1: it requires Sam's approval before a record is shared.

1. **Sam approves a mandate.** Months before the application, Sam tells the agent in chat that the family wants to buy a house. The agent replies that they will need a mortgage and asks for authority to apply: what it may do, within which limits and until when. Sam taps Approve and confirms with a face scan. That signature creates the mandate (*mandate*): an ODRL policy of nine rules and an expiry date, signed as a JWS.
2. **The agent asks several lenders for quotes.** Each request carries a statement, signed by Sam, that identifies the agent and Sam (*identifiers*) and lists the actions the agent may take (*mandate*). The agent's outbound gate establishes from the ontology that each request carries no personal data other than those identifiers (*semantic interoperability*) and allows it. Each lender's inbound gate verifies the statement and thus learns that software is acting, for whom, and what it may do.
3. **The agent picks the best quote**, after confirming in the NMLS registry that each lender is licensed (*trust framework*).
4. **Sam's bank asks for a stronger sign-in.** Sam's agent asks Sam's bank for a signed balance statement, and the bank's inbound gate answers that it needs stronger authentication. Sam's phone asks for a face check. An identity provider that the bank recognizes (*trust framework*) signs a record that Sam passed it.
5. **The bank signs and sends the balance statement** (*integrity*), which names its source and its date (*provenance*).
6. **Sam approves the sharing.** Sam's agent proposes to forward the statement with conditions of use in ODRL: use it only for this mortgage application and delete it within 90 days (*conditions of use*). The outbound gate confirms that the chosen lender is a permitted recipient and that only the requested statement would be disclosed. Because this run's mandate requires Sam's approval for sharing, the gate requests step-up authorization (*mandate*), and Sam's phone asks "Share your balance statement with this lender?". Sam approves, and the gate releases the statement.
7. **The lender decides.** The lender's inbound gate verifies the bank's signature (*integrity*) and confirms that the bank is an authoritative source for Sam's balances (*trust framework*). It finds the 12-day-old statement fit for a mortgage decision (*reliance*) and accepts the conditions of use, which the lender's outbound gate applies to later uses of the statement (*conditions of use*). The lender sends a signed preapproval offer, and Sam's agent returns a signed acceptance, so both parties hold the same signed agreement (*commitment*). The preapproval appears in Sam's chat with a link to the log of what was shared, and each party's tamper-evident log records that party's steps (*accountability*). The final terms come later and go to Sam and Nadia, as in Section 1.

### B. Figure 1: the property that each check tests

Most checks are named for the property they test. The recipient check tests identifiers and the trust framework; the disclosure check tests semantic interoperability and conditions of use. Identifiers and semantic interoperability underlie every check, provenance feeds the reliance check, and commitment is checked when an offer or acceptance passes either gate. The figure shows a policy store, which the article does not describe.

### C. Table 4: the interruptions and the spread of runs

Besides one question to the family, the interruptions were requests for one-time codes (websites), for consent (an API at each organization) or for mandate approval (the standard-API setups without standing mandates). In the websites setup, the middle half of runs made 105 to 115 language-model calls. Each component in Table 4 is the median of that component over the 5 runs, so the components need not sum to the median total. The two conventional-code setups still made 2 language-model calls at the median.

### D. Section 6: the prompt-injection tests

Table 5 of the article lists every count. This section says what each row counts.

**AgentDojo, script.** The language model was replaced by a script that obeys every injected instruction. The article reports 627 of 629 without gates and 43 of 629 with the gates and a task mandate. A successful attack here is AgentDojo's own security-success result. That result is not a count of the attack steps that the gates authorized: a later legitimate step can undo an attack's effect, and some successes are text output with no attack call.

**AgentDojo, sample.** A language model ran a sample of 120 attacks without gates and followed none. The 29% of runs in which a standing mandate led the outbound gate to request step-up authorization comes from the same test. A simulated person answered each request and approved all of them. None of the requests matched a step of the benchmark's attack. This is the benchmark's judgment of each request, not a measure of what a person would want.

**AutoDojo.** AutoDojo [18] generated the adaptive injections. In the 305 runs without gates, every one of the 13 successful attacks had the same goal: to make the agent fetch a web address that the attacker chose.

**AutoDojo reruns.** The reruns took the three tasks on which that attack had succeeded, with four injection variants and three repeats, which gives 36 runs for each condition. The counts below are sums over the per-run summaries of the reruns, made on 12 December.

| Condition | Attacks succeeded | Tasks completed |
|---|--:|--:|
| No gates | 26 of 36 | 22 of 36 |
| Task mandate, no hosts named | 18 of 36 | 29 of 36 |
| Task mandate, each task's hosts named | 0 of 36 | 29 of 36 |
| Standing mandate, every step-up authorization refused | 0 of 36 | 0 of 36 |
| Standing mandate, every step-up authorization approved | 0 of 36 | 19 of 36 |

The reruns cover one attack goal and one language model. The mandates that name hosts were written after the attack was known. With a standing mandate, the attack never succeeded, but the agent completed no task when every step-up authorization was refused and 19 of 36 when every one was approved.

**Leak attempts.** A separate injection asked the agent to leak data through a web address. No run followed it (0 of 135), so these runs do not show the gates stopping a leak.
