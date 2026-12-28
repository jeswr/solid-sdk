<!-- AUTHORED-BY Claude Opus 5.6 -->
# Threat model of the mortgage configurations

Draft 0.1, 28 December 2026. Not normative. Read with the [threat model of the
baseline](22-baseline-threat-model.md) and the [mortgage domain profile](30-profile-mortgage.md).

**Question: what do the mortgage configurations protect against that the baseline does not, and what
do they still leave open?**

## 1. What this covers

Two configurations are covered (MG-4):

- `baseline-mortgage/0.1`, `https://answerableagents.org/ns/config/baseline-mortgage/0.1`, for the
  exchanges with the lender, the banks and the payroll provider;
- `public-read-mortgage/0.1`, `https://answerableagents.org/ns/config/public-read-mortgage/0.1`, for
  the query to the product index.

Neither is published yet. Each is its baseline counterpart with the mortgage purposes added and
version 0.2 of five profiles. The other six layers select the same profile versions as the baseline,
so what the baseline's threat model says about trusting them holds here.

| Layer | Profile | What version 0.2 adds |
|---|---|---|
| Delegated authority | `mandate-signed` | The form of a status answer, how new it has to be (AU-7a), and a status key that the mandate names |
| Trust framework | `register-chain` | A cap of three signed replies in one lookup, and a status in every answer |
| Usage control | `odrl-rules` | When a limit on elapsed time starts, a closed set of terms, and what follows when the terms do not settle a use |
| Commitments | `signed-offer-acceptance` | The four ways an agreement ends, its state read before each step, and a pending state |
| Accountability | `local-ledger` | A record policy: who may read the record, for how long it is kept, and how entries are removed |

This text assumes that those five versions are implemented as written. The reference implementation
does not yet do that for all of them, and there is no recorded run under either configuration. So no
run is cited here, and nothing here says how a particular implementation behaves.

## 2. What is trusted, beyond the baseline

- **Whoever holds the status key.** They are trusted to say so when the mandate has been withdrawn.
  They cannot widen the mandate, approve anything or act for the principal. A mandate that names no
  status key trusts only the principal's own key, as the baseline does.
- **The sources this domain accepts.** Registered banks for balances, a registered payroll provider
  or the tax authority for income, the lender for its own products and decisions.
- **The identity provider a bank accepts.** The banks release a balance only after an approval at the
  level `attested`. For that release the provider is trusted along with the principal's device.
- **The sector register,** to list as authorized for mortgage lending only firms that are.

## 3. The answers that change

The architecture's threat model has 26 threats that vary with a layer. For these 16 the
configuration or the domain profile changes the baseline's answer, or what is left of the threat.

| Threat | Answer | What changes | What remains |
|---|---|---|---|
| TH-5 A genuine signer with no authority for the claim | Prevented | The domain profile names the accepted source and method for each claim. A register answer has to state a status, and only `authorized` is accepted (TF-5) | A register that lists a firm it should not |
| TH-6 An accepted source or register signs something false | Evidenced | A total needs every bank involved to say that its list of accounts is complete | One payroll provider is enough for income, and one bank for its own balances. Nobody can say that a person has no account at another bank |
| TH-7 Something no longer true is used | Bounded | Income is at most three months old, and a balance one month. For an action with lasting effect, a receiver uses a status answer made after it received the message (AU-7a) | The time between the answer and the action. Whoever holds the status key can go on saying that a withdrawn mandate is in force. A register's answer is used until it expires |
| TH-8 One message read two ways | Prevented | A limit on elapsed time starts when the receiver admits the item, and is passed on as a date and time. Terms outside the closed set are refused | Two people who understand the same defined term differently |
| TH-9 Moved to something weaker | Prevented | A lookup that would need a fourth signed reply stops, and gives no acceptance. The length of a chain no longer depends on the implementation | A principal's policy that accepts a weaker configuration in a new conversation |
| TH-11 An address its sender chose is fetched | Does not arise for keys and registers. Open for a mandate's status | Nothing in the text limits where the place may be. A receiver now fetches from it for every action with lasting effect, so there are more fetches | A sender can point it inside the receiver's network, or at a server that never answers. An implementation has to limit both |
| TH-12 A wrong reading of prose or a picture | Prevented for evidence in an application. Bounded elsewhere | No claim in this domain accepts a model's reading as its method, and the principal's own figure cannot support an application | The core can still be influenced by what it reads, in what it proposes |
| TH-21 Data to an impostor, or for a forbidden purpose | Prevented for the choice of recipient. Open for its web address | The recipient has to be listed as authorized for mortgage lending. The mandate asks the principal about each sharing with a lender | Someone who takes over the lender's web address reads what is sent |
| TH-27 A receiver breaks the terms | Evidenced once the misuse comes to light | The source's terms allow one purpose, forbid marketing, let only authorized lenders receive the data, and set one date by which every holder deletes it | A copy cannot be recalled, and a leak nobody notices leaves no evidence |
| TH-31 Asked too often | Bounded | The mandate asks at named points: each sharing with a lender, the lender's evidence terms, and the offer | A long search with many lenders asks many times. A person can still approve without reading |
| TH-34 The principal's key or device is stolen | Assumed (ASM-10) | A bank releases a balance only after an identity provider has checked the person. A principal who has lost their key can have the mandate withdrawn through the status key | A thief who can use the key can sign a new mandate, and name a status key of their own in it. Sharing evidence needs only the level `declared` |
| TH-38 The agent's key is stolen | Assumed (ASM-4) | Once the mandate is withdrawn, each receiver refuses the next action with lasting effect, because it asks for a new status answer | The time until someone notices |
| TH-40 The record is changed later | Evidenced | Old entries are removed in whole segments, and what is left still verifies from the point where the removal ended | Entries after the last receipt. An entry whose period has ended is gone, so a later claim about it has no record to rest on |
| TH-42 Denial | Evidenced | An agreement ends in one of four ways, and its state is read from the holder's own record before each step | Which person used the key. Until the offeror's receipt arrives, TH-46 |
| TH-44 The record exposes people | Bounded | The agent's published policy says who may read the record and for how long it is kept. Under it nobody else may read, and each entry is removed at the end of its period | The policy binds the operator, and nothing in it stops an operator who ignores it. An entry can still point to a person until it is removed |
| TH-46 An acknowledgement is withheld or lost | Open | For a replacement or an early end, the side that accepted waits, does nothing under either agreement and tells its principal. The offeror has to send the same receipt again when asked | An offeror that never answers keeps the other side waiting. For a first acceptance, the offeror can still withdraw until it has acknowledged |

## 4. The answers that stay the same

For the other ten the baseline's answer holds as written: TH-2, TH-4, TH-22, TH-25, TH-26, TH-29,
TH-35, TH-37, TH-41 and TH-45. This domain adds something to four of them.

- **TH-22, more than the task needs.** A bank can answer whether deposits reach a threshold, instead
  of giving the balance, when the lender accepts that.
- **TH-25, several answers that add up.** The domain profile sets no cap on related answers. Asking
  the threshold question many times with different thresholds gives the balance (open question 1).
- **TH-26, links between parties and exchanges.** Whoever serves the status answers sees each check:
  when a receiver was about to act on the mandate, and from which network address.
- **TH-45, limits the other side can read.** The lender is shown the whole mandate. In the story it
  reads that Sam may borrow up to 400,000 US dollars, at up to 5.5 percent, with fees of up to 1,500.
  It can make an offer just inside those limits. Sam still has to approve the offer.

## 5. Where these configurations are weakest

- **The lender sees Sam's limits (TH-45).** Nothing selected here hides them. `mandate-credential` with
  `selective-disclosure` could, and both would have to be selected in a different configuration.
- **A sender decides where a receiver fetches a status answer (TH-11).** The text sets no limit.
- **The status key adds a party.** It removes the need for the principal to be present, and a holder
  that is slow or offline stops every action with lasting effect. A holder that lies hides a
  withdrawal until the mandate ends, which in the story is at most 30 days.
- **The record ends.** The domain profile states no time for bringing a claim, so the agent's own
  period decides how long evidence lasts. That period can be as short as 30 days (open question 2).

## 6. The query to the product index

Under `public-read-mortgage/0.1` the agent asks which products exist. It sends the purpose
`product-search`, no name and nothing about Sam. What [section 5 of the baseline's threat
model](22-baseline-threat-model.md) says about public reads holds here, with one addition. The index
gathers other parties' records, so it can leave a lender out or list one first. Each product record is
signed by its lender, so the index cannot change one. It says how current its collection is, and the
agent can show that only by asking a second index or the lender.

## 7. What is left to others

- **The mandate.** The mandate in the story is narrow. A wider one makes TH-15 and TH-31 worse, and no
  part of the configuration notices.
- **The lender's own checks.** Undisclosed debts, and whether the loan is wise, are outside this domain
  profile.
- **The deployment.** As for the baseline, with two additions: who holds the status key, and where the
  receiver allows itself to fetch from.

## Open questions

1. **A cap on related answers.** Whether the domain profile should limit how many threshold questions
   one lender may ask about one person (DER-27).
2. **A time for claims.** Whether the domain profile should state how long after an exchange a claim can
   be brought, so that both sides keep their records at least that long (AC-4a). The [domain
   profile](30-profile-mortgage.md) asks the same.
3. **Where a status answer may be fetched.** Whether `mandate-signed` should require a public HTTPS
   address and bound the fetches, as the [draft on trust roots](21-trust-roots.md) does for keys
   (TA-19).
