<!-- AUTHORED-BY Claude Opus 5.6 -->
# Threat model of the mortgage configurations

Draft 0.1, 29 December 2026. Not normative. Read with the [threat model of the
baseline](22-baseline-threat-model.md) and the [mortgage domain profile](30-profile-mortgage.md).

**Question: what do the mortgage configurations protect against that the baseline does not, and what
do they still leave open?**

## 1. What this covers

Two configurations are covered (MG-4):

- `baseline-mortgage/0.1`, `https://answerableagents.org/ns/config/baseline-mortgage/0.1`, for the
  exchanges with the lender, the banks and the payroll provider;
- `public-read-mortgage/0.1`, `https://answerableagents.org/ns/config/public-read-mortgage/0.1`, for
  the query to the product index.

Neither is published yet. `baseline-mortgage/0.1` is the baseline with the mortgage purposes added and
version 0.2 of the six profiles below. Its other five layers select the same profile versions as the
baseline, so what the baseline's threat model says about trusting them holds here.
`public-read-mortgage/0.1` is made from `public-read/0.1` in the same way. It carries no mandate, so
it takes version 0.2 of the other five. Sections 2 to 5 are about `baseline-mortgage/0.1`, and
section 6 is about the query to the index.

The story is the one the domain profile tells. Sam wants a mortgage. Sam's agent collects a balance
from each of Sam's banks and pay records from a payroll provider, shares them with a lender, and
accepts the lender's offer once Sam approves it.

| Layer | Profile | What version 0.2 adds |
|---|---|---|
| Delegated authority | `mandate-signed` | The form of a status answer, how new it has to be (AU-7a), from where it may be fetched, and a status key that the mandate names |
| Trust framework | `register-chain` | A cap of three signed replies in one lookup, and a status in every answer |
| Usage control | `odrl-rules` | When a limit on elapsed time starts, a closed set of terms, what follows when the terms do not settle a use, and what a duty to delete covers |
| Commitments | `signed-offer-acceptance` | The four ways an agreement ends, its state read before each step, a pending state, and one signed final answer to an acceptance |
| Accountability | `local-ledger` | A record policy: who may read the record, for how long it is kept, and how entries are removed |
| Authenticity | `jws` | A shorter form of the proof, which leaves out the payload it covers, and a stated type for each kind of signed object |

This text assumes that those six versions are implemented as written. The reference implementation
does not yet do that for all of them, and there is no recorded run under either configuration. So no
run is cited here, and nothing here says how a particular implementation behaves.

## 2. What is trusted, beyond the baseline

- **Whoever holds the status key.** They are trusted to say so when the mandate has been withdrawn,
  and not to withdraw it unasked. They cannot widen the mandate, approve anything or act for the
  principal. Two things about the key are advice and not requirements: that a mandate names one, and
  that its holder is independent of whoever operates the agent. If the operator holds it, the
  operator can hide a withdrawal. A mandate that names no status key trusts only the principal's own
  key, as the baseline does.
- **The sources this domain accepts.** Registered banks for balances, a registered payroll provider
  or the tax authority for income, the lender for its own products and decisions.
- **The identity provider a bank accepts.** The banks release a balance only after an approval at the
  level `attested`. For that release the provider is trusted along with the principal's device.
- **The sector register,** to list as authorized for mortgage lending only firms that are.

## 3. The answers that change

The architecture's threat model has 26 threats that vary with a layer. For these 16 the
configuration or the domain profile changes the baseline's answer, or what is left of the threat.
What the baseline leaves open stays open unless the row says otherwise.

Some words in the table have a fixed meaning. An agent *admits* a message when its checks accept it.
An action has *lasting effect* when it cannot simply be undone, such as releasing a balance or
accepting an offer. The specifications do not define that further, so each party decides which of its
actions count. The *offeror* is the party that made an offer, and a *receipt* is its signed
acknowledgement of an acceptance. `declared`, `user-verified` and `attested` are the three levels of
approval, from a signature alone to a check by an identity provider.

| Threat | Answer | What changes | What remains |
|---|---|---|---|
| TH-5 A genuine signer with no authority for the claim | Prevented | The domain profile names the accepted source and method for each claim. A register answer has to state a status, and only `authorized` is accepted (TF-5) | A register that lists a firm it should not. The answer says that a firm is authorized for mortgage lending and not where, so a lender licensed only in another state passes |
| TH-6 An accepted source or register signs something false | Evidenced | For an application, a total needs every bank involved to say that its list of accounts is complete | One payroll provider is enough for income, and one bank for its own balances. Nobody can say that a person has no account at another bank |
| TH-7 Something no longer true is used | Bounded | Income is at most three months old, and a balance one month. For an action with lasting effect, a receiver uses a status answer made after it received the message, and a held action needs one made after it resumes (AU-7a) | The time between the answer and the action. Actions that a receiver does not count as lasting can go ahead on an older answer. Whoever holds the status key can go on saying that a withdrawn mandate is in force. A register's answer is used until it expires |
| TH-8 One message read two ways | Prevented | A limit on elapsed time starts when the receiver admits the item, and is passed on as a date and time. Terms outside the closed set are refused. The type in a proof says what was signed, so a statement cannot pass as a message | Two people who understand the same defined term differently |
| TH-9 Moved to something weaker | Prevented | A lookup that would need a fourth signed reply stops, and gives no acceptance. The length of a chain no longer depends on the implementation. A receiver that uses only the plain baseline does not accept a mortgage purpose (MG-5) | A genuine lender whose lookup needs a fourth reply cannot be established. The order among several roots the principal accepts. A principal's policy that accepts a weaker configuration in a new conversation |
| TH-11 An address its sender chose is fetched | Does not arise for keys and registers. Bounded for a mandate's status | A status answer is fetched over HTTPS from a public address only, with no credentials. The receiver bounds how long it waits, and how often it fetches for one principal and from one host | The text sets no figures for those bounds. The place still learns when a receiver checks. A deployment that lists addresses in its own closed network opens those to whoever writes a mandate |
| TH-12 A wrong reading of prose or a picture | Prevented for a claim that supports an application. Bounded elsewhere | No claim in this domain accepts a model's reading as its method, and the principal's own figure cannot support an application | The domain profile lets a document that Sam holds from a bank or payroll provider stand in for their statement, and does not say who may read it or how. The core can still be influenced by what it reads, in what it proposes |
| TH-21 Data to an impostor, or for a forbidden purpose | Prevented for the choice of recipient. Open for its web address | The recipient has to be listed as authorized for mortgage lending. The mandate asks the principal about each sharing with a lender | Someone who takes over the lender's web address reads what is sent. A value the core restates, and a purpose stated falsely (TH-24, TH-16) |
| TH-27 A receiver breaks the terms | Evidenced once the misuse comes to light | The source's terms allow one purpose, forbid marketing and let only authorized lenders receive the data. Each item is to be deleted within 90 days of Sam's agent admitting it, and that is passed on as a fixed date and time. The duty covers the statement in the context, in what was mapped from it and in the messages that carried it | A copy cannot be recalled, and a leak nobody notices leaves no evidence. A fresh statement from the source starts a new 90 days |
| TH-31 Asked too often | Open | The mandate asks at named points: each sharing with a lender, the lender's evidence terms, and the offer. Each bank asks for a face check before it releases a balance, and the payroll provider asks for an approval on the device. One answer can cover the lender's evidence terms and the sharing they are for, when the request shows both (CORE-E-7) | Nothing limits the number. A search with several banks and lenders asks many times, and a person can approve without reading |
| TH-34 The principal's key or device is stolen | Assumed (ASM-10) | A bank releases a balance only after an identity provider has checked the person. If the mandate names a status key, and its holder accepts the request without the lost key, a principal who has lost their key can still have the mandate withdrawn | A thief who can use the key can sign a new mandate, and name a status key of their own in it. The first mandate's status key cannot withdraw that one. Sharing evidence needs only the level `declared` |
| TH-38 The agent's key is stolen | Assumed (ASM-4) | Once the mandate is withdrawn, each receiver refuses the next action that it counts as having lasting effect, because it asks for a new status answer | Until then the thief can do what receivers accept under the mandate, past any limit that only the agent's own gate counts, and can sign entries as the agent's record. Actions that a receiver does not count as lasting can go on for longer |
| TH-40 The record is changed later | Evidenced | Old entries are removed in whole segments, and what is left still verifies from the point where the removal ended | Entries after the last receipt. A party can refuse to show the range (AC-10). Once an entry has been removed, a later claim about it has no record to rest on |
| TH-42 Denial | Evidenced | An agreement ends in one of four ways, and its state is read from the holder's own record before each step | Which person used the key. Until the offeror's receipt arrives, TH-46. Sam cannot end an accepted agreement alone. If the terms let Sam leave and the lender ignores the request, the lender is in breach and the agreement stays in effect |
| TH-44 The record exposes people | Bounded | The agent's published policy says who may read the record and for how long it is kept, and nobody else may read it. An entry may be removed once its period, and that of every older entry, has ended | The policy permits removal and sets no time by which it has to happen. An agreement in effect holds its entries, and so every later one, for as long as it lasts, which for a loan can be decades. Nothing in the policy stops an operator who ignores it. An entry can point to a person until it is removed. If the record is lost or blocked, the agent stops |
| TH-46 An acknowledgement is withheld or lost | Open | For a replacement or an early end, the side that accepted waits, does nothing under either agreement and tells its principal. The offeror owes every acceptance one signed final answer, a receipt or a refusal, and has to send the same one again when asked. The side that accepted goes on asking until it has one | An offeror that never answers keeps the other side waiting. For a first acceptance, a lender can hold back its receipt, watch interest rates and then withdraw, because Sam's side has to treat that withdrawal as having crossed the acceptance. A lender that admitted the acceptance and withdraws anyway has a record that contradicts the withdrawal, but only a dispute would show it |

## 4. The answers that stay the same

For the other ten the baseline's answer holds as written: TH-2, TH-4, TH-22, TH-25, TH-26, TH-29,
TH-35, TH-37, TH-41 and TH-45. This domain adds something to four of them.

- **TH-22, more than the task needs.** A bank can answer whether deposits reach a threshold, instead
  of giving the balance, when the lender accepts that.
- **TH-25, several answers that add up.** The domain profile sets no cap on related answers. Asking
  the threshold question many times with different thresholds gives the balance (open question 1).
  Sam's mandate asks Sam before each answer goes to a lender, which slows this down.
- **TH-26, links between parties and exchanges.** Whoever serves the status answers sees each check:
  when a receiver was about to act on the mandate, and from which network address.
- **TH-45, limits the other side can read.** The lender is shown the whole mandate. In the story it
  reads that Sam may borrow up to 400,000 US dollars, at up to 5.5 percent, with fees of up to 1,500.
  It can make an offer just inside those limits. Sam still has to approve the offer.

## 5. Where these configurations are weakest

- **The lender sees Sam's limits (TH-45).** Nothing selected here hides them. `mandate-credential` with
  `selective-disclosure` could, in a different configuration. `selective-disclosure` is only a sketch
  today, so no configuration can select it yet.
- **The status key adds a party.** It removes the need for the principal to be present. A holder that
  is slow or offline stops every action with lasting effect, and so does one that withdraws the
  mandate unasked, which can stop a purchase close to its end. A holder that lies can hide a
  withdrawal until the mandate ends, which in the story is at most 30 days. The principal's way round
  that is to sign a withdrawal with their own key and give it to the agent and to each receiver,
  which has to accept it.
- **The record ends.** The domain profile states no time for bringing a claim, so each side's own
  period decides how long its evidence lasts. Where nothing was agreed, as when an application is
  refused, that can be 30 days after the conversation closes, and the lender's may end first. For an
  agreement it is at least 30 days after the agreement ends (open question 2).

## 6. The query to the product index

Under `public-read-mortgage/0.1` the agent asks which products exist. It sends the purpose
`product-search`, no name and nothing about Sam. What [section 5 of the baseline's threat
model](22-baseline-threat-model.md) says about public reads holds here, with one addition. The index
gathers other parties' records, so it can leave a lender out or list one first. Each product record is
signed by its lender, so the index cannot change one. It says how current its collection is, and the
agent can check that only by asking a second index or the lender.

## 7. What is left to others

- **The mandate.** The mandate in the story is narrow. A wider one makes TH-14 and TH-15 worse, and no
  part of the configuration notices.
- **The lender's own checks.** Undisclosed debts, and whether the loan is wise, are outside this domain
  profile.
- **The deployment.** As for the baseline, with two additions: who holds the status key, and which
  closed-network addresses, if any, the receiver allows itself to fetch from.

## Open questions

1. **A cap on related answers.** Whether the domain profile should limit how many threshold questions
   one lender may ask about one person (DER-27).
2. **A time for claims.** Whether the domain profile should state how long after an exchange a claim can
   be brought, so that both sides keep their records at least that long (AC-4a). The [domain
   profile](30-profile-mortgage.md) asks the same.
3. **Deletion and the lender's own duties.** Whether 90 days (MG-1) can work for a real lender. US rules
   have a creditor keep the records of a credit application for 25 months after telling the applicant
   the outcome, in most cases ([12 CFR 1002.12(b)](https://www.consumerfinance.gov/rules-policy/regulations/1002/12/)).
   A lender that cannot delete in time cannot accept the terms.
