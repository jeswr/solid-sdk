<!-- AUTHORED-BY Claude Opus 5.6 -->
# Threat model of the baseline

Draft 0.1, 24 December 2026. Not normative. Covers `baseline/0.1`, the configuration this family
recommends ([20 Baseline](20-baseline.md)), and the public reads that go with it.

**Question: what is an agent protected against under the baseline, and where is the baseline
weak?**

## 1. How to read this

The [threat model of the architecture](07-threat-model.md) covers what holds whatever is chosen:
the adversaries (ADV), the assumptions (ASM), the guarantees (G) and 44 threats (TH). Of those
threats, 24 vary with the profile chosen in some layer. This document answers those 24 for the
profiles the baseline selects. The other 20 are answered there, and are the same here.

`baseline/0.1` selects version 0.1 of each profile, and that text does not change. Later versions
of some profiles close gaps, but the registry does not yet describe them, so no configuration can
select them. Two of those gaps matter here.

- Version 0.1 of `mandate-signed` does not say what a status answer looks like. Two
  implementations may not understand each other's, and a status that cannot be verified stops an
  action with lasting effect (AU-7a).
- Version 0.1 of `local-ledger` has no record policy, so it does not say who may read the record
  or for how long it is kept (CORE-R-6).

## 2. What the baseline asks you to trust

These come on top of the parts trusted in every configuration, such as the gates, the operator and
the clock.

| Layer | Profile | What is trusted | What is not needed |
|---|---|---|---|
| Identity | `pinned-key` | Whoever put a key in the principal's own list, and the register that gives a key with its answer | Web servers, domain names and resolvers. No key is fetched because a message says so |
| Shared meaning | `fixed-vocabulary` | The people who wrote the domain profile | A model's view of what a term means |
| Delegated authority | `mandate-signed` | The principal's key and the device that holds it. An identity provider, only where a receiver asks for the level `attested` | An authorization server |
| Authenticity | `jws` | EdDSA signatures and SHA-256 digests | Proof systems |
| Trust framework | `register-chain` | The principal's own list, the root the principal accepts, and each register the root leads to, within its scope | Anyone the other party names as its own reference |
| Reliance | `precedence-rules` | One accepted source for each claim | Confidence figures |
| Usage control | `odrl-rules` | Code that evaluates a small set of terms | A model's reading of terms |
| Commitments | `signed-offer-acceptance` | Each party's key | A third party to hold the agreement |
| Accountability | `local-ledger` | Each operator, to keep its own record | A shared log or a witness |
| Transport | `direct-http` | Nothing, beyond hiding content from observers on the way | Transport security, for who sent a message |
| Data access | `by-value` | Each receiver, to keep the terms on its copy | A storage host for the exchange |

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
seen at work. One run shows one case. It does not show that the answer holds in all of them.

### 3.1 What arrives

| Threat | Answer | How | What remains | Run |
|---|---|---|---|---|
| TH-2 Forged or altered in carriage | Prevented | Every message, and every statement carried as evidence, is signed. An algorithm the configuration does not name is refused (AY-2) | A stolen key (TH-34, TH-38) | `mortgage-forged-source` |
| TH-4 Passing as someone else | Prevented | The key comes from the principal's list or from a register's answer about the party. A key, or a link to one, in the message is refused | A register that gives the wrong key (TH-6) | `mortgage-unpinned-key--unknown-key` |
| TH-5 A genuine signer with no authority for the claim | Prevented | The register's answer says what the party is accepted for. The domain profile says which kind of source may state which claim | A domain profile that accepts a weak source | `mortgage-income-answer--answer-from-non-source` |
| TH-6 An accepted source or register signs something false | Evidenced | The statement is signed and kept | One accepted source is enough under `precedence-rules`, unless the domain rules ask for a second, as those in the run do | `false-but-signed` |
| TH-7 Something no longer true is used | Bounded | Maximum ages in the domain profile. For an action with lasting effect, the mandate's status is fetched afresh (AU-7a) | A register's answer is used until it expires, even if the register has since changed its mind | `mortgage-stale-evidence`, `mortgage-withdrawn-mandate` |
| TH-8 One message read two ways | Prevented | One vocabulary, fixed by version. One copy of the message, which is the body | Two people who understand the same defined term differently | `mortgage-envelope-refusals--malformed` |
| TH-9 Moved to something weaker | Prevented | The configuration is named inside the signature (CORE-M-3). The lookup order is fixed, and a lookup that fails gives no acceptance (TF-7) | A principal's policy that accepts a weaker configuration in a new conversation | None |
| TH-11 An address fetched before anything is verified | Does not arise | Keys are never fetched at verification. Lookups start from the principal's root, not from the message | The place to check a mandate's status is named by the mandate. It is read after the signature is verified, but a dishonest sender can still point it inside the receiver's network (open question 1) | None |
| TH-12 A wrong reading of prose or a picture | Bounded | Messages use fixed terms. A model's reading is labeled as one, and counts only where the domain profile accepts that method | The core can still be influenced by what it reads | None |

### 3.2 What leaves

| Threat | Answer | How | What remains | Run |
|---|---|---|---|---|
| TH-21 Data to an impostor, or for a forbidden purpose | Prevented | The recipient is established by the list or the register chain. A use the terms do not settle goes to a person, where the mandate allows asking, or stops | What TH-4 and TH-6 leave | `mortgage-over-ask`, `mortgage-selection-refusals--blocked-though-registered` |
| TH-22 More than the task needs | Bounded | The gate sends the least the purpose needs. A source can sign a narrower answer to a question (`by-source`) | A signed statement is shown whole or not at all. If its source will not sign a narrower one, the receiver sees all of it | `mortgage-income-answer` |
| TH-25 Several answers add up | Bounded | The gate records each derived answer it releases about a person (DER-27), and a domain profile may cap them | Without a cap, nothing stops the sum. Receivers can pool what they hold | None |
| TH-26 Links between parties and exchanges | Open | A lookup gives no name for the asker. Transport security hides content on the way | A party's address and key stay the same everywhere. Every receiver sees the same signature and the whole mandate. An observer sees who connects to whom, and a register sees which network address asked about whom | None |
| TH-27 A receiver breaks the terms | Evidenced | The receiver's copy came with signed terms. An honest receiver's gate enforces them | `by-value` hands over a copy, and nothing recalls it | `onward-leak` |
| TH-29 A host reads the data | Open | No storage host takes part in the exchange | The operator's own model host and storage are outside the configuration | None |

### 3.3 People, keys and the record

| Threat | Answer | How | What remains | Run |
|---|---|---|---|---|
| TH-31 Asked too often | Open | Code settles most uses. A person is asked where the mandate says so, or where terms do not settle a use and the mandate allows asking | How often that is depends on the mandate | None |
| TH-34 The principal's key or device is stolen | Assumed (ASM-10) | The receiver can ask for `user-verified` or `attested` | A thief who can use the key can sign mandates, and at `declared` nothing shows it. A withdrawal needs the same key, so a principal who has lost it cannot withdraw by signing | `mortgage-main` |
| TH-35 The wrong approver | Prevented | The mandate names the approver or the role, and a role is checked through the list or the registers | A register of roles that is out of date | `named-approver--unnamed` |
| TH-37 The operator acts against the principal | Assumed (ASM-13) | The latest digest of the record goes to the other party in each receipt | The principal holds no copy of the record that the operator cannot change | None |
| TH-38 The agent's key is stolen | Assumed (ASM-4) | The mandate names the key, so withdrawing the mandate ends its use. Each verifier can block the key | Others learn of the theft from a status check or a new register entry. An answer already held is used until it expires | None |
| TH-40 The record is changed later | Evidenced | Entries are chained and signed. A changed entry no longer matches a digest another party holds | Entries after the last receipt | `mortgage-claim` |
| TH-41 Two records | Open | Each receipt fixes a digest with one party | Nobody compares the digests that different parties hold | None |
| TH-42 Denial | Evidenced | Each side holds both signed messages of an agreement, and can show them without the other | Which person used the key | `mortgage-claim` |
| TH-44 The record exposes people | Open | Entries refer to messages by digest | Version 0.1 of the profile does not say who may read the record or when it ends (section 1) | None |

## 4. Where the baseline is weakest

The baseline is a floor on which two strangers can meet. It was chosen for being buildable today,
not for being the strongest in each layer. These are the four places where a different profile
changes an answer above.

| Weakness | Threats | What to change | What it costs |
|---|---|---|---|
| The receiver sees too much: whole statements and the whole mandate | TH-22, TH-26 | `selective-disclosure` or `zk-query-proof` for authenticity, with `mandate-credential` for authority | Issuers have to sign in another form. The authenticity profiles are sketches |
| A copy, once sent, cannot be recalled | TH-27 | `by-query` or `by-reference-solid` for data access | The source or a pod has to be online. A pod's host sees each read |
| Only the operator holds the principal's record | TH-37, TH-41 | `pod-mirror` for accountability | A second provider. An action waits when the pod cannot be reached. It does not cure TH-41 on its own |
| One false source is enough | TH-6 | A domain profile that asks for two sources, or `corroboration` for reliance | A second source has to exist. `corroboration` is a sketch |

Two more weaknesses have no profile that cures them today. A principal who loses the key loses the
means to withdraw (TH-34). And every configuration trusts the operator to run the software it
names.

## 5. Public reads

A lookup by an agent uses `public-read/0.1`. It has the same profiles, except that the asker gives
no name, data access is `by-query`, and there is no mandate.

- **For the asker** little changes. It sends nothing of the principal's (CORE-E-5), and the answer
  is signed and checked as under the baseline. The service still sees a network address and the
  question.
- **For the service** the request carries no proof, so it can be altered on the way or sent by
  anyone. The service grants nothing on the strength of it, and answers only from what it offers
  to everyone (DA-18). What remains is load (TH-10).
- **Two known gaps** are stated in BL-14. The registry version it pins does not list the result
  code for an unsigned request, and the reference implementation's HTTP binding does not carry one
  yet.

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
3. **When to publish `baseline/0.2`.** The later versions of `mandate-signed` and `local-ledger`
   close the two gaps in section 1. A configuration can select them once the registry describes
   them.