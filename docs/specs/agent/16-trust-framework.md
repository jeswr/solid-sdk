<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Trust framework

Draft 0.5, 13 November 2026. Layer 4 of the paper's seven gaps.

Revised 15 December 2026 after the review of 12 December 2026: `register-chain` fixes its
cap on delegations at three replies and no longer calls it a parameter. That change is
version 0.2 of `register-chain`. Version 0.1 is unchanged: it is the text at the revision
its registry entry pins, and it stays selectable as published (CORE-L-15).

Revised 28 December 2026: TF-5 requires a status in every answer. For `register-chain` that is
part of version 0.2. For the other profiles it holds from their next version. No published
version changes. `register-chain` 0.2 also says that a key in an answer may verify the party's
own statements, and within which limits.

The [trust roots draft](21-trust-roots.md) proposes a revision to the trust anchor store and lookup rules.

**Question: why should I accept this party or source at all?**

## What this layer decides

A signature says which key made a statement. It does not say whether the key's owner is a
real lender, a certified identity provider, or the bank it claims to be. A trust framework
profile says how an agent finds that out: who it asks, in what order, what an answer looks
like, and how far an answer reaches.

The trust anchor store holds the principal's own list with pinned keys, the roots the
principal accepts, and lookup answers until they expire. A person trusts a handful of
people and services directly, each for particular things. For everyone else they rely on
institutions: a business register to say a company exists, a regulator to say it may lend,
a certification scheme to say an identity provider meets a standard. Those institutions are
themselves arranged in chains, and the chains have roots, usually national. So a lookup works
the way a name lookup works in the domain name system: start local, then start at a root and
follow delegations until someone can answer.

An answer is always scoped. "Accepted" on its own means nothing. The answer is "accepted as
a mortgage lender", "accepted as an authority for balances of its own accounts", "accepted
to attest face checks at this level".

## What a trust framework profile must define

- **TF-1. The questions it answers.** The kinds of question that can be asked: is this party
  of this kind; is this source an authority for this kind of claim; is this service accepted
  for this function; is this party accepted to attest derivations under this rule (DER-15).
  For a derived statement the "source" question is asked about the issuer of each input,
  not about whoever worked out the result (DER-18).
- **TF-2. The principal's own list.** How the principal's direct choices are held: each entry
  names a party, its key, what it is accepted for, and until when. An entry can also block
  (CORE-K-3).
- **TF-3. Roots.** Which roots a principal can accept, how a root is named, and how its key
  is obtained. Accepting a root is the principal's decision, or their operator's on their
  behalf with their knowledge.
- **TF-4. Delegation.** How a root or register states that another register answers for a
  kind of party or claim, and the limits on such a delegation. A register answers only
  within what was delegated to it.
- **TF-5. Answers.** What a register's answer contains: the party, its key or keys, what it
  is accepted for, its status, when the answer was made and when it expires. Answers are
  signed and are verified like any other message (CORE-K-2). An answer MUST state the status
  in terms the profile defines, and one status of the profile means accepted. An agent MUST
  NOT read an answer without a status, or with a status the profile does not define, as
  accepted: it does not establish the party, and the check gives `fail` with
  `source-not-authoritative`.
- **TF-6. Path.** That the agent keeps the path of every lookup with the decision it
  supported (CORE-IN-6): each party asked, what it said, how fresh it was.
- **TF-7. Order and conflict.** The order in which sources are consulted, and what happens
  when they disagree or one cannot be reached. An unreachable register gives
  `indeterminate` (`lookup-failed`), never acceptance.
- **TF-8. Governance.** Who runs the framework, how a party gets listed and removed, and
  where a complaint about a listed party goes. Accepting a framework is separate from the
  framework existing.
- **TF-9. What a lookup reveals.** What each register learns from being asked.

## Which checks draw on it

Inbound trust framework and mandate. Outbound recipient. The identity layer uses keys
carried in answers.

## Profiles

<!-- generated:profiles-16 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `register-chain` | Own list, then a chain of registers | Baseline | Modeled on trusted lists, trust framework registers, vLEI chains, federation trust chains | This work | `https://answerableagents.org/ns/profile/trust/register-chain` |
| `pinned-list` | Own list only | Defined | | This work | `https://answerableagents.org/ns/profile/trust/pinned-list` |
| `federation` | Federation membership | Sketch | OpenID Federation 1.0 | Standard | `https://answerableagents.org/ns/profile/trust/federation` |
| `trusted-index` | Trusted index | Defined | SCITT (RFC 9943), DCAT 3 | Standard | `https://answerableagents.org/ns/profile/trust/trusted-index` |
| `reputation` | Reputation | Sketch | | Research | `https://answerableagents.org/ns/profile/trust/reputation` |
<!-- /generated:profiles-16 -->

### `register-chain`

A lookup runs in this order and stops at the first source that answers.

1. **The principal's own list.** If the party is there for this purpose, it is accepted. If
   it is blocked, it is refused. Otherwise go on.
2. **A root the principal accepts.** The agent asks the root which register answers for this
   kind of party or claim. The root's reply is a signed delegation.
3. **The register named.** The agent asks it about the party. The reply is a signed answer
   under TF-5. A register may delegate once more, for instance from a national regulator to
   a sector body. Version 0.2 fixes the cap at three signed replies in one lookup, counted
   from the root's delegation to the answer about the party: the root's delegation, at
   most one further delegation, and the answer. The cap is part of this version and is
   not a parameter: a configuration cannot change it. A lookup that would need a fourth
   reply stops and gives `indeterminate` (`lookup-failed`), never acceptance (TF-7).
   Version 0.1 made the cap a parameter with a default of three and gave the parameter
   no description. A configuration that
   selects version 0.1 is read as the pinned text says, and a configuration takes this
   cap by selecting version 0.2. Version 0.2 has no description in the registry on 15
   December 2026, so no published configuration selects it yet.

Version 0.2 also requires a status in every answer (TF-5). It is `authorized`, `suspended` or
`withdrawn`, and only `authorized` means accepted. An answer with `suspended` or `withdrawn`
gives `fail` with `source-not-authoritative`.

Version 0.2 also says what a key in an answer may verify. It verifies the party's messages. It
also verifies a statement that the party itself issued, under two limits. The answer names the
purpose and the kind of claim as ones the party is accepted for, and the statement arrives in a
message from that same party. The gate still decides whether the source is accepted for the
claim (CORE-IN-4). These limits apply only to a statement that arrives in its issuer's own
message. A statement that another party carries is verified as before: the agent looks its
issuer up, takes the key from the principal's own list or from the answer about that issuer,
and decides whether the issuer is accepted for the kind of claim and the purpose (CORE-IN-4).

Each reply passes the inbound checks. The integrity check verifies it with the sending party's
key, and the trust framework check evaluates it against the delegation above it. The agent
keeps the answer and its path until it expires. Lookups use the public read configuration:
the asker gives no name, and a question about an organization carries no personal data.

Across borders, a root can delegate to another country's root for parties established
there, or a higher root can link national ones. The profile does not assume such a root
exists. It defines how one would be used.

**Example.** Sam's agent wants to send an application to North Bank. Sam's own list has no
entry. The national trust root says lenders are answered by the financial sector register.
That register says North Bank is authorized for mortgage lending, gives its key, and dates
the answer today. Accepted, for mortgage applications only.

**Real-world roots this is modeled on.** Not normative. National trusted lists under eIDAS;
the register of certified services under the UK digital identity and attributes trust
framework; company registers; regulators' registers of authorized firms; the chain from
GLEIF to the issuers of legal entity identifiers and their verifiable form. None of these
answers in the form of TF-5 today. A deployment needs an adapter in front of each, and says
so in its description.

### `pinned-list`

Only step 1 above. Every party the agent deals with is listed by hand with its key and what
it is accepted for. Suitable for closed groups, tests and first contact between two people
who know each other. It does not scale to dealing with strangers, which is the reason for
the baseline.

### `federation`

Parties are members of a federation. Membership is shown by a chain of signed statements
from the party up to the federation's authority, and the federation's rules say what
membership means. This fits sectors that already run a scheme with a rule book. It differs
from `register-chain` in that the party presents its own chain instead of the agent looking
it up, so the register learns nothing about who is asking. Sketch only.

### `trusted-index`

The party is found through an index. An index gathers records that each source has signed,
such as lenders' product records, and keeps each record with its signature. What the agent
trusts the index for is narrow: that it holds what it says it holds, and that it is up to
date. It never trusts the index for the content of a record.

- Each record MUST be signed by its source, and the agent MUST verify it against the source,
  whose acceptance is established by lookup as above. The index's own signature on a record
  adds nothing to the record's truth.
- The index SHOULD give a receipt showing a record is in its append-only log, so that it
  cannot show different sets to different askers unnoticed.
- The index MUST state its coverage (which sources it gathers, out of which register) and
  how it ordered the results. An agent MUST NOT treat the order as advice.
- Each record carries when it was made and for how long it holds. The reliance layer decides
  how old is too old.
- A query to the index carries no personal data. The agent filters on its own side.

### `reputation`

A rating service the principal accepts scores how a party's agents have behaved. A score is
an input to the principal's own rules and never a substitute for a register: a lender with
a high score that is not on the regulator's register is still not a lender. No standard
scheme exists. Sketch only.

## Open questions

- A common answer format (TF-5) that existing registers could publish directly.
- How a principal changes roots, and what happens to decisions made under the old one.
- Whether lookups should be made through a relay, so that a register cannot tell which
  agent is asking about whom.
