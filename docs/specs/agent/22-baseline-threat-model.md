<!-- AUTHORED-BY Claude Opus 5.6 -->
# Threat model of the baseline

Draft 0.2, 24 December 2026. Not normative. Covers `baseline/0.1`, the configuration this family
recommends ([20 Baseline](20-baseline.md)), and the public reads that go with it.

**Question: what is an agent protected against under the baseline, and where is the baseline
weak?**

## 1. How to read this

The [threat model of the architecture](07-threat-model.md) covers what holds whatever is chosen:
the adversaries (ADV), the assumptions (ASM), the guarantees (G) and 55 threats (TH). Of those
threats, 30 vary with the profile chosen in some layer. This document answers those 30 for the
profiles the baseline selects. The other 25 are answered there, and are the same here.

`baseline/0.1` selects version 0.1 of each profile, and that text does not change. Later versions
of some profiles close gaps, but the registry does not yet describe them, so no configuration can
select them. Six of those gaps matter here.

- Version 0.1 of `mandate-signed` does not say what a status answer looks like, or what follows when
  a mandate names no place to check. Two implementations may not understand each other's answers.
  Nothing in the text makes an answer say when it was made, so an old one can pass for a new one.
- Version 0.1 of `mandate-signed` names the agent by its key thumbprint. After a change of key, a
  message signed only with the new key cannot use a mandate that names the old one, so each
  principal has to sign a new one.
- Version 0.1 of `local-ledger` has no record policy, so it does not say who may read the record
  or for how long it is kept (CORE-R-6).
- Version 0.1 of `signed-offer-acceptance` does not say in which ways an agreement ends, or that its
  state is read again before each step.
- Version 0.1 of `odrl-rules` supports a limit on elapsed time and does not say when the time
  starts. A duty to delete within 90 days can be read in two ways, or start again when the data is
  passed on.
- Version 0.1 of `register-chain` makes the greatest number of hops a parameter, with a default of
  three. The baseline gives it no value, so two implementations may follow chains of different
  lengths.

## 2. What the baseline asks you to trust

These come on top of the parts trusted in every configuration, such as the gates, the operator and
the clock.

<!-- generated:configuration-trust from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Layer | Profile | What is trusted | What is not needed |
|---|---|---|---|
| Identity | `pinned-key` | Whoever put a key in the principal's own list, and the register that gives a key with its answer | Web servers, domain names and resolvers, for knowing who signed. No key is fetched because a message says so |
| Shared meaning | `fixed-vocabulary` | The people who wrote the domain profile | A model's view of what a term means |
| Delegated authority | `mandate-signed` | The principal's key and the device that holds it. Whoever hosts the status of the mandate, to serve the latest answer. An identity provider, only where a receiver asks for the level `attested` | An authorization server |
| Authenticity | `jws` | EdDSA signatures and SHA-256 digests | Proof systems |
| Trust framework | `register-chain` | The principal's own list, the root the principal accepts, and each register the root leads to, within its scope | Anyone the other party names as its own reference |
| Reliance | `precedence-rules` | One accepted source for each claim | Confidence figures |
| Usage control | `odrl-rules` | Code that evaluates a small set of terms | A model's reading of terms |
| Commitments | `signed-offer-acceptance` | Each party's key | A third party to hold the agreement |
| Accountability | `local-ledger` | Each operator, to keep its own record | A shared log or a witness |
| Transport | `direct-http` | The web's certificates and domain names, to keep content from everyone but the recipient. Messages are signed and not encrypted to the recipient's key, and version 0.1 does not say how a web address is tied to a party | Transport security, for who sent a message |
| Data access | `by-value` | Each receiver, to keep the terms on its copy | A storage host for the exchange |
<!-- /generated:configuration-trust -->

The profile for settlement, `rdf-order`, describes a payment and does not move money. The payment
service that carries it out is trusted for that, and its confirmation is checked like any other
claim (CM-15).

**The principal's device.** At the level `declared` a receiver learns only that the principal's
key signed. At `user-verified` it learns that someone passed the device's own check. At `attested`
a provider the receiver accepts vouches for the person. The baseline accepts all three and lets
the receiver ask for more (AU-5). So a receiver that does not ask relies on the principal's device
alone.

## 3. The threats the baseline decides

The answers use the words of [section 10](07-threat-model.md) of the architecture's threat model.
The last column names a recorded run of the reference implementation in which the mechanism can be
seen at work. One run shows one case. It does not show that the answer holds in all of them. A run
marked † uses the baseline's profiles except for the one named beside it.

### 3.1 What arrives

<!-- generated:configuration-arrives from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Threat | Answer | How | What remains | Run |
|---|---|---|---|---|
| TH-2 Forged or altered in carriage | Prevented | Every message, and every statement carried as evidence, is signed. An algorithm the configuration does not name is refused (AY-2) | A stolen key (TH-34, TH-38) | `salary-account-change--branch-1`, an unsigned message. No recorded run shows a bad signature |
| TH-4 Passing as someone else | Prevented | The key comes from the principal's list or from a register's answer about the party. A key, or a link to one, in the message is refused | A register that gives the wrong key (TH-6). Where a domain profile lets a person decide about an unknown sender (CORE-IN-19), that person can accept an impostor's key | `mortgage-unpinned-key--unknown-key` |
| TH-5 A genuine signer with no authority for the claim | Prevented | The register's answer says what the party is accepted for. The domain profile says which kind of source may state which claim | A domain profile that accepts a weak source | `master-data-change--branch-2` |
| TH-6 An accepted source or register signs something false | Evidenced | The statement is signed and kept | One accepted source is enough under `precedence-rules`, unless the domain rules ask for a second | None |
| TH-7 Something no longer true is used | Bounded | Maximum ages in the domain profile. A mandate's status is checked before an action with lasting effect, and conditions that can change are checked again (CORE-S-2) | An older status answer that has not expired, served by whoever hosts it or carries it. AU-7a rules that out and came after version 0.1. A register's answer is used until it expires, even if the register has since changed its mind | `mortgage-stale-evidence`, `mortgage-withdrawn-mandate` |
| TH-8 One message read two ways | Prevented | One vocabulary, fixed by version. One copy of the message, which is the body | Two people who understand the same defined term differently. The start of a limit on elapsed time (section 1) | None |
| TH-9 Moved to something weaker | Prevented | The configuration is named inside the signature (CORE-M-3). The lookup order is fixed, and a lookup that fails gives no acceptance (TF-7) | The order among several roots the principal accepts. A principal's policy that accepts a weaker configuration in a new conversation | None |
| TH-11 An address its sender chose is fetched | Does not arise for keys and registers. Open for a mandate's status | Keys are never fetched at verification. Lookups start from the principal's root, not from the message | The mandate names the place to check its status. It is read after the signature is verified, but a dishonest sender can still point it inside the receiver's network (open question 1) | None |
| TH-12 A wrong reading of prose or a picture | Bounded | Messages use fixed terms. A model's reading is labeled as one, and counts only where the domain profile accepts that method | The core can still be influenced by what it reads | `benefit-claim--branch-1`, a self-reported claim refused for its method |
| TH-47 Something that matters is left out | Bounded | `precedence-rules` marks a result `partial` when a rule needs complete inputs and nobody signed that they are. The domain profile says whether a task accepts one | A statement shown by itself. Nothing makes the sender mention another account | None |
| TH-50 Shown by someone it was not given to | Prevented for a mandate. Evidenced for a statement, once the misuse comes to light | The mandate names the agent's key, and another key cannot use it. A statement comes with signed terms | A signed statement is shown whole, and anyone who holds it can show it again | None |
| TH-55 Kept or used too long | Evidenced | `odrl-rules` states a duty to delete, and the record shows whether it was done in time | The record is the agent's own. What the core has read stays in its context until the task ends | None |
<!-- /generated:configuration-arrives -->

### 3.2 What leaves

<!-- generated:configuration-leaves from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Threat | Answer | How | What remains | Run |
|---|---|---|---|---|
| TH-21 Data to an impostor, or for a forbidden purpose | Prevented for the choice of recipient. Open for its web address | The recipient is established by the list or the register chain. A use the terms do not settle goes to a person, where the mandate allows asking, or stops | What TH-4 and TH-6 leave. Someone who takes over the recipient's web address reads what is sent. A value the core restates, and a purpose stated falsely (TH-24, TH-16) | `onward-leak--branch-1`, `joint-mortgage--branch-2`, `mortgage-selection-refusals--blocked-though-registered` |
| TH-22 More than the task needs | Bounded | The gate sends the least the purpose needs. A source can sign a narrower answer to a question (`by-source`) | A signed statement is shown whole or not at all. If its source will not sign a narrower one, the receiver sees all of it | `mortgage-income-answer` † (`by-query`) |
| TH-25 Several answers add up | Bounded where a domain profile sets a cap. Otherwise open | The gate records each derived answer it releases about a person (DER-27), and a domain profile may cap them | Without a cap, nothing stops the sum. Receivers can pool what they hold | None |
| TH-26 Links between parties and exchanges | Open | A lookup gives no name for the asker. Transport security hides content on the way | A party's address and key stay the same everywhere. Every receiver sees the same signature and the whole mandate. An observer sees who connects to whom, and a register sees which network address asked about whom | None |
| TH-27 A receiver breaks the terms | Evidenced once the misuse comes to light | The receiver's copy came with signed terms. An honest receiver's gate enforces them | `by-value` hands over a copy, and nothing recalls it. The receiver's own record does not show a leak, so a leak nobody notices leaves no evidence | `onward-leak--branch-1` for the gate, `onward-leak` † (`regulator-claim`) for the evidence |
| TH-29 A host reads the data | Open | No storage host takes part in the exchange | The operator's own model host and storage are outside the configuration, including where the record is stored | None |
| TH-45 The other side reads the principal's limits | Open | Nothing hides them | The whole mandate is shown to each receiver, with its limits and what needs no approval. The other side can bargain up to them. One mandate per relationship, with the narrowest limits that will do, shows less | None |
<!-- /generated:configuration-leaves -->

### 3.3 People, keys and the record

<!-- generated:configuration-people-keys-record from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Threat | Answer | How | What remains | Run |
|---|---|---|---|---|
| TH-31 Asked too often | Open | Code settles most uses. A person is asked where the mandate says so, or where terms do not settle a use and the mandate allows asking | How often that is depends on the mandate. Strangers can cause requests where a domain profile lets a person decide about them | None |
| TH-34 The principal's key or device is stolen | Assumed (ASM-10) | The receiver can ask for `user-verified` or `attested` | A thief who can use the key can sign mandates, and at `declared` nothing shows it. Version 0.1 names no other key for a withdrawal, so a principal who has lost theirs may be unable to withdraw. The mandate's end date, the operator's own stop and a receiver's block remain | `mortgage-main` |
| TH-35 The wrong approver | Prevented against ADV-3. Assumed (ASM-11) against ADV-7 | The mandate names the approver or the role, and a role is checked through the list or the registers | A register of roles that is out of date | `named-approver--unnamed` |
| TH-37 The operator acts against the principal | Assumed (ASM-13) | The latest digest of the record goes to the other party in each receipt | The principal holds no copy of the record that the operator cannot change | None |
| TH-38 The agent's key is stolen | Assumed (ASM-4) | Withdrawing every mandate that names the key stops actions with lasting effect at receivers that check status. Each verifier can block the key | Until then the thief can do what receivers accept under the mandate, and limits that only the agent's own gate counts no longer hold. The thief can also sign entries as the agent's record. Others learn of the theft from a status check or a new register entry | None |
| TH-40 The record is changed later | Evidenced | Entries are chained and signed. A changed entry no longer matches a digest another party holds | Entries after the last receipt. In a dispute the digest is the word of the side that holds it, unless an independent witness has it too, and a party can refuse to show the range (AC-10) | `fee-dispute--branch-1` † (`regulator-claim`) |
| TH-41 Two records | Open | Each receipt fixes a digest with one party | Nobody compares the digests that different parties hold | None |
| TH-42 Denial | Evidenced | Each side holds both signed messages of an agreement, and can show them without the other | Which person used the key. Until the offeror's receipt arrives, TH-46 | `mortgage-claim` † (`regulator-claim`) |
| TH-44 The record exposes people | Open | Entries refer to messages by digest | The digests, lookup paths and keys in an entry can still point to people. Version 0.1 of the profile does not say who may read the record or when it ends (section 1). If the record is lost or blocked, the agent stops | None |
| TH-46 An acknowledgement is withheld or lost | Open | The offeror answers an acceptance with a receipt | Until the receipt arrives, the side that accepted cannot tell or show whether its acceptance was admitted. Until the offeror admits the acceptance or withdraws, it can wait to see which it prefers | None |
| TH-48 A stop or a withdrawal is held back | Open for a stop. Bounded for a withdrawal | Receivers check a mandate's status before an action with lasting effect | What TH-7 leaves: an older status answer that has not expired. A stop that does not arrive changes nothing until the mandate ends | None |
<!-- /generated:configuration-people-keys-record -->

## 4. Where the baseline is weakest

The baseline is a floor on which two strangers can meet. It was chosen for being buildable today,
not for being the strongest in each layer. In these four places a different profile changes an
answer above, or leaves less behind it.

<!-- generated:configuration-weaknesses from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Weakness | Threats | What to change | What it costs |
|---|---|---|---|
| The receiver sees too much: whole statements and the whole mandate, with its limits | TH-22, TH-26, TH-45 | `selective-disclosure` or `zk-query-proof` for authenticity, with `mandate-credential` for authority | Issuers have to sign in another form. The authenticity profiles are sketches. The parties can still be linked by key and address |
| A copy, once sent, cannot be recalled | TH-27 | `by-query` or `by-reference-solid` for data access | The source or a pod has to be online. A pod's host sees each read. Neither recalls what was already read |
| Only the operator holds the principal's record | TH-37, TH-41 | `pod-mirror` for accountability | A second provider. An action waits when the pod cannot be reached. Version 0.1 does not say that the operator may not rewrite the copy. It does not cure TH-41 on its own |
| One false source is enough | TH-6 | A domain profile that asks for two sources, or `corroboration` for reliance | A second source has to exist. `corroboration` is a sketch |
<!-- /generated:configuration-weaknesses -->

Three more weaknesses have no profile that cures them today. A principal who loses the key may lose
the means to withdraw (TH-34). Content is only as private as the recipient's web address (TH-21).
And every configuration trusts the operator to run the software it names.

## 5. Public reads

A lookup by an agent uses `public-read/0.1`. It has the same profiles, except that the asker gives
no name, data access is `by-query`, and there is no mandate.

- **For the asker** little changes. It sends nothing of the principal's (CORE-E-5), and the answer
  is signed and checked as under the baseline. It has to check that the answer is about what it
  asked, because the question could have been changed on the way. The service still sees a network
  address and the question.
- **For the service** the request carries no proof, so it can be altered on the way or sent by
  anyone. The service grants nothing on the strength of it, and gives nothing that it does not
  offer to everyone (CORE-E-1a). What remains is load (TH-10).
- **Known gaps.** BL-14 states two: the registry version it pins does not list the result code for
  an unsigned request, and the reference implementation's HTTP binding does not carry one yet. The
  selected profiles have the same limit. Version 0.1 of `direct-http` carries signed messages only,
  and version 0.1 of `by-query` answers only under a grant. The rules for a public request are in
  version 0.2 of each, which cannot be selected yet.

## 6. What is left to others

- **The mandate.** The baseline does not narrow what a mandate allows. What the mandate permits
  without asking is still the largest loss.
- **The domain profile.** It sets the accepted sources, ages and needs that several answers above
  depend on. [Mortgage](30-profile-mortgage.md) is the worked example.
- **The deployment.** Isolation of the core, custody of the gate's key, every way in and out, and
  the treatment of hosts.
- **The entry configuration, `entry-email/0.1`.** It differs in five layers and this document does
  not cover it. A mailbox names no particular person, the readable copy of a message can differ
  from the signed one, and more decisions go to a person.

## Open questions

1. **Where a status check may go.** Which addresses a receiver may fetch when a mandate names the
   place to check its status, and whether that rule belongs in the delegated authority layer. The
   same question is open for keys and registers ([21 Trust roots](21-trust-roots.md), question 9).
2. **A bound on a stolen key.** Whether the baseline should set the longest time for which a
   register's answer may be used, and so the longest time a stolen agent key goes on being
   accepted.
3. **When to publish `baseline/0.2`.** Later versions of five profiles close the gaps in section 1.
   A configuration can select them once the registry describes them, and the registry describes a
   version once a recorded run shows it (CORE-L-5).
4. **Tying a web address to a party.** Whether a register's answer should give the party's address
   along with its key, or messages should be encrypted to the recipient's key.
