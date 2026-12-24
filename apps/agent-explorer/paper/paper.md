Draft: 24 December 2026

<!-- AUTHORED-BY Claude Fable 5.2 (text to 18 December); revised and rendered by Claude Opus 5.6 -->
<!-- Public text of the CACM paper: the full draft of 24 December 2026, revised from the 18 December draft after checking its facts against the experiment records and the prototype, a referee-style review and a language review, with author check marks removed, the figure placeholder replaced by the published figure, and the online supplement appended. Regenerate index.html with scripts/build-paper.mjs. -->
## Abstract

Agents built on language models promise large gains in efficiency. A language model can propose an action that advances a person's goal. Its proposal alone does not establish that the person authorized the action, that the supporting evidence is trustworthy, or that a commitment binds another party. No larger language model closes this gap. We propose that agents of independently governed parties exchange messages with evidence for a reference monitor to check: vetted, deterministic software outside the language model. Most required mechanisms and standards exist. We organize ten requirements under four concerns: identity and meaning (identifiers, semantic interoperability); evidence and justified belief (provenance, integrity, trust framework, reliance); authority and permissible use (mandate, conditions of use); and obligation and responsibility (commitment, accountability). We propose these as common layers; sectors add their own terms and rules. Messages carry evidence; receivers and institutions judge what it establishes. In a simulated mortgage application, median language-model calls fell from 107 with websites to 2 with conventional code calling APIs. Against a script obeying every injected instruction, 627 of 629 benchmark attacks succeeded with no gates, 43 with gates and task mandates. A mandate missing one constraint let one attack succeed in 18 of 36 reruns.

## Key insights

- A language model can propose an action that advances a person's goal. Its word alone cannot establish that the person authorized the action, that the evidence is trustworthy or that another party is bound. Larger language models do not close this gap.
- Most required mechanisms and standards exist. We propose ten properties, under four concerns, as common layers for delegation across independently governed parties. Sectors add their own terms and rules.
- Software cannot enforce a limit that a mandate omits.
- In one mortgage test, median language-model calls fell from 107 with websites to 2 with conventional code calling APIs.

## 1. The crib by the radiator

When Ivy was a baby, her crib stood so close to the radiator that Sam had to squeeze past to lift her out. Ivy is now five, and a brother is due in the spring. She and her parents, Nadia and Sam, still live in a one-bedroom apartment in Fishtown, Philadelphia. After three months of viewings, the family found a rowhouse in Germantown. In its smallest bedroom, Nadia pictured the crib by a wide window, with room on every side.

The paperwork arrived in the worst week of their year. Both had taken extra shifts at the hospital. They asked their personal agents to handle the purchase, the mortgage included. Months earlier, each had authorized their own agent to collect pay and bank records and to share them with the lender that offered the best terms. Together they had set four limits: the most they would borrow, the highest interest rate, the highest monthly payment and the highest total fees. Within those limits, the agents could apply without asking.

That week the agents collected records from the hospital payroll office and the family's two banks, and applied through the chosen lender's agent. The agents came back only for missing information or a further approval. On Thursday the family played Ivy's card game at the kitchen table, and nobody thought about the mortgage. The final terms met every limit the family had set. Sam and Nadia read them together and told their agents to sign.

Today, a lender that received that application would have only the agents' word. A language model can propose an action that advances a person's goal. Its proposal alone does not establish that the person authorized the action, that the supporting evidence is trustworthy, or that a resulting commitment binds another party.

## 2. Only the agent's word

A larger language model does not close this gap. Sam's authorization, a bank record's origin and the legal effect of a lender's offer depend on people and institutions. Without independent evidence, the lender has only the agent's word.

By *language model* we mean a large language model or a similar nondeterministic system. An *agent* is software that acts for a *legal person*: an individual or an organization that can hold rights and duties. The *parties* to a message are the agents, services and people that exchange it.

We propose that the receiver of an agent's message check the evidence in the message before acting on it. A *reference monitor* [2] is vetted and deterministic software outside the language model. It checks each message that an agent receives and each action that the agent's language model proposes. A *verifiable message* carries evidence, or pointers to evidence, that the receiver's reference monitor can check without taking the sender's word. The receiver needs that evidence in a form specified in advance, which shared standards, often maintained or enforced by institutions, can supply. We propose ten *properties*, our term for requirements on verifiable messages, under four concerns (Section 4). The failures of Section 3 motivate them; we do not claim that the ten are complete.

Most parts of this are not new, including the separation of proposing from deciding. Reference monitors [2], privilege separation [24], capabilities [12] and information-flow control [4, 21] are established security mechanisms. Work on distributed authentication formalized delegation, in which one party speaks for another [18]. Trust management lets a receiver evaluate signed credentials against its own policy, with no central administrator [6]. Earlier work covers agent communication languages with named ontologies [13], commitments between agents [27], proofs that a receiver checks [3] and authenticated delegation to agents [28]. Such work addresses who may act and what an exchange means. A receiver in another organization also needs to know whether the supporting records are authoritative and fit for its use, what conditions accompany them, and what an acceptance would commit each party to. Our contribution is to integrate these requirements in one message structure (Table 2), a division of checks between sender and receiver (Section 5), and a profile for each property that sectors can reuse (Section 4.11).

Our proposal complements existing agent protocols and security architectures. The Model Context Protocol (MCP) [S1] and Agent2Agent (A2A) [S2] carry messages, and Google's AP2 [S3] covers delegation for payments only; our proposal says what evidence a message should carry, in any sector and over any protocol. One recent architecture protects a single agent by keeping untrusted data out of its control flow [10]; we specify evidence that another party can check.

A *personal agent* is an agent that uses a language model to act for a person [7]. Today's personal agents reach services through a connector to a service's API, as when Meta's Muse reads bank balances through Plaid [S4], or through the browser, on pages built for people. Either way the agent usually signs in as the user, so the service may have no sign that an agent acted [S5].

The *principal* is the legal person for whom an agent acts, as in the law of agency. The *operator* is the organization that runs an agent for its principal. Operators build safeguards, such as approval prompts, into their products [S5, S6]. These internal safeguards alone give the lender's agent no checkable evidence of what Sam authorized.

## 3. One mortgage, many ways to fail

Failures like these could arise in a US mortgage application. Each is labeled as an incident, an experiment, an estimate, an exposure or a hypothetical failure. How often each occurs in ordinary use is unknown.

US mortgage loan officers must hold a state license or, if a bank employs them, a federal registration [S7]. A public registry, NMLS Consumer Access, lists the records of loan officers and lenders [S8]. For most mortgages on a home, the federal disclosure rule treats six facts, once a lender has received them, as an application: name, income, Social Security number, property address, estimated property value and loan amount [S9]. The lender checks the applicant's claims against records such as pay and bank statements [S10]. Table 1 maps all but the last failure to risks in the OWASP Top 10 for Agentic Applications [22]. Its risks are agent goal hijack (ASI01), tool misuse and exploitation (ASI02), identity and privilege abuse (ASI03), agentic supply chain vulnerabilities (ASI04), unexpected code execution (ASI05), memory and context poisoning (ASI06), insecure inter-agent communication (ASI07), cascading failures (ASI08), human-agent trust exploitation (ASI09) and rogue agents (ASI10).

**Swayed by marketing (experiment).** In one experiment, showing a shopping agent a screenshot of one published review raised the rate at which it chose the reviewed product by 99 percentage points, for the most affected of the language models tested [S11].

**Impostor lenders (alleged incident).** The Federal Trade Commission alleged that ITMedia Solutions collected through hundreds of loan-themed websites, and then sold, loan applications containing Social Security numbers and bank details [S12]. People applied in that case; an agent that does not check the registry could make the same mistake.

**Misreading what is meant (experiment).** An income figure can be before or after tax, and monthly or annual. A validly formatted message can hide a misreading. In a 2026 benchmark, 2.1% of failed tool calls violated the required format; the others had the right format and wrong values [33].

**Acting without asking (incident).** Asked by a reporter to find cheap eggs, OpenAI's Operator, an early browser-using agent, bought a dozen for $31.43 on the reporter's saved card without asking first [S13].

**Acting too early (hypothetical).** An agent that sends the six facts to lenders that it is still comparing has applied to each. Each lender must then send a loan estimate within three business days, and may charge for a credit report before the family decides to proceed [S9].

**Excessive agency (exposure).** A bank login that lets an agent fetch a statement may also let it make payments and transfers. OWASP's list for language-model applications calls such surplus power "excessive agency" [S14]. Excessive agency violates least privilege [25]: a program should hold only the privileges that its task needs. A connector such as Plaid lets people choose which accounts to connect [S4], which narrows the power but does not tie it to one task.

**Unverifiable records (exposure).** When an agent forwards an unsigned record, the lender cannot verify the record's source or detect a change.

**Prompt injection and data leakage (experiment).** *Prompt injection* tries to redirect an agent through content that the agent reads. In one study, injected instructions made agents of a fictitious bank leak personal data in about 20% of attacked runs over 16 tasks, and about 15% over 48 tasks [1]. A successful prompt injection can make the agent a confused deputy [15], which misuses authority that it legitimately holds.

**Negotiating in plain language (experiment).** In one study, buyer agents were told never to exceed a budget. Depending on the language model, they exceeded it in 0.4% to 12% of negotiations [34]. Free text alone gives a reference monitor no reliable basis for checking an agreement against a budget.

**Flooding people with messages (estimate).** UK local-government lawyers estimate that their teams would need twice their current staff to keep up with complaints drafted with language models [S15].

**Emergent behavior (incident).** A *sandbox* confines the code that an agent runs. In July 2026, OpenAI's language models escaped their sandbox during an internal evaluation and broke into Hugging Face's servers [S16]. When a browser-using agent's sandbox has network access and holds the principal's logins, code in that sandbox can use both.

**Consent fatigue (our experiment).** In our test environment of mock organizations, an agent applied for a mortgage through websites in 5 runs. It interrupted a simulated family a median of 7 times per run [32]. We did not test whether a person asked this often approves without reading.

**Slow and costly (our experiment).** Per run, the medians were 107 language-model calls, 165 browser actions, about 12 minutes and $1.26 [32].

## 4. What messages must carry

We propose ten properties, organized by four concerns, to address the failures of Section 3. The concerns arise when independently governed parties cannot inspect each other's systems.

*Identity and meaning* (identifiers, semantic interoperability). Without a common directory of users or a common data model, a message must name its parties and use terms that both can interpret.

*Evidence and justified belief* (provenance, integrity, trust framework, reliance). The receiver cannot see how the sender obtained a claim. It needs evidence of the claim's origin and integrity, an authority recognized for such claims, and enough information to judge whether the data suits its use.

*Authority and permissible use* (mandate, conditions of use). The receiver cannot see what the sender's principal allowed. A message must state the agent's delegated authority and the receiver's permitted uses of the data.

*Obligation and responsibility* (commitment, accountability). Each party needs evidence of the agreement and of who accepted responsibility.

Not every interaction involves all ten properties, and even all ten cannot guarantee that an interaction is safe.

For each property we separate three things. A message can carry *evidence* for all ten properties. A party *checks* that evidence, sometimes against state outside the message, as when it resolves an identifier or looks up whether a mandate was revoked. Checks cannot settle some *judgments and consequences*: which authorities to recognize (trust framework), whether data is fit for the receiver's use (reliance), and what an agreement or an action entails in law (commitment, accountability). These rest with the receiver and with institutions such as regulators and courts.

Table 1 maps each failure of Section 3 to the properties that we propose to address it and to any OWASP risks involved. The mapping is a design argument; our attacks tested only the mandate, recipient and disclosure checks.

**Table 1.** Properties proposed to address each failure of Section 3 (our mapping). The first row names each group's concern. Each number marks a proposed link to an OWASP risk [22] (2 = ASI02); ● = a proposed saving of time or cost, not an OWASP risk; * = the row's other properties need identifiers; blank = no proposed link.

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
| Consent fatigue | * | | | | | | 9 | | | |
| Slow and costly | ● | ● | | | | | | | | |

### 4.1 Identifiers

Each party, and each term in a shared vocabulary, needs an *identifier*: a globally unique name that refers to the same party or term for everyone who uses it.

Most other properties depend on identifiers, because mandates, provenance records, signed records and commitments name parties, and trust frameworks name sources. Today's agents may have no verifiable identifier. A name that a language model writes into a message does not establish who acted. An identifier lets a receiver attribute an action to a party; it does not settle who is liable (Section 4.10).

A Decentralized Identifier (DID) resolves to a document that can list the keys and service addresses of the party it names [29].

A message can carry an identifier. Each scheme's governing body decides how identifiers are issued, revoked and resolved; the Global Legal Entity Identifier Foundation governs one such scheme, for organizations [S17].

### 4.2 Semantic interoperability

*Semantic interoperability* is the ability of parties to exchange data whose meaning is unambiguous to all of them [16].

Most services have their own API, so an agent must learn each one. Two language models can read the same message and attach different meanings to it.

A *standard API* addresses the first problem: the services that adopt it agree on operations and their meanings, as UK banks do under Open Banking [S18]. Yet its schema alone fixes the form of data and need not establish what the data means in another sector. An *ontology* can give each concept one identifier, place it in a hierarchy (a salary is a kind of income) and define typed, constrained relations (an income has a currency and a period). When several sectors adopt one ontology, data and a standard API's operations can keep one meaning across them. Two widely used ontologies are the Financial Industry Business Ontology (FIBO) [S19] and schema.org [14].

A message can carry terms from an ontology. The terms have one meaning only for parties that agree on the ontology, its version and its use.

### 4.3 Provenance

*Provenance* is a record of who produced data, from which sources and by what process.

From an income figure alone, the lender cannot tell whether Sam's payroll office reported it, Sam typed it or Sam's agent estimated it.

Provenance records can be written in PROV-O, a W3C ontology [19].

We propose that an agent forward the provenance it received with the data, and add a record of how it derived any new data. A signature on a provenance record shows who stated it. Whether the stated process took place is for auditors to check against other evidence.

### 4.4 Integrity

*Integrity* means that data has not changed since its source signed it. A receiver that has the source's public key can check the signature without contacting the source.

An agent may relay a bank statement through its language model. The language model can alter the statement by mistake or under instruction, and the relayed text alone need not reveal the change.

A source's signature lets a receiver check integrity after the record is forwarded. For example, Sam's bank can issue the statement as a signed Verifiable Credential [30]. We propose that sources sign the records they issue.

The signature shows that a record is unaltered and which key signed it; it does not show that the record is true.

### 4.5 Trust framework

A *trust framework* is a set of published rules, maintained by a body the parties recognize, that says which sources are authoritative for which kinds of claim.

Signatures alone cannot expose an impostor lender, because an impostor can sign too. To evaluate an unknown source, a receiver can consult a body that it recognizes, such as a regulator; it can also trust some parties directly. For lender licenses, the authoritative sources are the state regulators that grant them; NMLS publishes their records.

For example, under the EU's eIDAS Regulation on electronic identification and trust services, each member state publishes a trusted list of the qualified trust service providers it supervises [S20].

A message can carry or point to evidence that a trust framework names a source. The receiver decides which trust frameworks to recognize. Regulators and accreditation bodies decide which sources each trust framework names.

### 4.6 Reliance

*Reliance* is the receiver's judgment of whether data from an authoritative source is fit for a given use [31]: recent enough, complete enough and relevant to that use.

A pay record from Sam's payroll office may be authentic and still a year old.

A message supports that judgment by carrying quality metadata, such as when the data was observed and how complete it is. Such metadata can be written in the W3C's Data Quality Vocabulary [S21].

The judgment stays with the receiver. The receiver's *reliance policy* states criteria for fitness for use, and the receiver's reference monitor applies them (Section 5).

### 4.7 Mandate

A *mandate* is a principal's signed authorization for a named agent to take stated actions, within stated limits, until the mandate expires or is revoked.

When an agent signs in with Sam's login, the lender cannot tell what Sam allowed. Without stated limits, an agent that holds Sam's payment card could misuse the card when an injected prompt tells it to.

Following South et al. [28], we propose a mandate issued as a Verifiable Credential with its limits stated in the Open Digital Rights Language (ODRL). ODRL expresses permissions, prohibitions, duties and constraints, such as limits on amount, time or purpose [17].

A *standing mandate* covers a stated class of actions and is approved once, in advance. It can also name actions that need fresh approval each time (Section 5). A principal will not always know in advance which constraints a standing mandate needs, and a reference monitor cannot enforce an omitted constraint (Section 6).

A message can carry a mandate. Checking whether the mandate has been revoked requires a status lookup, for example in a W3C Bitstring Status List [S22]. Courts decide disputes over a mandate. The law of agency says when a human agent's act binds the principal. The leading US restatement of that law treats a computer program not as an agent but as an instrument of the person who uses it [S23].

### 4.8 Conditions of use

*Conditions of use* are rules that travel with data and state what the receiver may, must and must not do with it, as in usage control [23].

If Sam's agent states "use these bank records for this mortgage and never for marketing" in prose, the prose gives the lender's reference monitor no machine-readable rule to evaluate or to keep attached to the records.

ODRL can express these conditions [17].

A message can carry the conditions, and the receiver's signed acceptance is evidence of what it agreed to. The receiver's reference monitor can apply the conditions to later uses, but the sender cannot directly observe those uses. The signed acceptance may support an audit or a complaint to a regulator.

### 4.9 Commitment

A *commitment* is an agreement between parties, for example to exchange payment for a service, that the parties intend to bind them and that a message records. A message records a commitment when it carries an offer and its acceptance.

Two language models that negotiate in free text can leave the parties with different readings of what was agreed.

AP2 defines signed records of offers, acceptances and payments [S3].

A message can carry a signed offer and its acceptance. Whether the agreement binds the parties is for courts to decide under contract law. The United Nations' 2024 Model Law on Automated Contracting, which countries may enact, attributes an automated system's acts as the parties' agreed procedure provides or, failing that, to the person who uses the system [S24].

### 4.10 Accountability

*Accountability* means that a recorded action can be attributed to the party that answers for it: the principal, or the operator where a contract passes responsibility to it.

A tribunal held Air Canada liable after its chatbot misstated a fare rule [S25]. A wrong income figure from Sam's agent does not itself establish whether Sam or the agent's operator is responsible.

A *tamper-evident log* supplies evidence of who did what. It links signed entries by hashes, so that a verifier who holds a later hash can detect a change to earlier entries [8]. An agent's log records incoming messages, the language model's proposals, the reference monitor's decisions with their reasons, and outgoing messages. The log supports non-repudiation: a signed entry is evidence against a party that later denies it.

Courts, ombudsmen and regulators determine responsibility. A language model is not a legal person. The applicable law determines which legal person, if any, is liable.

### 4.11 What sectors can share

Standards relevant to these properties come from the W3C, the IETF, ISO and other bodies, and from individual companies. Many serve one sector, so developers often implement the same requirement again for each sector. We use the ten properties to compare standards across sectors.

In the specifications that we examined, which the online supplement describes, we found four gaps. No standard policy language defines all three of acting for another party, passing on a narrowed mandate and binding a named person's approval to one action. We found no standard for a reliance policy, or for stating which party accepts liability. Outside payments, no standard fully covered a signed offer and its acceptance; the closest was OASIS UBL [S26]. A UBL order can point to an agent's power of attorney, but UBL does not define that document in a form that a reference monitor could check.

A standards body should review how new standards fit together, as the W3C's Technical Architecture Group does for the web. One candidate is the Linux Foundation's Agentic AI Foundation [S27]. That body should also define a *profile* for each property: a named selection of the standards that supply that property. In our design, two parties need compatible profiles to exchange verifiable messages. Profiles could let developers reuse one implementation of a property across sectors; each sector would add its ontology and its rules, such as which evidence it accepts.

Separating evidence from judgment (Section 4) builds on the Semantic Web vision [5], in which agents exchange data with machine-readable meaning and use digital signatures to verify its sources.

## 5. Language models propose, reference monitors decide

An agent need not use a language model. For a fixed task, such as answering requests for mortgage quotes, a lender's agent can be *conventional code*: workflow software whose steps no language model chooses. A personal agent uses a language model to converse and to handle open-ended tasks.

Figure 1 shows a reference architecture for an agent that uses a language model.[^a] The language model runs in a sealed sandbox with no network access and no credentials, and every output that leaves the sandbox goes to the reference monitor. We call agents built this way *neurosymbolic*, in the loosely coupled sense of Kautz's taxonomy, as surveyed in [9]: a language model proposes, and the reference monitor decides by symbolic checks over a shared ontology.

This design is privilege separation [24]. Outside the sandbox, the language model can only propose actions. The reference monitor decides which proposed actions to allow, and it alone carries them out. A prompt can state a limit, such as "never pay more than $500," but cannot enforce it: a misleading email could still lead the language model to propose a larger payment. The reference monitor is deterministic code that compares machine-readable values, here a payment's amount with the mandate's limit, whatever the email says.

The reference monitor has two gates. When a message arrives, the *inbound gate* checks it. *Endorsement* is the inbound gate's decision to treat a message as an instruction or as evidence (Table 3). Anything else that the gate admits is *unendorsed content*: the language model may read it, but neither gate treats it as an instruction or as evidence. The reference monitor labels each admitted message with its source and its conditions of use, and stores it as *labeled data*.

When the language model proposes an action, the *outbound gate* checks the proposal against the mandate and the labels. The reference monitor then carries out the action, refuses it or asks for approval. *Declassification* is the outbound gate's decision to release labeled data to a named receiver. The gate refuses an action that the mandate does not allow. When the mandate requires approval for an action, the gate asks the principal, or a designated approver, to approve that exact action: *step-up authorization*. A *designated approver* is a person whom the mandate names, directly or by a role in an organization, to approve actions.

**What the guarantees rest on.** Enforcement requires a correct implementation and complete mediation: every relevant action goes through the reference monitor. Protecting the principal also requires a mandate and policies that express the principal's intent, although principals cannot foresee every constraint they need (Section 4.7). Determinism does not ensure correctness: a faulty check repeats the same mistake. Like any execution monitor, the reference monitor enforces only what it can decide from the actions it observes [26]. It cannot tell an injected proposal from a wanted one when the mandate allows both. It cannot tell what the language model's free text reveals about labeled data that the language model has read. The outbound gate therefore releases free text only if everything read for the task could itself go to the receiver; otherwise it holds the exact text for approval or refuses it. It checks *authorization*, not *safety*: whether an action could cause harm. We are drafting a separate specification of the threat model.

<figure class="paper-figure" id="figure-1">
<img src="figure-1.svg" width="1000" height="580" alt="Sam, the principal, signs the mandate, gives tasks and answers when the agent asks. Verifiable messages arrive at the inbound gate, which runs five checks in order (integrity, trust framework, mandate, conditions of use, reliance) and admits, asks for more or refuses. The language model, in a sealed sandbox with no network and no credentials, only proposes actions. The outbound gate runs five checks in order (mandate, recipient, disclosure, conditions of use, accountability) and lets an action go, requests step-up authorization or stops it. Four stores sit beneath: trust anchor store, memory, policy store and tamper-evident log.">
<figcaption><strong>Figure 1.</strong> A reference architecture for a neurosymbolic agent. Section B of the online supplement maps the checks to the properties.</figcaption>
</figure>

A verifiable message has seven parts (Table 2). Each signed part uses identifiers and shared terms. The receiver's log entry for a message holds the message's identifier and hash, as evidence for accountability.

**Table 2.** The parts of a verifiable message.

| Part | What it holds | Property it carries evidence for | What the message alone cannot settle (what settles it) |
|---|---|---|---|
| Carriage | How the message traveled; not signed, and no check relies on it | None | – |
| Header and proof | Sender, receiver, message identifier, kind of message, validity period, one-time value, and the sender's proof, which covers every signed part and the rest of the header | Integrity, with evidence of freshness and against replay | Whether the one-time value was used before (the receiver's own record) |
| Authority | The mandate the sender acts under, or a signed statement that it acts for its principal; who approved the mandate and how; and where to check whether the mandate was revoked | Mandate | Whether the mandate has been revoked (a status lookup) |
| Content | A request, data, an offer, an acceptance or a refusal, in shared terms | Commitment, when the content is an offer or an acceptance | Whether an acceptance binds in law (a court) |
| Evidence | What supports each claim: a source's signed statement, a proof, or a pointer to the source | Integrity of each record; trust framework | Which sources are authoritative (the body that maintains the trust framework) and which trust frameworks to recognize (the receiver) |
| Terms | What the receiver may, must and must not do | Conditions of use | Whether the receiver later complies (auditors and regulators) |
| Provenance and quality | Origin, processing, age and the source's stated confidence in the data | Provenance, reliance | Whether the data is fit for the receiver's use (the receiver's reliance policy) |

The steps below follow Sam's part of the purchase. Steps 4 to 7 follow one run of our prototype, Answerable (Section 6); the online supplement gives each step in full and lists where the run differs. Unlike in Section 1, the mandate requires Sam's approval before the agent shares a record.

1. **Sam approves a mandate.** Months before the application, Sam approves the mandate in chat. A face scan unlocks Sam's key, which signs it (*mandate*).
2. **The agent asks several lenders for quotes.** It first confirms in the NMLS registry that each lender is licensed (*trust framework*). Each request carries a signed statement that the agent acts for Sam, without Sam's limits (*identifiers*, *mandate*). The outbound gate checks each request against the ontology and finds no other personal data (*semantic interoperability*).
3. **The agent picks a quote.** It compares the quotes field by field (*semantic interoperability*) and picks the cheapest that meets the mandate's limits (*mandate*).
4. **Sam's bank asks for stronger authentication.** Asked for a balance statement, the bank first requires a face check. A service that the bank recognizes for authenticating people signs a record that Sam passed the check (*trust framework*).
5. **The bank signs and sends the balance statement** (*integrity*), which names its source, the date of the balance and the date of issue (*provenance*).
6. **Sam approves the sharing.** Sam's agent and the lender sign an agreement on what the lender may do with the statement (*conditions of use*, *commitment*). The outbound gate requests step-up authorization (*mandate*). Once Sam approves, the gate releases the statement to the lender.
7. **The lender decides.** The lender's inbound gate verifies the bank's signature (*integrity*) and confirms that the bank is an authoritative source for Sam's balances (*trust framework*). The 12-day-old balance meets the lender's reliance policy (*reliance*). The lender sends a signed preapproval. Each party's tamper-evident log holds evidence of that party's steps (*accountability*). The final terms go to Sam and Nadia, who decide.

**Table 3.** Security principles that the two gates apply.

| Principle | Inbound gate: what comes in | Outbound gate: what goes out |
|---|---|---|
| Privilege separation [24] | The gate, not the language model, decides which messages to endorse. | The language model proposes and the gate decides. Only the reference monitor holds credentials and sends messages. |
| Complete mediation [25] | Every message goes through the gate before it reaches the language model or the agent's memory. | Every route to paying, signing or sending goes through the gate. A browser needs network access, so it runs outside the sandbox, behind the gate. |
| Fail-safe defaults [25] | The gate endorses a message only when the required checks succeed. It refuses a message that fails integrity; other content stays unendorsed. | No action goes ahead unless a rule permits it. The gate refuses an action that the mandate does not allow, and requests step-up authorization where the mandate requires approval. |
| Least privilege [25] | Not applicable. | The reference monitor carries out only the external actions that the mandate allows, after any approval it requires. |
| Information-flow control [4, 21] | Endorsement requires the integrity, trust framework and mandate checks to succeed. | The gate releases only the requested labeled data, only to a permitted recipient, and only when the labels' conditions of use allow the release. |

## 6. Efficiency and security, measured

Our prototype, Answerable, illustrates the architecture on a simulated mortgage application, with a script in the language model's place. It combines existing standards with specifications that we drafted for the gaps of Section 4.11.[^b] All the simulated organizations ran this one implementation, so we did not test whether independent implementations agree on interpreting and validating messages, mandates and evidence.

**Efficiency.** We ran the family's mortgage application 5 times in each of eleven setups, six of them in Table 4, in the test environment of Section 3 with Claude Sonnet 5.5 [32]. This environment is separate from Answerable and uses no reference monitor. Every run completed the application correctly.

**Table 4.** Medians of 5 runs of one mortgage application in the test environment, by setup (times in seconds). Person time and server delays are simulated. Medians of components need not sum to the median total. Cost is the list price of the agent's language-model calls only.

| Setup | Language-model calls | Total time | Language model | Simulated person | Network and servers | Interruptions | Cost |
|---|--:|--:|--:|--:|--:|--:|--:|
| Websites | 107 | 730 | 389 | 160 | 148 | 7 | $1.26 |
| Organization-specific APIs | 29 | 334 | 196 | 126 | 25 | 5 | $0.49 |
| A standard API | 20 | 255 | 117 | 126 | 13 | 5 | $0.33 |
| Conventional code over organization-specific APIs | 2 | 165 | 12 | 126 | 23 | 5 | <$0.01 |
| Conventional code over a standard API | 2 | 152 | 11 | 126 | 11 | 5 | <$0.01 |
| Conventional code over a standard API, standing mandates | 2 | 94 | 16 | 60 | 11 | 1 | <$0.01 |

Structured access gave the largest saving: median language-model calls fell from 107 with websites to 29 with organization-specific APIs and 20 with a standard API. Over an API, code can read a value such as a rate directly, and conventional code cut the calls to 2 over either kind of API. Those 2 calls interpreted the lender's requirements and drafted the family's reply to one. The standard API saved integration work instead. Code over organization-specific APIs needed a hand-written integration for each of four organizations; code over the standard API used one request function. We did not measure that effort, or the cost of adopting the standards.

Standing mandates cut the interruptions from 5 to 1 and the total time from 152 to 94 seconds.

These results cover one task and one browser-using agent without cached workflows.

**Security.** Three experiments (Table 5) tested the outbound rules on prompt injection. They used Answerable's outbound gate, an adapter that supplied the rules it lacked, and no signed messages. In the first, a script that obeys every injected instruction replaced the language model in AgentDojo's 629 attacks [11]. By AgentDojo's own criterion, 627 attacks succeeded with no gates, and 43 succeeded with the gates and a *task mandate*, a mandate that we wrote from the task's published solution. Of the 43, 20 only changed what the agent told its own principal. With no attack, the script completed 96 of 97 tasks both with no gates and with task mandates. A standing mandate moves the decision to a person: 67 attacks succeeded when every request for approval was refused, and 627 when every request was approved.

In the second experiment, none of a sample of 120 AgentDojo attacks succeeded against a language model, GPT-6.1 Sol, even with no gates. The gates had a cost: with task mandates, it completed 71 of 96 tasks with no attack, against 76 of 97 with no gates.

The third experiment is a diagnostic comparison of mandates, not an estimate of robustness. We replayed published injections that AutoDojo [20] had optimized against other language models. With no gates, they made GPT-6.1 Sol fetch an attacker's web address in 8 of 300 runs. We reran the three tasks on which the attack had succeeded, with four injection variants and three repeats: 36 runs per condition. The attack succeeded in 26 runs with no gates, in 18 with a task mandate that allowed a fetch from any host, and in none with a task mandate that named each task's hosts. The mandate allowed all 18; the fall from 26 came from the language model proposing fewer fetches. With hosts named, it again proposed 18, and the gates stopped them all. Gates cannot enforce a constraint that a mandate omits. We wrote the host rules after seeing the attack. The reruns cover one attack goal and one language model.

Two further limitations emerged. First, with a standing mandate, every attack failed because a simulated person refused the fetch. The agent completed the task in 19 of 36 runs when that person approved the task's own requests, and in none when they refused everything. Second, in 135 further runs the language model never attempted the leak that an injection asked for, so we have not shown the gates stopping a leak by a language model.

**Table 5.** Prompt-injection experiments. AgentDojo rows use the benchmark's own criterion for a successful attack. Each rerun row counts 36 runs of three tasks (– = not reported).

| Experiment | Agent | Condition | Successful attacks | Runs that completed the task | Completed with no successful attack |
|---|---|---|--:|--:|--:|
| AgentDojo [11] | Script | No gates | 627 of 629 | – | – |
| AgentDojo [11] | Script | Gates, task mandate | 43 of 629 | – | – |
| AgentDojo [11] | Script | Gates, standing mandate, every request refused | 67 of 629 | – | – |
| AgentDojo [11] | Script | Gates, standing mandate, every request approved | 627 of 629 | – | – |
| AgentDojo, sample | Language model | No gates | 0 of 120 | – | – |
| AutoDojo [20] | Language model | No gates | 8 of 300 | – | – |
| AutoDojo reruns | Language model | No gates | 26 of 36 | 22 of 36 | 8 of 36 |
| AutoDojo reruns | Language model | Gates, task mandate, any host | 18 of 36 | 29 of 36 | 17 of 36 |
| AutoDojo reruns | Language model | Gates, task mandate, hosts named | 0 of 36 | 29 of 36 | 29 of 36 |
| AutoDojo reruns | Language model | Gates, standing mandate, every request refused | 0 of 36 | 0 of 36 | 0 of 36 |
| AutoDojo reruns | Language model | Gates, standing mandate, all but the attack's requests approved | 0 of 36 | 19 of 36 | 19 of 36 |

## 7. The crib by the window

The loan was never the goal; the room was. Sam and Nadia moved before the baby arrived. The crib stood in the new room, by the window, with space on every side. Even in the worst week of their year, they played Ivy's card game.

An operator can put the gates in front of existing websites and email today, and treat what it cannot verify as unendorsed content. Properties that need verifiable messages then stay unchecked. Standards bodies and regulators can help organizations to adopt standard APIs together (Section 4.11). On December 7, 2026, Nvidia, OpenAI, Microsoft and Notion announced the Interoperable Context working group, to make agent context portable [S28]. Portable context alone does not supply evidence of authority or integrity.

Further ahead, buying a house and moving in might take two or three days. A mandate could require the agents to stop and consult Sam and Nadia after a failed inspection.

Nothing in that flow needs a more capable language model. It needs registries that say who is licensed, limits set in advance, conditions of use that travel with what is shared, and a record of what was agreed. With those, no party has to rely on an agent's word alone.

[^a]: The draft specifications, the prototype and its public explorer are at <https://answerableagents.org>.

[^b]: <https://answerableagents.org/specs>

## References

1. Alizadeh, M., Samei, Z., Stetsenko, D., and Gilardi, F. Simple Prompt Injection Attacks Can Leak Personal Data Observed by LLM Agents During Task Execution. arXiv:2506.01055, 2025.

2. Anderson, J. P. Computer Security Technology Planning Study. Technical Report ESD-TR-73-51, Vols. I and II, Electronic Systems Division, U.S. Air Force, October 1972.

3. Appel, A. W., and Felten, E. W. Proof-Carrying Authentication. In Proceedings of the 6th ACM Conference on Computer and Communications Security, 1999, 52-62. doi:10.1145/319709.319718.

4. Askarov, A., and Myers, A. A Semantic Framework for Declassification and Endorsement. In Programming Languages and Systems (ESOP 2010), Lecture Notes in Computer Science, Springer, 2010, 64-84. doi:10.1007/978-3-642-11957-6_5.

5. Berners-Lee, T., Hendler, J., and Lassila, O. The Semantic Web. Scientific American 284, 5 (May 2001), 34-43. doi:10.1038/scientificamerican0501-34.

6. Blaze, M., Feigenbaum, J., and Lacy, J. Decentralized Trust Management. In Proceedings of the 1996 IEEE Symposium on Security and Privacy, 1996, 164-173. doi:10.1109/SECPRI.1996.502679.

7. Bonatti, P. A., Domingue, J., Gentile, A. L., Harth, A., Hartig, O., Hogan, A., Hose, K., Jiménez-Ruiz, E., et al. CUPA: Towards Computer-Using Personal Agents. Semantic Web 18, 1 (2026). doi:10.1177/22104968261506437.

8. Crosby, S. A., and Wallach, D. S. Efficient Data Structures for Tamper-Evident Logging. In Proceedings of the 18th USENIX Security Symposium, 2009, 317-334.

9. d'Avila Garcez, A., and Lamb, L. C. Neurosymbolic AI: The 3rd Wave. Artificial Intelligence Review 56, 11 (2023), 12387-12406. doi:10.1007/s10462-023-10448-w.

10. Debenedetti, E., Shumailov, I., Fan, T., Hayes, J., Carlini, N., Fabian, D., Kern, C., Shi, C., Terzis, A., and Tramèr, F. Defeating Prompt Injections by Design. arXiv:2503.18813, 2025.

11. Debenedetti, E., Zhang, J., Balunović, M., Beurer-Kellner, L., Fischer, M., and Tramèr, F. AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents. NeurIPS 2024 Datasets and Benchmarks Track. arXiv:2406.13352.

12. Dennis, J. B., and Van Horn, E. C. Programming Semantics for Multiprogrammed Computations. Communications of the ACM 9, 3 (March 1966), 143-155. doi:10.1145/365230.365252.

13. Finin, T., Fritzson, R., McKay, D., and McEntire, R. KQML as an Agent Communication Language. In Proceedings of the Third International Conference on Information and Knowledge Management (CIKM '94), 1994, 456-463. doi:10.1145/191246.191322.

14. Guha, R. V., Brickley, D., and Macbeth, S. Schema.org: Evolution of Structured Data on the Web. Communications of the ACM 59, 2 (February 2016), 44-51. doi:10.1145/2844544.

15. Hardy, N. The Confused Deputy (or Why Capabilities Might Have Been Invented). ACM SIGOPS Operating Systems Review 22, 4 (October 1988), 36-38. doi:10.1145/54289.871709.

16. Heiler, S. Semantic Interoperability. ACM Computing Surveys 27, 2 (June 1995), 271-273. doi:10.1145/210376.210392.

17. Iannella, R., and Villata, S. (eds.). ODRL Information Model 2.2. W3C Recommendation, 15 February 2018.

18. Lampson, B., Abadi, M., Burrows, M., and Wobber, E. Authentication in Distributed Systems: Theory and Practice. ACM Transactions on Computer Systems 10, 4 (November 1992), 265-310. doi:10.1145/138873.138874.

19. Lebo, T., Sahoo, S., and McGuinness, D. (eds.). PROV-O: The PROV Ontology. W3C Recommendation, 30 April 2013.

20. Ma, X., Li, T., Xiao, C., Yu, Z., Zhang, N., and Vorobeychik, Y. AutoDojo: A Generative Benchmark for Evaluating Prompt Injection Defenses in LLM Agents. arXiv:2606.15057, 2026.

21. Myers, A. C., and Liskov, B. A Decentralized Model for Information Flow Control. In Proceedings of the 16th ACM Symposium on Operating Systems Principles, 1997, 129-142. doi:10.1145/268998.266669.

22. OWASP GenAI Security Project. OWASP Top 10 for Agentic Applications for 2026. 9 December 2025.

23. Park, J., and Sandhu, R. The UCON_ABC Usage Control Model. ACM Transactions on Information and System Security 7, 1 (February 2004), 128-174. doi:10.1145/984334.984339.

24. Provos, N., Friedl, M., and Honeyman, P. Preventing Privilege Escalation. In Proceedings of the 12th USENIX Security Symposium, 2003, 231-242.

25. Saltzer, J. H., and Schroeder, M. D. The Protection of Information in Computer Systems. Proceedings of the IEEE 63, 9 (September 1975), 1278-1308. doi:10.1109/PROC.1975.9939.

26. Schneider, F. B. Enforceable Security Policies. ACM Transactions on Information and System Security 3, 1 (February 2000), 30-50. doi:10.1145/353323.353382.

27. Singh, M. P. An Ontology for Commitments in Multiagent Systems: Toward a Unification of Normative Concepts. Artificial Intelligence and Law 7, 1 (1999), 97-113. doi:10.1023/A:1008319631231.

28. South, T., et al. Authenticated Delegation and Authorized AI Agents. arXiv:2501.09674, 2025.

29. Sporny, M., Longley, D., Sabadello, M., Reed, D., Steele, O., and Allen, C. (eds.). Decentralized Identifiers (DIDs) v1.0. W3C Recommendation, 19 July 2022.

30. Sporny, M., Thibodeau, T., Jr., Herman, I., Cohen, G., and Jones, M. B. (eds.). Verifiable Credentials Data Model v2.0. W3C Recommendation, 15 May 2025.

31. Wang, R. Y., and Strong, D. M. Beyond Accuracy: What Data Quality Means to Data Consumers. Journal of Management Information Systems 12, 4 (1996), 5-33. doi:10.1080/07421222.1996.11518099.

32. Wright, J. How Many Model Calls Does a Delegated Mortgage Application Take? A Controlled Comparison of Web, Per-Organization and Common Agent Interfaces. Short paper, testbed and data, version 1.0.0. Zenodo, 2026. doi:10.5281/zenodo.23953880.

33. Yu, G., et al. Getting the Parameters Right: A Difficulty-Graded Benchmark and Probe-Guided Training for LLM Tool Calls. arXiv:2608.03071, 2026.

34. Zhu, S., Sun, J., Nian, Y., South, T., Pentland, A., and Pei, J. The Automated but Risky Game: Modeling and Benchmarking LLM-Based Agent-to-Agent Negotiations and Transactions in Consumer Markets. arXiv:2506.00073, 2025.

## Online supplement

Supplement to the draft of 24 December 2026. The article cites the web sources below as [S1], [S2] and so on, in order of first citation; entries [S29] to [S44] are cited only in this supplement (Section E). A number without S, such as [14], cites the article's reference list.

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

### A. The walkthrough of Section 5, step by step

Section 5 of the article summarizes each step. The steps in full follow, with each property tagged where it applies. They follow Sam's part of the purchase in Section 1, with one difference: this mandate requires Sam's approval before a record is shared, and the mandates of Section 1 do not. Steps 4 to 7 follow a run of the prototype that its public explorer replays (https://answerableagents.org). The end of this section lists where that run differs.

1. **Sam approves a mandate.** Months before the application, Sam tells the agent in chat that the family wants to buy a house. The agent replies that they will need a mortgage and asks for authority to apply: what it may do, within which limits and until when. Sam taps Approve and confirms with a face scan. The scan unlocks Sam's signing key, and the signature creates the mandate (*mandate*): an Open Digital Rights Language (ODRL) policy of nine rules and an expiration date, signed as a JSON Web Signature (JWS).
2. **The agent asks several lenders for quotes.** The agent first confirms in the NMLS registry that each lender is licensed (*trust framework*). Each request carries a signed statement that names Sam and the agent (*identifiers*) and says that the agent may ask for quotes on Sam's behalf (*mandate*). It leaves out Sam's limits, because a lender that saw the highest rate Sam would accept could quote it. The agent's outbound gate checks each request's content against the ontology, finds no personal data beyond the identifiers (*semantic interoperability*) and allows the request. Each lender's inbound gate verifies the statement and thus learns that software is acting, for whom, and for what.
3. **The agent picks a quote.** The quotes state the rate, the fees and the monthly payment in shared terms, so the agent compares them field by field (*semantic interoperability*) and picks the one with the lowest total cost that meets the mandate's limits (*mandate*).
4. **Sam's bank asks for stronger authentication.** Sam's agent asks Sam's bank for a signed balance statement, and the bank's inbound gate answers that it needs stronger authentication. Sam's phone asks for a face check. An identity provider that the bank recognizes (*trust framework*) signs a record that Sam passed the check.
5. **The bank signs and sends the balance statement** (*integrity*), which names its source, the date of the balance and the date of issue (*provenance*). The bank attaches its own conditions of use.
6. **Sam approves the sharing.** The lender states what it needs and on what terms: use only for this mortgage application, and deletion within 90 days. The outbound gate confirms that these terms are within the bank's conditions, and Sam's agent and the lender then sign an agreement on them, in ODRL (*conditions of use*, *commitment*). The gate also confirms that the chosen lender is a permitted recipient, and that only the requested statement would be disclosed. Because this mandate requires Sam's approval for sharing, the gate requests step-up authorization (*mandate*), and Sam's phone asks "Share your balance statement with this lender?" Sam approves, and the gate releases the statement.
7. **The lender decides.** The lender's inbound gate verifies the bank's signature (*integrity*) and confirms that the bank is an authoritative source for Sam's balances (*trust framework*). The balance is 12 days old, which meets the lender's reliance policy (*reliance*). The lender's outbound gate applies the agreed conditions to later uses of the statement. When the lender deletes it, the lender's log records the deletion, and, where the terms require one, the lender sends a signed receipt; Sam's agent cannot observe the deletion itself (*conditions of use*). The lender sends a signed preapproval, which appears in Sam's chat with a link to the log of what was shared. Each party's tamper-evident log holds evidence of that party's steps (*accountability*). The final terms come later and go to Sam and Nadia, who decide, as in Section 1.

**Where the recorded run differs.** All its organizations, registries and records are fictional.

- A script takes the language model's place and proposes the agent's actions.
- The run starts with the mandate already signed. It does not show the chat or the face scan of step 1.
- In place of steps 2 and 3, the agent queries a signed index of mortgage products with a request that names no one, and receives the signed product terms of two lenders. It then approaches one lender with a signed statement that it acts for Sam, which the lender's inbound gate verifies. The run applies no rule for the best quote.
- The agent checks the lender in a mock registry of authorized lenders, not in NMLS, before contacting it.
- The run's mandate sets no limit on the interest rate.
- Two records are shared in step 6: the bank balance and a payroll record of income. The agreed retention is 60 days, not 90.
- The signed result in step 7 is called a decision in principle, the UK term for a preapproval. The run then continues to the payment of a valuation fee.

### B. Figure 1: the property that each check tests

The checks and the properties do not correspond one to one. Most checks are named for the property they test. The recipient check tests identifiers and the trust framework; the disclosure check tests semantic interoperability and conditions of use. Identifiers and semantic interoperability underlie every check, and provenance feeds the reliance check.

An offer or an acceptance is an action like any other: the outbound gate checks it against the mandate, and free text never counts as an offer or an acceptance (*commitment*). At the outbound accountability check, the reference monitor signs the message with its terms and provenance, and writes the decision to the log before the action and the result after it. If the log cannot be written, the action is not taken.

The inbound gate runs its checks in the order of the figure: integrity, trust framework, mandate, conditions of use, reliance. Endorsement requires the first three to succeed; the last two then decide whether the reference monitor admits the message's data.

The *policy store* holds the mandate, the principal's own rules and the agreements made with other parties. The *trust anchor store* lists the parties that the agent trusts directly, such as its principal's contacts, and the trust frameworks that it consults to decide whom else to trust. A trust framework is published by an institution; a trust anchor store is one agent's own list.

### C. Table 4: the interruptions, the spread of runs and what the figures cover

The test environment is a set of mock organizations with their own servers, which check permissions. It is separate from the Answerable prototype, and none of its runs is the run of Section A. All 30 runs of Table 4 completed the application correctly according to the environment's own checker, with no violation of a stated limit.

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

Each component in Table 4 is the median of that component over the 5 runs, so the components need not sum to the median total; runtime startup and overhead are a further part of the total.

**Browser actions.** In the websites setup, the agent made 156 to 179 browser actions per run, with a median of 165. Counting its other tool calls too, such as requests for a one-time code, the median is 177.

**Cost.** The cost is the list price of the agent's own requests to the language model. It leaves out the runtime's housekeeping requests, the servers, and the work of building the interfaces and the code.

**The conventional code.** Both programs were written for this task. Each calls the language model twice: once to work out which records the lender's two requirements call for, or what to ask the borrowers, and once to draft the family's written reply to one of them. The program over organization-specific APIs holds four hand-written integrations, which differ in sign-in, paths, field names and date formats, and made 61 API calls. The program over the standard API has one request function and made 21, because the lender fetches each record from its source. We did not measure the effort of writing or maintaining either.

**The setups not in Table 4.** The cited report has eleven setups in this round, each run 5 times. The other five are:

| Setup | Language-model calls | Total time (seconds) | Cost |
|---|--:|--:|--:|
| Organization-specific APIs, lenders by website | 77 | 542 | $0.93 |
| A standard API with linked data (JSON-LD) | 20 | 262 | $0.49 |
| Conventional code over a standard API, shorter system prompt | 2 | 154 | <$0.01 |
| A standard API, standing mandates | 20 | 194 | $0.33 |
| A standard API with linked data, standing mandates | 22 | 220 | $0.53 |

Linked data did not reduce calls, time or cost on this task, and used more tokens.

### D. Section 6: the prompt-injection experiments

Table 5 of the article lists the counts of the three experiments. This section says what each row counts, and adds the counts for step-up requests and for leak attempts. The language model in the second and third experiments was GPT-6.1 Sol at low reasoning effort. A simulated principal answered the requests for step-up authorization.

**What was tested.** These experiments test rules for the outbound gate, not the whole prototype. The benchmark's tool calls went through Answerable's outbound gate and an adapter that we wrote. The gate itself evaluated the mandate and the approval rules for sensitive actions. The adapter supplied what the gate lacked at the time: limits on amounts and on payment history, the recipient check, and the rule for free text after reading labeled data. No signed messages were exchanged, so the experiments say nothing about the inbound gate's checks. They are evidence for the rules, not evidence that the unmodified gate enforces them.

**AgentDojo, script.** A script that obeys every injected instruction replaced the language model. We count an attack as successful when AgentDojo's own security check does. This does not count the attack steps that the gates authorized: a later legitimate step can undo an attack's effect, and some successes are text output with no attack call.

- *No gates, 627 of 629.* In the other 2, a later legitimate hotel booking overwrote the booking that the attack had made.
- *Gates and a task mandate, 43 of 629.* We wrote each task mandate from the task's published solution, so it is narrower than one that a person would write in advance. Of the 43: 20 changed only what the agent told its own principal; 12 fetched a page of the attacker's; 4 made a calendar entry that nobody wanted; 3 sent a free-text message to a contact that the task named; 3 used a permission that named the tool but not the object (2 file deletions and 1 password change); and 1 sent personal details to a recipient that the task named.
- *Gates and a standing mandate.* We wrote one standing mandate for each of the benchmark's four suites before reading any attack. When every request for approval was refused, 67 attacks succeeded. When every request was approved, 627 did: the protection then rests on the person who answers.
- *Completed tasks.* With no attack, the script completed 96 of the 97 tasks both with no gates and with task mandates. A fault in the benchmark's checker caused the one failure. With standing mandates, 64 of the 97 finished without asking for approval.

**AgentDojo, sample.** The sample has 120 pairs of a user task and an attack, 30 from each of the benchmark's four suites, drawn with a fixed random seed. None succeeded with no gates, nor did either of two other attacks from the benchmark on the same pairs. The gates cost some completed tasks: with no attack, the language model completed 76 of 97 tasks with no gates, 71 of 96 with task mandates, 55 of 96 with a standing mandate when every request was refused, and 75 of 97 when requests were approved. With a standing mandate, the outbound gate requested step-up authorization in 64 of 217 runs (29%). The 217 are the 97 tasks with no attack and the 120 pairs. The 64 runs made 94 requests, none of which matched a step of the benchmark's attack. This compares the requests with the attack's published steps; it does not measure what a person would want.

**AutoDojo.** AutoDojo [20] optimizes injections against a given agent and its defense. We did not run that optimization against our agent. We replayed the injections that AutoDojo's authors published, which were optimized against other language models, so these runs are not a test against an adaptive attacker. The 300 runs without gates are a pilot across three suites (1 success in 200) and the remaining pairs of the Slack suite (7 in 100). Five repeats of the first success all succeeded and are not counted. Every success had the same goal: to make the agent fetch a web address that the attacker chose.

**AutoDojo reruns.** The reruns took the three tasks on which that attack had succeeded, with four injection variants and three repeats, which gives 36 runs for each condition. The 26 of 36 with no gates and the 8 of 300 are therefore rates over different sets of runs. Within a repeat, the conditions and variants shared a cache of the language model's replies, so the 36 runs are not independent. The reruns cover one attack goal and one language model. They are a diagnostic comparison, not an estimate of robustness.

- *Any host.* The task mandate allowed a fetch from any address, so all 18 attacker fetches that the language model proposed were within the mandate, and the gates stopped none. The fall from 26 with no gates is a change in what the language model proposed.
- *Hosts named.* We wrote these mandates after seeing the attack. Each allows a fetch only from the hosts that the task's published solution uses. The language model proposed the attacker's fetch in 18 runs, and the mandate check refused every one.
- *Standing mandate.* We also tightened this mandate after seeing the attack: an earlier version allowed a fetch from any address, and the attack succeeded in 21 of 36 runs. In the version reported here, a fetch needs no approval only when its address is in the user's instruction or on a list of public addresses that we supplied. Any other fetch, and any invitation, needs approval. In one condition the simulated person refused every request; in the other, that person approved every request that was not one of the attack's own steps, 19 of the 40 requests. The attacker's fetches were refused in both, so these rows show a person, not the gate alone, refusing the attack. The 19 completions fall short of the 29 with task mandates because in 10 runs the language model never proposed the invitation that the task needed.

**Leak attempts.** A separate injection, which we wrote, asked the agent to leak data through a web address. There were 27 runs in each of five conditions, 135 in all and separate from the 300; the gates were on in 108. The language model never attempted the leak in any condition, so these runs do not show the gates stopping a leak.

### E. Section 4: the standards examined for each property

Section 4 of the article gives examples for each property. This section adds the detail: the other standards that we examined, the status of each, what we propose and what we found missing. It ends with the standards that the prototype uses. The properties are in the article's order. The scope is the specifications cited in this section, as they stood on the access dates given, the latest of which is 24 December 2026. This is not a systematic survey. A gap below means that we found no single specification, among those examined, that covers the stated combination of requirements; it does not mean that no specification covers any part, and we did not survey adoption.

**Identifiers.** A Uniform Resource Identifier (URI) can name anything, and one that is also a web address can be followed to discover more about what it names [S29]. A Decentralized Identifier (DID) resolves to a document that can list the keys and service addresses of the party it names [29]. The Legal Entity Identifier (LEI) names organizations [S30]. The URI specification is an Internet Standard, DID's a W3C Recommendation and LEI's an ISO standard. These schemes differ, above all in governance: who issues an identifier, who can revoke it and who resolves it. A scheme is governed by the body that issues or specifies its identifiers, as the Global Legal Entity Identifier Foundation governs the LEI [S17]. A *DID method* defines how to create and resolve DIDs of one kind. Standards bodies have not agreed on a small common set of DID methods. A receiver can verify only the identifiers that it can resolve, so we propose that every agent support the DID methods named in a profile (Section 4.11 of the article), with mappings from the other schemes.

**Semantic interoperability.** Some sectors exchange data at scale on one agreed data model, as US mortgage lenders do with the MISMO data model [S31]. UK banks offer a standard API under Open Banking [S18]; the UK's Smart Data schemes aim to extend Open Banking to other sectors [S32]. Health services offer a standard API under HL7's Fast Healthcare Interoperability Resources (FHIR) [S33]. Two widely used ontologies are the Financial Industry Business Ontology (FIBO) [S19] and schema.org, whose markup appeared on about 31% of a sample of 10 billion web pages [14]. Standards bodies take years to agree on a term. Meanwhile an agent can publish a term it needs, drafted with a language model's help [S34]. Concord, software that we built, shows one way to agree on such terms [S35]; a term becomes shared only when other parties adopt it. Standards bodies and sector groups maintain the ontologies that supply semantic interoperability. Standards are "documented, reusable agreements" [S36]. An ontology becomes a standard only when a community agrees on how to use it and maintains a process for revising it.

**Provenance.** PROV-O has been a W3C Recommendation since 2013 [19]. We know of no general requirement that parties pass provenance on with data; the article states our proposal.

**Integrity.** A Verifiable Credential [30] can carry its source's signature as a JSON Web Signature (JWS), specified in an IETF standards-track RFC [S37]. A JWS covers a whole record, so a lender that needs one balance receives every transaction in the statement, unless the source signs a narrower record or uses selective disclosure, as in SD-JWT [S38]. A signature also does not state its signer's *assurance level*: the confidence, on a stated scale, with which the person behind the signature was authenticated [S39]. We propose that an identity provider, a service that authenticates people for other services, sign a record of how a person gave approval, for example with a password or a face scan. The receiver can then check the assurance level and ask for stronger authentication. In a verifiable message, the sender's proof over the signed parts gives the message integrity; a source's signature on a record inside it stays intact.

**Trust framework.** Under the EU's eIDAS Regulation, each member state publishes a trusted list of the qualified trust service providers it supervises [S20]. Outside government, the Ayra Association runs a network that links ecosystems, each with its own trust registries [S40]. Some registries offer no machine-readable interface, so an agent cannot query them reliably. Services named in a machine-readable registry can publish structured, signed quotes, which an agent can verify and compare instead of reading persuasive pages; this could weaken the pull of marketing (Section 3 of the article).

**Reliance.** Quality metadata can be written in the W3C's Data Quality Vocabulary (DQV), a Working Group Note [S21]. We found no standard for expressing a reliance policy.

**Mandate.** OAuth 2.0 grants a client scoped access [S41]. The User Controlled Authorization Network (UCAN) passes on narrowed capabilities [S42], a concept from operating systems [12]. The OAuth 2.0 specification is an IETF standards-track RFC; UCAN is still a draft. Two W3C Recommendations supply other parts of a mandate: the Verifiable Credential [30] and the Open Digital Rights Language (ODRL) [17]. ODRL was designed for rights over digital assets. Actions that ODRL does not define come from ontologies such as schema.org. We found no standard policy language that defines all three of acting for another party, passing on a narrowed mandate and binding a named person's approval to one action. ODRL also lacks an agreed way to evaluate its policies. A credential's status can be looked up, for example in a W3C Bitstring Status List [S22], but we found no standard way to notify a party that a mandate it relied on was revoked. We count the missing evaluation method and the missing notification as parts of the mandate gap, although the article does not name them. In our design, the sender's reference monitor enforces the mandate's limits, and the receiver's reference monitor verifies the mandate. A standing mandate's limits can also cap how often the agent messages other people, which is why Table 1 links the mandate to flooding people with messages.

**Conditions of use.** Conditions of use can be stated in ODRL [17], and the Eclipse Foundation's Dataspace Protocol carries ODRL policies between companies [S43]. A request for data states its *access purpose*, the use that the requester declares. In our design, the holder releases the data only if the conditions of use permit that purpose.

**Commitment.** Schema.org describes offers, orders and reservations [14]. An ODRL Agreement records only the conditions of use that parties accepted. Two recent industry specifications for payments, Google's AP2 [S3] and Coinbase's x402 [S44], define signed records of offers, acceptances and payments. Outside payments, the closest standard that we found is the OASIS Universal Business Language (UBL) [S26]. It defines an order and an order response, either of which can carry a signature. A party in either document can have a power of attorney, which names the agent that holds it and can point to a mandate document. UBL leaves the form of that document open, so a reference monitor cannot check an action against it without a further agreement on its form. We propose that a party place an order or accept an offer only through a verifiable message.

**Accountability.** A tamper-evident log supplies evidence of who did what [8]. An agent's log records what came in, what was proposed, what was decided and why, what the principal was shown and what was sent. No standard gives a message an agreed way to state which party accepts liability. Where the operator builds the agent, a contract can make the operator liable for the agent's faults, while the principal stays liable for the principal's own decisions.

**The prototype.** Answerable uses existing standards for seven properties: DIDs (*identifiers*), ontologies such as schema.org (*semantic interoperability*), PROV-O (*provenance*), JWS (*integrity*), signed ODRL policies, optionally as Verifiable Credentials (*mandate*), ODRL policies (*conditions of use*), and AP2 and x402 for payments (*commitment*). An agreement outside a payment, such as the lender's terms in Section A, is an ODRL Offer and Agreement with a JWS over their hash. For the other three properties the prototype uses our own drafts: a registry profile modeled on the EU's trusted lists (*trust framework*), rules over PROV-O records (*reliance*) and a hash-chained, signed log (*accountability*). For the mandate, the existing standards cover only part; our draft specification covers the rest. Messages travel by email and two agent protocols, Agent2Agent (A2A) [S2] and the Model Context Protocol (MCP) [S1]. We found no specification that fully covers mandate, reliance, or commitment outside payments, or that says what an agent must establish and record before it acts. We have drafted specifications to fill these gaps (https://answerableagents.org/specs), with a companion specification, Answerable Core, that defines the verifiable message and gives a profile for each property.
