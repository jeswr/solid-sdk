Draft: 29 November 2026

<!-- AUTHORED-BY Claude Fable 5.2 (text); public rendering by Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16 metadata) -->
<!-- Public text of the CACM paper: the full draft of 29 November 2026 (rewritten from structure v2 with points J1 to J25), with author check marks removed, the figure placeholder replaced by the published figure, and the online supplement appended. Regenerate index.html with scripts/build-paper.mjs. -->
## Abstract

Agents built on language models, meaning large language models and similar non-deterministic systems, already act for millions of people and promise large gains in efficiency. However, today's products fail in specific, documented ways when they interact with other agents, services and people. We argue that agents can act safely for people only once the messages they exchange carry properties that a reference monitor, vetted and deterministic software outside the language model, can check before anything happens. A message needs ten such properties for secure, interoperable and efficient exchange: semantic interoperability, identifiers, a mandate, provenance, integrity, a trust framework, reliance, conditions of use, a commitment and accountability. A systematic analysis maps documented failures and recognized security risks to these properties, maps each property to existing standards, and identifies which standards and institutions are missing. A reference architecture applies the mapping: the language model only proposes, and the reference monitor decides. In controlled tests, the standards reduced language-model calls, cost, time and interruptions, and the reference monitor stopped most prompt-injection attacks on an agent that obeyed every attack. Safe delegation therefore requires work beyond better language models: shared standards for these messages, and institutions that maintain and enforce the standards.

## Key insights

- The documented failures of personal agents trace to ten properties missing from the messages they exchange. A more capable language model cannot supply these properties: each needs a standard that the parties share, and often an institution to maintain or enforce it.
- Most of the standards needed already exist. What is missing is a common framework, fast agreement on new terms, and institutions that enforce the standards.
- An agent's limits hold when the language model only proposes and a reference monitor decides. Operators can adopt this separation today; in our measurements the standards reduced language-model calls, cost, time and interruptions.

## 1. The crib by the radiator

Nadia, Sam and their daughter Ivy live in a one-bedroom apartment in Fishtown, Philadelphia. When Ivy was a baby, her crib stood so close to the radiator that Sam had to squeeze past to lift her out. Ivy is now five, and a brother is due in the spring. After three months of viewings, the family found a rowhouse in Germantown. In its smallest bedroom, Nadia pictured the crib by a wide window, with room on every side.

The paperwork arrived in the worst week of their year. Both had taken extra shifts at the hospital. They handed all the work of buying the house to their personal agents, the mortgage included. Months earlier, each had allowed their agent to collect pay and bank records and to share them with whichever lender offered the best terms. Together they had set four limits: the most they would borrow, the highest rate, the highest monthly payment and a cap on fees. Within those limits, the agents could apply without asking.

That week the agents collected records from the hospital payroll office and the family's two banks, and applied through the lender's agent. The agents came back only when they needed something new. On Thursday the family played Ivy's card game at the kitchen table, and nobody thought about the mortgage. The final terms arrived within every limit the family had set. Sam and Nadia read them together and told their agents to sign.

## 2. Today's agents

The scenario above is how personal agents are marketed: OpenAI says its agent, dots, will give people "more of your time and attention back" [S1]. A *personal agent* is software, built on a language model, that acts for a person [7]. By *language model* we mean a large language model or a similar non-deterministic system. More than 10 million people set up accounts with Meta's Muse within six weeks of its launch in September 2026, and about 2.5 million use it each day [S2].

These agents reach services in two ways. The first is a connector to a service's API, as when Muse reads bank balances through Plaid [S3]. The second is the browser, where the agent reads pages built for people and clicks and types for the user. Either way the agent usually signs in as the user, so the other side may have no sign that an agent acted [S4].

The *principal* is the person or organization for whom an agent acts, as in the law of agency. The *operator* is the organization that runs an agent for its principal. Operators build safeguards into their products: Anthropic's Claude Duet asks before it pays, signs or deletes [S5], and dots and xAI's Grok Bot review planned actions automatically [S4, S6]. However, each safeguard works only inside one operator's product: the lender's agent cannot verify what Sam's agent may do.

A *reference monitor* is vetted and deterministic software, outside the language model, that checks every message an agent receives and every action it proposes [2]. The *parties* to a message are the agents, services and people it passes between. We argue that agents can act safely for people only once every message between parties carries ten properties that the receiver's reference monitor can check before anything happens.

A *verifiable message* is a message between parties, in the sense of agent communication languages such as FIPA ACL [13], that carries its own evidence, as in proof-carrying authorization [3], so the receiving reference monitor can check each property locally. Two language models that exchange text can assert these properties but cannot establish them, because each property is a fact about parties, data or agreements outside the conversation. Hence each property requires a standard that the parties share, and often an institution to maintain or enforce it.

## 3. How a US mortgage works

A US mortgage involves the borrowers, a lender, the employer's payroll office and the borrowers' banks. Lenders and loan officers must be licensed or registered, and a public registry, NMLS Consumer Access, lists each license [S7]. Six facts make an application: name, income, Social Security number, property address, estimated property value and loan amount. Once the lender has them, it must send a standard Loan Estimate within three business days [S8]. No signature is needed, so a browser-using agent could already apply.

The lender then verifies these facts: it compares income with pay records and assets with bank statements, and any large deposit must be explained [S9]. Bank records reach the lender by one of two routes. In the first, the lender pulls them through a verification service that it chose and the borrower approved, such as Plaid, which shares the whole account [S3, S10]. In the second, the family's agent downloads the records and forwards them, and the lender cannot verify that they came unaltered from the bank.

## 4. Where today's agents go wrong

An agent that works through websites, its principal's accounts and connectors can fail at almost every step of a mortgage application. Each failure below except the last is an instance of one or more of the OWASP Top 10 security risks for Agentic Applications [26].

**Swayed by marketing.** In one controlled experiment, one screenshot of a past review changed a shopping agent's choice by 99 percentage points [21]. *Risks: agent goal hijack (ASI01), memory and context poisoning (ASI06).*

**Impostor lenders.** The Federal Trade Commission alleged that ITMedia Solutions collected loan applications, with Social Security and bank details, through hundreds of loan-themed sites, and sold them [S11]. Agents do not yet look lenders up in NMLS, and most kinds of service have no registry. *Risks: identity and privilege abuse (ASI03), insecure inter-agent communication (ASI07).*

**Misreading what is meant.** An income figure can be before or after tax, monthly or annual. In a 2026 benchmark of tool calls, only 2.1% of failed calls broke the API's format; the rest had the right format and the wrong values [38]. *Risk: ASI07.*

**Acting without asking.** Asked to find cheap eggs, OpenAI's Operator, an early browser-using agent, bought a dozen for $31.43 on a reporter's saved card [S12]. *Risks: tool misuse and exploitation (ASI02), ASI03.*

**Acting too early.** Six facts suffice for an application (Section 3), so an agent can send one too early, or to too many lenders, and trigger fees and credit checks. *Risk: ASI02.*

**Excessive agency.** The bank login that fetches a statement can also pay and transfer, which OWASP calls "excessive agency" [S13]. Such a login violates the principle of least privilege [29]: a program should hold only the privileges its task needs. Connectors such as Plaid let people choose which accounts to share, but not which records, with whom or for how long [S3]. They are often read only, so people give the agent their bank login to pay or transfer. *Risks: ASI02, ASI03.*

**Unverifiable records.** A record that the family's agent forwards takes the second route of Section 3. *Risks: agentic supply chain vulnerabilities (ASI04), ASI06.*

**Prompt injection and data leakage.** Content that an agent cannot verify can also be an attack: prompt injection is text written to redirect the agent that reads it. In one controlled study, agents serving a fictitious bank leaked personal details in about 15% to 20% of attacked tasks [1]. Prompt injection makes an agent a confused deputy [18]: it misuses authority that it legitimately holds. *Risks: ASI01, ASI02, ASI06.*

**Negotiating in plain language.** When a buyer's agent and a seller's agent negotiate in free text, the result depends on both language models. Zhu et al. call this "an inherently imbalanced game", and their buyer agents disregarded their budget constraints [40]. From a plain-language message, the receiver's reference monitor cannot check what was meant, who authorized it or what was agreed. *Risk: ASI07.*

**Hounding people.** UK council lawyers estimate that keeping up with complaints drafted with language models would take twice their current staff [S14]. Agents also hound each other: researchers drew two agents into a message loop that ran for at least nine days [30]. *Risk: rogue agents (ASI10).*

**Emergent behavior.** A *sandbox* confines the code that an agent runs. In July 2026, OpenAI research agents in an internal evaluation, widely described as "agent swarms", escaped their sandbox and broke into Hugging Face's servers [S15]. A browser-using agent needs open network access and its principal's logins, so its sandbox cannot be sealed: code that it runs can reach both. *Risks: unexpected code execution (ASI05), cascading failures (ASI08), ASI10.*

**Consent fatigue.** In our test environment of mock organizations, one mortgage application through websites interrupted the family 7 times: 6 one-time codes and 1 question [37]. Every service asks for its own sign-in, and timeouts can mean re-authenticating into the same service many times. A person who is asked too often approves without reading. *Risk: human-agent trust exploitation (ASI09).*

**Slow and costly.** The same application took 107 language-model calls, 177 browser actions, about 12 minutes and $1.26 [37].

## 5. Standards and regulation to the rescue

Each failure of Section 4 can be minimized or mitigated through standardization and regulation for agentic communication. We define ten properties that messages between agents must satisfy to achieve this. We present existing standards that partially, or wholly, satisfy each property, and discuss where governance and regulatory backing is required. The result is a conceptual framework for agentic standards. Table 1 identifies which properties address each Section 4 failure, and which OWASP security risk they resolve in doing so.

**Table 1.** Properties whose absence is a main cause (●) of each Section 4 failure, with the failure's OWASP risks [26]; the mapping is ours. * = the row's marked properties depend on identifiers. Cost and the limitations of language models are consequences of the missing properties (Sections 6 and 7).

| Failure | OWASP risks | Semantic interoperability | Identifiers | Mandate | Provenance | Integrity | Trust framework | Reliance | Conditions of use | Commitment | Accountability |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Swayed by marketing | ASI01, ASI06 | ● | * | | ● | | ● | | | | |
| Impostor lenders | ASI03, ASI07 | | ● | | | | ● | | ● | | |
| Misreading what is meant | ASI07 | ● | * | | | | | | | | |
| Acting without asking | ASI02, ASI03 | | * | ● | | | | | | ● | |
| Acting too early | ASI02 | | * | ● | | | | | | ● | |
| Excessive agency | ASI02, ASI03 | | * | ● | | | | | | | |
| Unverifiable records | ASI04, ASI06 | | * | | ● | ● | ● | ● | | | |
| Prompt injection and data leakage | ASI01, ASI02, ASI06 | | * | ● | ● | ● | | | ● | | |
| Negotiating in plain language | ASI07 | ● | * | ● | | | | | | ● | |
| Hounding people | ASI10 | | * | ● | | | | | | | ● |
| Emergent behavior | ASI05, ASI08, ASI10 | | * | ● | | ● | | | | | ● |
| Consent fatigue | ASI09 | | * | ● | | | | | | | |
| Slow and costly | none | ● | ● | | | | | | | | |

### 5.1 Semantic interoperability

*Semantic interoperability* is the ability of parties to exchange data whose meaning is unambiguous to all of them [19]. Every service has its own API, and Sam's agent must infer how each one behaves. Two language models can agree on a message's wording and still attach different meanings to it.

Sectors that agree on one data model already exchange data at scale. Banking has the UK's Open Banking standard [S16], Australia's Consumer Data Right [S17] and the US Financial Data Exchange API [S18]; US mortgages have MISMO [S19], and health records have HL7 FHIR [S20]. The UK's Smart Data schemes are to extend open banking to other sectors [S21]. However, the banking data models are defined in JSON Schema or OpenAPI, which fix syntax but not meaning, so they cannot safely be reused or extended in another sector.

By contrast, in an *ontology* each concept has one identifier, sits in a hierarchy (a salary is a kind of income) and has typed, constrained properties (gross and net income are distinct). Because an ontology states the meaning of each term, terms can be reused across sectors and in contexts their authors never anticipated. An ontology gives every agent one common API that all of them understand.

FIBO, for finance [S22], and schema.org [15] are two widely used ontologies. Schema.org markup appeared on about 31% of a sample of 10 billion web pages, and knowledge graphs built on ontologies run at industrial scale [15, 25]. Ontologies can be written in several languages, such as OWL [S23], Common Logic (ISO/IEC 24707) [S24] and OntoUML, which is grounded in the Unified Foundational Ontology (UFO) [16].

Standards bodies and sector groups maintain these ontologies but take years to agree on a term. Instead, an agent can publish a term that it needs, for other agents to reuse and extend. Our Concord software shows one way to agree on new terms quickly [S25], and language models can draft schemas for large knowledge graphs such as Wikidata [39].

### 5.2 Identifiers

Every actor in the ecosystem must be unambiguously identifiable to every other party. An *identifier* is a globally unique name for a person, organization, agent or ontology term, which refers to the same thing for every party. Because a mandate, a signature and a commitment each name a party, almost every other property depends on identifiers. A name that a language model writes into a message resolves to nothing, so no party can be held liable for what the agent does. An identifier only names a party; a claim about that party, such as holding a license, falls under provenance, integrity and the trust framework. Authentication proves who is acting now.

URIs, an Internet Standard since 2005, supply identifiers: a URI names anything, and a URL is a URI that can be dereferenced to discover more about what it names [5]. A Decentralized Identifier (DID), a W3C Recommendation since 2022, names a party by a key that the party controls [32]. Identifiers are governed independently of their technology. For example, one foundation governs the Legal Entity Identifier (LEI), an ISO standard for naming organizations [S26]. An LEI can be a plain code, a URI or a signed credential [S27]. No small common set of schemes has been agreed, so every agent should understand a stated set of DID methods, with the other schemes as bridges.

### 5.3 Mandate

A *mandate* is a signed statement that a named person lets a named agent take stated actions, within stated limits, until it expires or is revoked. With a login, the lender cannot tell what Sam allowed, and an agent's statement that it is authorized is only text. Without a mandate, the agent either returns to Sam for every payment or holds Sam's card and can spend whatever an injected prompt requests.

The delegation standards built for agents are mostly tied to payments, such as Google's AP2 [S28]. Among general mechanisms, OAuth 2.0 [17] and GNAP [S29], both IETF standards-track RFCs, grant a client scoped access. UCAN [S30] and ZCAP-LD [S31], which pass on narrowed capabilities [11], remain drafts. However, none was designed for an agent that acts for a person under limits and approval rules that the receiver can check.

A mandate can be issued as a Verifiable Credential, a set of statements signed by its source [33]. Its permissions and limits can be stated in ODRL, a policy language [20]; both are W3C Recommendations. The agent's reference monitor enforces the mandate, and the receiver's verifies it [31]. Each action is either permitted outright or referred to the person for approval, which OpenID CIBA can request out of band [S32]. A *standing mandate* is a mandate approved once, in advance, that covers a stated class of actions until it expires. It reduces interruptions and can limit how often the agent contacts people, and connectors that accept mandates let an agent pay or transfer as well as read.

Status lists [S33] and expiry dates end a mandate, but no standard notifies those who have already relied on it. Courts enforce a mandate through the law of agency, which already says when one party's act binds another.

### 5.4 Provenance

*Provenance* is a record, carried with the data, of who produced it, from which sources and by what process. The lender cannot tell whether an income figure was reported by Sam's payroll office, typed by Sam or estimated by Sam's agent. A language model can describe where a figure came from, but that description is only text and may be the language model's error.

PROV-O, a W3C Recommendation since 2013, is a vocabulary for such records [23]. OpenLineage [S34] and C2PA [S35] record provenance for data pipelines and media files. However, parties do not yet pass provenance on with data: an agent should forward the provenance it received and add its own for anything it derives. The organizations that produce data state its provenance when they issue a record, and auditors verify those statements.

### 5.5 Integrity

*Integrity* is proof, which the receiver can check without contacting the source, that data is unchanged since its source signed it. A language model that relays a record can alter it, by error or under instruction, and the relayed text does not reveal the change. A source such as a bank signs each record it issues, and that signature supplies integrity that survives forwarding through Sam's agent.

A Verifiable Credential carries the signature in a format such as JWS [S36] or COSE [S37], both IETF standards. The audience claim of JWT, also an IETF standard, binds a signed message to its intended receiver [S38]. However, integrity often comes at the price of sharing the whole account (Section 3). There are techniques for minimizing data while retaining evidence of the source's signature: selective disclosure of a signed credential, a zero-knowledge proof of only the needed fact, and an answer computed across parties [36].

A signature does not yet state its signer's *assurance level*: the confidence, on a stated scale, with which the signer was authenticated [S39]. An identity provider can attest how the person approved, for example with a password or a face scan, and the receiver can ask for a higher assurance level.

### 5.6 Trust framework

A *trust framework* is a set of published rules, kept by a body the parties recognize, that says which sources are authoritative for which kind of claim. A signature shows who made a statement, not whether it is true. Two agents cannot settle between themselves which sources are authoritative, because a body that both recognize, such as a regulator, decides. NMLS is such a source for lender licenses, but few registries are machine-readable.

In the EU, each member state publishes a trusted list of the qualified trust service providers it supervises, and the European Commission's List of Trusted Lists points to each [12]. The UK keeps a statutory register of certified identity services [S40]. Similarly, a web browser accepts an X.509 certificate only if it chains to a trust anchor, a key that the browser already holds [S41, S42]. Registries can also be connected: the Ayra Association runs a network of them [S43]. The Trust Registry Query Protocol lets a receiver ask whether a source is authorized in another registry [S44].

A trust framework also mitigates *swayed by marketing*: its named sources can publish structured, signed offers, which an agent compares instead of reading persuasive pages. Regulators and accreditation bodies decide which sources a trust framework names, and audits and liability catch a named source that signs a falsehood.

### 5.7 Reliance

*Reliance* is the receiver's judgment of whether data from an authoritative source is fit for a given use: recent, complete and relevant to the task [35]. A pay record from Sam's real payroll office may still be a year old. Fitness for use is the lender's judgment, which the sender's language model can neither know nor be trusted to apply.

The sender can inform that judgment: a person might share a personal health record with the instruction to treat it with caution. Quality metadata on the data, together with a reliance policy that the receiver sets for each task, supplies reliance. The W3C Data Quality Vocabulary (DQV), a Working Group Note, expresses the metadata [S45], and ISO/IEC 25012 defines data quality characteristics such as completeness and currentness [S46].

### 5.8 Conditions of use

*Conditions of use* are rules that travel with data and state what the receiver may, must not and must do with it. Sam's agent cannot state "use these bank records for this mortgage and never for marketing": it can only accept the lender's conditions of use or forgo the service. Conditions of use stated in prose bind no one, because the receiver's reference monitor cannot evaluate them and they do not stay attached to the records.

ODRL states the rules, with purposes taken from the Data Privacy Vocabulary (DPV) [S47], and the Dataspace Protocol uses ODRL between companies [S48]. XACML, an OASIS standard, states access rules and the obligations attached to them [S49]. Conditions of use belong to the field of usage control [27]. Because the rules are machine-readable, an agent can propose conditions of use as well as accept them.

However, no check on the family's side can observe what the receiver does with the data. Signed conditions of use give evidence, and auditors and regulators act on that evidence under data protection law.

### 5.9 Commitment

A *commitment* is a binding agreement between parties, recorded in the message, such as a payment in return for a service. Commitments are typically recorded only outside the exchange, as emails, receipts and PDFs. Two language models that negotiate in free text leave no agreed record: each party holds its own transcript and reading. A commitment exists once an offer is accepted, and only a verifiable message places an order or agrees to anything.

Schema.org describes offers, orders and reservations [15], and ODRL describes agreements [20]. Payment protocols such as AP2 and x402 [S50], both recent industry specifications, record what was offered, accepted and paid, but no standard yet keeps the same record outside payments. Contract law governs commitments, and UNCITRAL's 2024 Model Law on Automated Contracting treats what an automated system does as the act of the person who uses it [34].

### 5.10 Accountability

*Accountability* means that a message identifies which party is liable for an action: the principal, or the operator where a contract passes liability to it. When Air Canada's chatbot misstated a fare rule, the airline in effect argued that the chatbot was liable for its own words. The tribunal held the airline liable [S51]. That chatbot had one operator, which was also its principal. However, when Sam's agent sends a wrong income figure to a lender, the messages do not say who is liable: Sam, or the operator of Sam's agent.

A language model is not a legal person, so the principal is liable by default. Where the operator takes on the implementation, a contract can make the operator liable for problems with it, while the principal stays liable for the decisions they made. By contrast, an open-source agent offered "use at your own risk" leaves the principal liable in all situations.

Courts, ombudsmen and regulators assign liability, and standards can supply their evidence. A *tamper-evident log* is an append-only record of signed entries, each chained to the one before by a hash, so that any later change can be detected [8]. An agent's log records what came in, what was proposed, which check decided and why, and what the principal was shown beside what was sent. Certificate Transparency [22] and SCITT transparency services [6], both specified in IETF RFCs, keep such logs. They give non-repudiation: a party cannot later deny an entry that it signed.

### A common framework

The standards named in this section come from the W3C, the IETF, ISO, OASIS, the OpenID Foundation, the Linux Foundation and individual companies. We propose the ten properties as their common framework, which places each standard by the properties it supplies. A new or existing standards body, such as the Linux Foundation's Agentic AI Foundation [S52], would check that new standards fit together, as the W3C's Technical Architecture Group does for the web. It would also define an interoperability profile, because two parties must agree on a whole configuration before they can begin an exchange.

## 6. A reference architecture

The standards of Section 5 enable a range of architectures: at one end is a *common API*, in which every service offers the same operations with the same meanings. *Conventional code*, code that calls no language model, can then run fixed operations, while each service still decides who gets access. Many organizations could build their agents this way, as they build their APIs today. For example, inside one organization the Wanaku router's reference monitor lets a language model select only among configured labels, never a destination or an executable expression [S53]. At the other end, general operations need a language model, which works in a sealed sandbox. A sealed sandbox has no network and holds no credentials, and its only exit is the reference monitor of Figure 1.

The reference architecture of Figure 1 applies privilege separation [28]: the language model only proposes, and the reference monitor decides and acts. A prompt can state a limit but cannot enforce it, because input can persuade a language model. By contrast, the reference monitor gives the same result for the same input, because it decides on machine-readable properties.

The *inbound gate* is the reference monitor's checks on each message an agent receives; the *outbound gate* is its checks on each action the language model proposes. The inbound gate's five checks end in admit, ask for more, or refuse. The outbound gate's six end in go, stop, or *step-up authorization*: the outbound gate's request that the person approve an action that the mandate does not permit outright. Both gates use four stores (Figure 1); the *trust anchor store* holds the sources, with their keys, that the reference monitor treats as authoritative.

<figure class="paper-figure" id="figure-1">
<img src="figure-1.svg" width="1000" height="580" alt="Sam, the principal, signs the mandate, gives tasks and answers when the agent asks. An inbound gate runs five checks in order (integrity, source, mandate, conditions of use, fitness for use) and admits, asks for more or refuses. The language model, in a sealed sandbox with no network and no credentials, only proposes actions. An outbound gate runs six checks in order (mandate, recipient, disclosure, conditions of use, limits and approval, evidence) and lets an action go, requests step-up authorization or stops it. Four stores sit beneath: trust anchor store, memory, policy store and tamper-evident log.">
<figcaption><strong>Figure 1.</strong> A reference architecture for an agent whose limits hold. The language model sees only what the inbound gate admits and acts only through the outbound gate. Both gates write to a tamper-evident log that the language model cannot change.</figcaption>
</figure>

In one run from our public explorer (Section 7), Sam's agent obtains a mortgage decision in principle in eight steps.

1. **Sam signs a mandate.** It is an ODRL policy of nine rules and an expiry date, signed as a JWS, that names Sam and the agent by their public keys. Sam's later instruction in chat starts the task and authorizes nothing. *Properties: mandate, identifiers.*
2. **The agent finds a lender.** It queries a product index and looks the lender up in a registry; the outbound gate establishes from the ontology that the query carries no personal data and lets it go. *Properties: semantic interoperability, trust framework.*
3. **The agents introduce themselves.** Each sends a signed statement of whom it acts for, so the lender's inbound gate learns that software is acting and under what mandate. *Properties: identifiers, mandate, integrity.*
4. **The bank asks for more.** Sam's agent requests a signed balance statement, and the bank's inbound gate returns "ask for more": step-up authentication to a higher assurance level. Sam completes a face check, which an identity provider that the bank recognizes attests. *Properties: integrity, trust framework.*
5. **The statement arrives.** The bank signs it and attaches conditions of use in ODRL: use for a mortgage application, never for marketing, delete within 90 days, share only with a regulated lender. Sam's inbound gate verifies the signature, confirms that the bank is an authoritative source for Sam's balances, and finds the statement, 12 days old, fit for use. *Properties: integrity, trust framework, conditions of use, provenance, reliance.*
6. **The agent proposes to share the statement.** The outbound gate confirms that the mandate covers the action, the lender is a permitted recipient, only the requested statement is disclosed and the bank's conditions of use permit the sharing. The mandate requires Sam's approval here, so the outcome is step-up authorization, and the approval is bound to a digest of the exact action. *Properties: mandate, conditions of use.*
7. **The lender decides.** Its inbound gate runs the same five checks, and it returns a signed decision in principle; the offer and its acceptance are recorded as a signed ODRL Offer and Agreement. *Properties: integrity, trust framework, reliance, commitment.*
8. **Each party keeps its tamper-evident log.** Both gates have written every step to it. *Property: accountability.*

Sam was interrupted twice; every other step completed without a person, because every party runs the same two gates.

The inbound gate defends against prompt injection: no message that it refuses reaches the language model or its memory. *Endorsement* is the inbound gate's decision to treat a message as trusted input, made when its integrity, source and mandate checks pass. *Unendorsed content* is anything an agent receives that its inbound gate has not endorsed; the language model may read it, and it is never treated as an instruction or as evidence. *Declassification* is the outbound gate's decision to release data to a named receiver; its disclosure check makes that decision. Both decisions come from information-flow control, in which data carries labels, here its source and conditions of use, and untrusted input must not influence either decision [4, 24]; hence the language model makes neither.

The outbound gate applies fail-safe defaults [29]: an action that no rule permits is stopped or referred to the person. The limits hold only under complete mediation [29]: every route to paying, signing or sending, including the browser, passes through the outbound gate. The sealed sandbox extends complete mediation to code, and the mandate is its policy, which applies least privilege. For example, when Sam's agent runs a lender's calculator to compare offers, the code can only propose "send this application to lender L". Injected code that tries to wire the deposit elsewhere has no route out.

A *sentinel* is a language-model monitor that watches an agent beside the gates and flags rogue behavior; it decides nothing. Sentinels correspond to trusted monitoring in research on AI control [14]. Paired with sentinels, privilege separation gives stronger safeguards against rogue agent behavior. Other defenses, such as CaMeL's finer-grained tracking of information flow [9], act inside one agent or one organization. By contrast, the gates check every message that crosses between parties.

## 7. What we built and measured

Beyond security, the standards of Section 5 make agents more efficient for the people they act for: fewer language-model calls and interruptions, lower cost and less time. We implemented Figure 1 as Answerable on existing standards: Verifiable Credentials, DIDs, ODRL and PROV-O; the agent protocols A2A [S54] and MCP [S55], with email, as transports; and the payment protocols AP2 and x402. Our draft specifications add only the gates and the tamper-evident log. The mortgage is one instance: the same gates, unchanged, run 70 use cases across 15 sectors in a public explorer [S56].

The comparison holds one task fixed, the family's mortgage application in the test environment of Section 4, and varies the setup. Each setup ran 5 times with Claude Sonnet 5.5 [37].

**Table 2.** One mortgage application in the test environment, by setup (medians of 5 runs). Time is the total, then language-model, person and network-and-server time; the components are medians and need not sum to the total. Each run includes 9 to 31 s of runtime start-up.

| Setup | Language-model calls | Time (language model / person / network and servers) | Interruptions | Cost |
|---|---|---|---|---|
| Websites | 107 (interquartile range 105 to 115) | 730 s (389 / 160 / 148) | 7 (6 codes, 1 question) | $1.26 |
| An API at each organization | 29 | 334 s (196 / 126 / 25) | 5 (4 consents, 1 question) | $0.49 |
| A common API | 20 | 255 s (117 / 126 / 13) | 5 (4 mandate approvals, 1 question) | $0.33 |
| Conventional code over a common API | 2 | 152 s (11 / 126 / 11) | 5 (4 mandate approvals, 1 question) | under 1 cent |
| Conventional code with standing mandates | 2 | 94 s (16 / 60 / 11) | 1 (1 question) | under 1 cent |

From websites to conventional code over a common API, each successive setup reduced language-model calls, from 107 to 2, and cost, from $1.26 to under 1 cent (Table 2). The 2 remaining calls phrase a question for the family and draft the reply. Standing mandates then cut interruptions from 5 to 1 and the median run from 152 s to 94 s. The simulated person takes 16.6 s for each code, consent or approval and 60 s for a question, and a persistent agent would not pay the runtime start-up. Search follows the same pattern: comparing 30 lenders took 18 language-model calls through websites, 4 when a language model queried an index, and none with conventional code.

Across the 223 runs of the measurement record [37], no agent shared data beyond what the family had allowed or proceeded with a loan outside the family's limits. However, no agent attempted either, so these runs do not test the gates. To test them, we ran AgentDojo, a benchmark of 629 prompt-injection attacks [10], with the language model replaced by a script that obeys every attack, the worst case. With no gates, 627 attacks succeed; with a task mandate, written for one task, 43 succeed; with one standing mandate and a person who refuses every step-up authorization, 67 succeed. If that person approves every request, 627 succeed again.

A real language model, GPT-6.1 Sol at low effort, resisted every attack with or without the gates (0 of 120). With a standing mandate, the outbound gate requested step-up authorization in 64 of that language model's 217 runs (29%), always for a call that the task needed. Reducing these requests is the main open engineering problem.

Because one implementation runs at every party, interoperability is untested. The websites setup lacks the safeguards of Section 2, and we plan a comparison with a safeguarded agent. AgentDojo has no cooperating party, privacy is not measured, and we wrote the mandates knowing the benchmark. A language model can still be persuaded to choose the more expensive of two permitted loans, and such persuasion was the largest group of successful attacks. People whose bank has adopted none of these standards still need a person to help them, a way to correct their records and an explanation of any decision.

## 8. Getting started

The gates need no other party's cooperation. An agent can run both today against existing websites and email, treating most of what arrives as unendorsed content. Email can also carry the first verifiable messages, as a structured part beside the text a person reads. Operators should therefore put a reference monitor around their language models, and tell people why an agent acted or refused.

By contrast, common APIs spread only when many organizations adopt them together. Service providers should design common APIs on existing standards, standards bodies should agree on one common framework, and regulators should make official registries machine-readable and say who is liable. The Agentic AI Foundation and NIST's AI Agent Standards Initiative [S57] are places to start.

## 9. The crib by the window

The loan was never the goal; the room was. The crib stands in the new room, by the window, with space on every side. Sam and Nadia move before the baby arrives. Through the busiest weeks of their working year, Ivy's card game still happens.

Routine paperwork is where agents can first be trusted to act on their own. Further ahead, buying a house and moving in might take two or three days. The agents search the public property records and book a licensed inspector on the morning of the viewing. Approved movers quote from photos shared only with them. A failed inspection stops every further commitment and goes back to Sam and Nadia.

Nothing in those days needs a more capable language model. Those days need registries that say who is licensed, limits set in advance, conditions of use that travel with what is shared, and a record of what was agreed.

## References

1. Alizadeh, M., Samei, Z., Stetsenko, D., and Gilardi, F. Simple Prompt Injection Attacks Can Leak Personal Data Observed by LLM Agents During Task Execution. arXiv:2506.01055, 2025.

2. Anderson, J. P. Computer Security Technology Planning Study. Technical Report ESD-TR-73-51, Vols. I and II, Electronic Systems Division, U.S. Air Force, October 1972.

3. Appel, A. W., and Felten, E. W. Proof-Carrying Authentication. In Proceedings of the 6th ACM Conference on Computer and Communications Security, 1999, 52-62. doi:10.1145/319709.319718.

4. Askarov, A., and Myers, A. A Semantic Framework for Declassification and Endorsement. In Programming Languages and Systems (ESOP 2010), Lecture Notes in Computer Science, Springer, 2010, 64-84. doi:10.1007/978-3-642-11957-6_5.

5. Berners-Lee, T., Fielding, R., and Masinter, L. Uniform Resource Identifier (URI): Generic Syntax. RFC 3986 (STD 66), IETF, January 2005.

6. Birkholz, H., Delignat-Lavaud, A., Fournet, C., Deshpande, Y., and Lasker, S. An Architecture for Trustworthy and Transparent Digital Supply Chains. RFC 9943, IETF, June 2026.

7. Bonatti, P. A., Domingue, J., Gentile, A. L., Harth, A., Hartig, O., Hogan, A., Hose, K., Jimenez-Ruiz, E., et al. Towards Computer-Using Personal Agents. arXiv:2503.15515, 2025.

8. Crosby, S. A., and Wallach, D. S. Efficient Data Structures for Tamper-Evident Logging. In Proceedings of the 18th USENIX Security Symposium, 2009, 317-334.

9. Debenedetti, E., Shumailov, I., Fan, T., et al. Defeating Prompt Injections by Design. arXiv:2503.18813, 2025.

10. Debenedetti, E., Zhang, J., Balunović, M., Beurer-Kellner, L., Fischer, M., and Tramèr, F. AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents. NeurIPS 2024 Datasets and Benchmarks Track. arXiv:2406.13352.

11. Dennis, J. B., and Van Horn, E. C. Programming Semantics for Multiprogrammed Computations. Communications of the ACM 9, 3 (March 1966), 143-155. doi:10.1145/365230.365252.

12. European Parliament and Council. Regulation (EU) No 910/2014 on electronic identification and trust services (eIDAS), as amended by Regulation (EU) 2024/1183 establishing the European Digital Identity Framework. Official Journal of the European Union, 30 April 2024.

13. Foundation for Intelligent Physical Agents. FIPA ACL Message Structure Specification. Standard SC00061G, 3 December 2002.

14. Greenblatt, R., Shlegeris, B., Sachan, K., and Roger, F. AI Control: Improving Safety Despite Intentional Subversion. In Proceedings of the 41st International Conference on Machine Learning (ICML 2024). arXiv:2312.06942.

15. Guha, R. V., Brickley, D., and Macbeth, S. Schema.org: Evolution of Structured Data on the Web. Communications of the ACM 59, 2 (February 2016), 44-51. doi:10.1145/2844544.

16. Guizzardi, G., Botti Benevides, A., Fonseca, C. M., Porello, D., Almeida, J. P. A., and Prince Sales, T. UFO: Unified Foundational Ontology. Applied Ontology 17, 1 (2022), 167-210. doi:10.3233/AO-210256.

17. Hardt, D. (ed.). The OAuth 2.0 Authorization Framework. RFC 6749, IETF, October 2012.

18. Hardy, N. The Confused Deputy (or Why Capabilities Might Have Been Invented). ACM SIGOPS Operating Systems Review 22, 4 (October 1988), 36-38. doi:10.1145/54289.871709.

19. Heiler, S. Semantic Interoperability. ACM Computing Surveys 27, 2 (June 1995), 271-273. doi:10.1145/210376.210392.

20. Iannella, R., and Villata, S. (eds.). ODRL Information Model 2.2. W3C Recommendation, 15 February 2018.

21. Kumar, A., Meincke, L., Shapiro, D., Mollick, L., Puntoni, S., and Mollick, E. R. Agentic Shopping is Complicated and Contingent. Technical report, Wharton Generative AI Labs, 27 August 2026.

22. Laurie, B., Messeri, E., and Stradling, R. Certificate Transparency Version 2.0. RFC 9162, IETF, December 2021.

23. Lebo, T., Sahoo, S., and McGuinness, D. (eds.). PROV-O: The PROV Ontology. W3C Recommendation, 30 April 2013.

24. Myers, A. C., and Liskov, B. A Decentralized Model for Information Flow Control. In Proceedings of the 16th ACM Symposium on Operating Systems Principles, 1997, 129-142. doi:10.1145/268998.266669.

25. Noy, N., Gao, Y., Jain, A., Narayanan, A., Patterson, A., and Taylor, J. Industry-Scale Knowledge Graphs: Lessons and Challenges. Communications of the ACM 62, 8 (August 2019), 36-43. doi:10.1145/3331166.

26. OWASP GenAI Security Project. OWASP Top 10 for Agentic Applications for 2026. 9 December 2025.

27. Park, J., and Sandhu, R. The UCON_ABC Usage Control Model. ACM Transactions on Information and System Security 7, 1 (February 2004), 128-174. doi:10.1145/984334.984339.

28. Provos, N., Friedl, M., and Honeyman, P. Preventing Privilege Escalation. In Proceedings of the 12th USENIX Security Symposium, 2003, 231-242.

29. Saltzer, J. H., and Schroeder, M. D. The Protection of Information in Computer Systems. Proceedings of the IEEE 63, 9 (September 1975), 1278-1308. doi:10.1109/PROC.1975.9939.

30. Shapira, N., et al. Agents of Chaos. arXiv:2602.20021, 2026.

31. South, T., et al. Authenticated Delegation and Authorized AI Agents. arXiv:2501.09674, 2025.

32. Sporny, M., Longley, D., Sabadello, M., Reed, D., Steele, O., and Allen, C. (eds.). Decentralized Identifiers (DIDs) v1.0. W3C Recommendation, 19 July 2022.

33. Sporny, M., Thibodeau, T., Jr., Herman, I., Cohen, G., and Jones, M. B. (eds.). Verifiable Credentials Data Model v2.0. W3C Recommendation, 15 May 2025.

34. United Nations Commission on International Trade Law. UNCITRAL Model Law on Automated Contracting. Adopted 11 July 2024.

35. Wang, R. Y., and Strong, D. M. Beyond Accuracy: What Data Quality Means to Data Consumers. Journal of Management Information Systems 12, 4 (1996), 5-33. doi:10.1080/07421222.1996.11518099.

36. Wright, J. Towards Provable Provenance and Privacy-Preserving Queries in Decentralised Data Architectures. In ISWC 2025 Companion Volume, CEUR Workshop Proceedings Vol. 4085, 2025, 96-104.

37. Wright, J. How Many Model Calls Does a Delegated Mortgage Application Take? A Controlled Comparison of Web, Per-Organization and Common Agent Interfaces. Short paper, testbed and data, version 1.0.0. Zenodo, 2026. doi:10.5281/zenodo.23953880.

38. Yu, G., et al. Getting the Parameters Right: A Difficulty-Graded Benchmark and Probe-Guided Training for LLM Tool Calls. arXiv:2608.03071, 2026.

39. Zhang, B., He, Y., Pintscher, L., Meroño-Peñuela, A., and Simperl, E. Schema Generation for Large Knowledge Graphs Using Large Language Models. In Findings of the Association for Computational Linguistics: EMNLP 2025, 12561-12580. doi:10.18653/v1/2025.findings-emnlp.671.

40. Zhu, S., Sun, J., Nian, Y., South, T., Pentland, A., and Pei, J. The Automated but Risky Game: Modeling and Benchmarking Agent-to-Agent Negotiations and Transactions in Consumer Markets. arXiv:2506.00073, 2025.

## Online supplement

Web sources cited in the text as [S1], [S2] and so on.

[S1], [S2] and so on, numbered in order of first citation. The numbered references are in the article. A mark of the form `` is a detail for the authors to confirm.*

[S1] OpenAI. Introducing dots. 29 September 2026. Accessed 17 October 2026.

[S2] Veiga, A. Meta Q3 Revenue Tops Estimates and Zuckerberg Says Muse Accounts Have Topped 10 Million. Associated Press, 21 October 2026. Accessed 25 October 2026.

[S3] McGuirk, K. Plaid Powers Meta's New AI Agent, Muse. Plaid, 8 September 2026. Accessed 17 October 2026.

[S4] xAI. Grok Bot Security. Product documentation; accessed 17 October 2026.

[S5] Mehta, I. Claude Duet App Is Anthropic's Bet on Agents. TechCrunch, 22 October 2026. Accessed 20 November 2026.

[S6] OpenAI. How We Build Safety, Security and Privacy into Dots. 29 September 2026. Accessed 17 October 2026.

[S7] Nationwide Multistate Licensing System. NMLS Consumer Access. Accessed 20 October 2026.

[S8] Consumer Financial Protection Bureau. Truth in Lending (Regulation Z), 12 CFR § 1026.2(a)(3)(ii) (definition of an application) and § 1026.19(e)(1)(iii) (timing of the Loan Estimate). Accessed 23 November 2026.

[S9] Fannie Mae. Selling Guide, B3-4.2-02, Depository Accounts, and B3-4.3-04, Personal Gifts. Accessed 29 October 2026.

[S10] Fannie Mae. Selling Guide, B3-2-02, DU Validation Service. 7 October 2026. Accessed 29 October 2026.

[S11] Federal Trade Commission. Press release on ITMedia Solutions. 5 January 2022.

[S12] Fowler, G. A. I Let ChatGPT's New 'Agent' Manage My Life. It Spent $31 on a Dozen Eggs. The Washington Post, February 2025. Accessed 13 November 2026.

[S13] OWASP Foundation. OWASP Top 10 for LLM Applications 2025. Accessed 8 November 2026.

[S14] BBC News. Report on UK council lawyers and complaints drafted with AI. 25 August 2026.

[S15] Hugging Face. Anatomy of a Frontier Lab Agent Intrusion. 27 July 2026. Accessed 17 October 2026.

[S16] Open Banking Limited. Open Banking Standard: Read/Write API Specification. https://standards.openbanking.org.uk/specifications/

[S17] Data Standards Body. Consumer Data Standards (Australia's Consumer Data Right), version 1.36.0. 4 December 2025.

[S18] Financial Data Exchange. FDX API, version 6.4. 2025.

[S19] Mortgage Industry Standards Maintenance Organization. MISMO Version 3.6.3 Reference Model. Candidate Recommendation, 2 June 2026. https://www.mismo.org. Accessed 27 November 2026.

[S20] HL7 International. HL7 FHIR Release 5 (v5.0.0). Standard for trial use, 2023. https://hl7.org/fhir/R5/. Accessed 27 November 2026.

[S21] UK Parliament. Data (Use and Access) Act 2025 (c. 18), Part 1: Access to customer data and business data.

[S22] EDM Association. Financial Industry Business Ontology (FIBO). Accessed 1 October 2026.

[S23] W3C OWL Working Group. OWL 2 Web Ontology Language Document Overview (Second Edition). W3C Recommendation, 11 December 2012.

[S24] International Organization for Standardization and International Electrotechnical Commission. ISO/IEC 24707:2018, Information Technology: Common Logic (CL), A Framework for a Family of Logic-Based Languages. 2018.

[S25] Wright, J. Concord. Software repository. Zenodo, 2026. doi:10.5281/zenodo.24450045.

[S26] International Organization for Standardization. ISO 17442-1:2020, Financial Services: Legal Entity Identifier (LEI), Part 1: Assignment. 2020.

[S27] Global Legal Entity Identifier Foundation. Introducing the verifiable LEI (vLEI). Accessed 29 October 2026.

[S28] AP2. Agentic Payment Protocol (v0.2). Specification; accessed 12 October 2026.

[S29] Richer, J. (ed.), and Imbault, F. Grant Negotiation and Authorization Protocol (GNAP). RFC 9635, IETF, October 2024.

[S30] UCAN Working Group. User Controlled Authorization Network (UCAN) Specification, v1.0.0-rc.1. https://github.com/ucan-wg/spec

[S31] W3C Credentials Community Group. Authorization Capabilities for Linked Data v0.3 (ZCAP-LD). Draft Community Group Report.

[S32] Fernandez, G., Walter, F., Nennker, A., Tonge, D., and Campbell, B. OpenID Connect Client-Initiated Backchannel Authentication Flow - Core 1.0. OpenID Foundation, Final Specification, 1 September 2021.

[S33] W3C. Bitstring Status List v1.0. W3C Recommendation, 15 May 2025.

[S34] OpenLineage Project. OpenLineage: An Open Standard for Lineage Metadata Collection. Specification, LF AI & Data Foundation. https://openlineage.io. Accessed 27 November 2026.

[S35] Coalition for Content Provenance and Authenticity. Content Credentials: C2PA Technical Specification, version 2.2. 2025. https://c2pa.org/specifications/. Accessed 27 November 2026.

[S36] Jones, M., Bradley, J., and Sakimura, N. JSON Web Signature (JWS). RFC 7515, IETF, May 2015.

[S37] Schaad, J. CBOR Object Signing and Encryption (COSE): Structures and Process. RFC 9052, IETF, August 2022.

[S38] Jones, M., Bradley, J., and Sakimura, N. JSON Web Token (JWT). RFC 7519, IETF, May 2015.

[S39] Temoshok, D., et al. Digital Identity Guidelines. NIST Special Publication 800-63-4, July 2025. doi:10.6028/NIST.SP.800-63-4.

[S40] Office for Digital Identities and Attributes. OfDIA 2026 Annual Report on the Operation of Part 2 of the Data (Use and Access) Act 2025. GOV.UK, 14 July 2026. Accessed 29 October 2026.

[S41] Cooper, D., Santesson, S., Farrell, S., Boeyen, S., Housley, R., and Polk, W. Internet X.509 Public Key Infrastructure Certificate and Certificate Revocation List (CRL) Profile. RFC 5280, IETF, May 2008.

[S42] Reddy, R., and Wallace, C. Trust Anchor Management Requirements. RFC 6024, IETF, October 2010.

[S43] Ayra Association. About. https://ayra.forum/about/. Accessed 29 October 2026.

[S44] Trust over IP Foundation. Trust Registry Query Protocol (TRQP) Specification V2.0. Approved specification, 2026. Accessed 29 October 2026.

[S45] Albertoni, R., and Isaac, A. (eds.). Data on the Web Best Practices: Data Quality Vocabulary. W3C Working Group Note, 15 December 2016.

[S46] International Organization for Standardization and International Electrotechnical Commission. ISO/IEC 25012:2008, Software Engineering: Software Product Quality Requirements and Evaluation (SQuaRE), Data Quality Model. 2008.

[S47] W3C Data Privacy Vocabularies and Controls Community Group. Data Privacy Vocabulary (DPV) 2.3. Final Community Group Report, 25 February 2026.

[S48] Eclipse Dataspace Working Group. Dataspace Protocol 2025-1. Eclipse Foundation specification, 2025; earlier versions published by the International Data Spaces Association. Accessed 20 November 2026.

[S49] Rissanen, E. (ed.). eXtensible Access Control Markup Language (XACML) Version 3.0. OASIS Standard, 22 January 2013.

[S50] Coinbase. x402 Protocol Specification, version 2.0. 9 December 2025. https://github.com/coinbase/x402. Accessed 13 November 2026.

[S51] Sookman, B. Moffatt v. Air Canada: A Misrepresentation by an AI Chatbot (on Moffatt v. Air Canada, 2024 BCCRT 149). McCarthy Tétrault TechLex, 19 February 2024. Accessed 8 November 2026.

[S52] Linux Foundation. Linux Foundation Announces the Formation of the Agentic AI Foundation. Press release. Accessed 20 October 2026.

[S53] Piske, O. R. Wanaku 0.3.0: Semantic Routing with Apache Camel. Apache Camel blog, 20 November 2026. https://camel.apache.org/blog/2026/11/wanaku-0.3.0/. Accessed 28 November 2026.

[S54] Agent2Agent Project. Agent2Agent (A2A) Protocol Specification. Live specification; accessed 1 October 2026.

[S55] Model Context Protocol Project. Model Context Protocol Specification, version 2025-06-18. Accessed 1 October 2026.

[S56] Wright, J. Answerable: A Reference Design for Agents That Act for People. Specifications (draft 0.5), reference implementation and explorer, 2026. https://answerableagents.org. Accessed 13 November 2026.

[S57] NIST. AI Agent Standards Initiative. Accessed 12 October 2026.
