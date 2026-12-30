<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Shared meaning

Draft 0.5, 13 November 2026. Layer 1 of the paper's seven gaps (semantic interoperability).

Revised 15 December 2026 after the review of 12 December 2026: SM-8 is new and says how a
domain profile's vocabulary is selected. The draft number is unchanged because the
published profile versions are pinned to it.

**Question: do both sides read the terms the same way?**

## What this layer decides

Two agents can exchange a perfectly signed message and still disagree about what it says.
"Income" might be gross or net, monthly or yearly, one person's or a household's. A shared
meaning profile says where the terms in a message are defined, how each side shows which terms
it understands, and what happens when it does not understand one.

This layer is about the content part of a message and the vocabulary used in the terms of
use. It does not decide whether a statement is true or whether its source is accepted.

The same rules cover the vocabularies this family uses to talk about itself: reason codes,
purposes, the actions in terms of use and methods of production (SM-7). Agents agree and
add terms there by the route they use for content. There is no second mechanism.

## What a shared meaning profile must define

- **SM-1. Where terms are defined.** Who publishes the definitions, where, and under what
  change process. Published versions MUST NOT change; a change in meaning is a new version.
- **SM-2. Declaring understanding.** How an agent states which vocabularies and versions it
  implements. Recognizing an identifier is not understanding it: a declaration covers the
  terms whose behavior the agent actually implements.
- **SM-3. Unknown terms.** What a receiver does with a term it does not understand. A term
  that matters to a decision MUST NOT be ignored. The verdict is `indeterminate`
  (`unsupported-term`), which leads to a request for clarification or a refusal.
- **SM-4. Mappings.** How a mapping between two vocabularies is stated: its direction, its
  scope, and what is lost. A mapping MUST NOT silently drop information that matters to a
  decision, and a value that was mapped or converted says so in its provenance.
- **SM-5. Units and qualifiers.** For quantities: unit, currency, period and whose value it
  is MUST be explicit in the data, not assumed from context.
- **SM-6. Who approves new terms.** When terms can be added during an exchange, who approves
  them and how that approval is recorded.
- **SM-7. Control vocabularies.** SM-1 to SM-6 apply to the family's own lists that are open
  to additions: reason codes (CORE-X-2), purposes (UC-11), actions in terms of use (UC-10)
  and methods of production (RL-9). Each list is a SKOS concept scheme (MW-5a). A term is
  added as a concept that is `skos:broader` a concept already in the scheme, with a label
  and a definition, in a scheme whose publisher is known. A profile MUST treat such an
  addition as it treats a new term for content: `fixed-vocabulary` takes it only from a
  version the configuration lists, `registry-lookup` takes it as a signed mapping from an
  accepted publisher, and `negotiated` takes it once the approver each side's mandate
  authorizes has approved it. A receiver that does not know an added term reads it through
  its broader concepts only where the list's own rule says so, and only to refuse, to
  prohibit or to ask. A broader concept never makes an unknown term permit, pass or
  establish anything. A term with several broader concepts is read through all of them,
  and when the receiver cannot establish them all the result is not decided. Otherwise
  SM-3 applies.
- **SM-8. Domain vocabularies.** A scheme that a domain profile adds, such as its purposes
  (UC-11), is a vocabulary with versions of its own. It is fixed the way every vocabulary
  is fixed: by the configuration (CORE-L-16). A configuration under which a domain
  profile's terms are used MUST list one version of each scheme that domain profile adds,
  beside the version of the common scheme those terms are narrower than. Naming a domain
  profile, or holding the file that defines its scheme, selects nothing. A term from a
  scheme version the configuration does not list is outside the configuration, and the
  check that meets it gives `indeterminate` (`unsupported-term`, SM-3). A domain profile
  MUST name the configurations that fix its schemes, or state how one is made from a
  published configuration. A configuration that differs from another only in the
  vocabulary versions it adds is still a different configuration (CORE-L-17).

## Which checks draw on it

Inbound conditions of use (can I read these terms of use) and reliance (is this the quantity I need).
Outbound disclosure (am I sending what was asked for, in the form asked for).

## Profiles

<!-- generated:profiles-13 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `fixed-vocabulary` | Fixed vocabulary | Baseline | Versioned RDF vocabularies | Standard | `https://answerableagents.org/ns/profile/meaning/fixed-vocabulary` |
| `registry-lookup` | Registry lookup | Sketch | A term and mapping registry | This work | `https://answerableagents.org/ns/profile/meaning/registry-lookup` |
| `negotiated` | Negotiated | Sketch | A deliberation platform for standards | Research | `https://answerableagents.org/ns/profile/meaning/negotiated` |
| `plain-language-upgrade` | Plain language, then upgrade | Sketch | | Research | `https://answerableagents.org/ns/profile/meaning/plain-language-upgrade` |
<!-- /generated:profiles-13 -->

### `fixed-vocabulary`

Both sides use vocabularies published by one body, each at a named version, and listed in
the configuration (`ans:vocabulary`, CORE-L-16), so that two agents that name the same
configuration read the same versions. A domain profile names the vocabulary for its claims; the mortgage domain profile
does this for income, balances and offers. A scheme a domain profile adds is read only
when the configuration lists a version of it (SM-8): the baseline configuration lists the
common purposes and no domain's, so the mortgage purposes are read under the mortgage
configurations that the mortgage domain profile names (MG-4, MG-5). Terms of use are written in ODRL with a stated
set of actions and constraints. An agent's description lists the exact versions it
implements. A message that uses a term outside those versions is `indeterminate` at the
check that meets it.

This is the least flexible profile and the most predictable one, which is why it is the
baseline. It works when a sector has a body that can publish a vocabulary, and it puts all
the effort of agreement before the exchange instead of during it.

### `registry-lookup`

Terms and mappings between vocabularies are published in a shared registry. When a receiver
meets a term it does not implement, it looks for a registered mapping to one it does. A
mapping is a signed statement by its publisher and passes the receiver's inbound checks like
any other claim: is this publisher accepted for mappings between these vocabularies. A value
that arrived through a mapping carries that fact in its provenance, and the reliance check
can take it into account.

### `negotiated`

When no shared term exists, the agents propose one. The proposal goes to a deliberation
platform where the bodies and people concerned can comment, and a person with the authority
to do so approves the result. Until then the agents can proceed only on terms that the
approver each side's mandate authorizes has approved for this exchange. The profile fixes
how a proposal is made, how its approval is evidenced, and how the approved term gets a
stable identifier.

This is the route by which a fixed vocabulary grows. It is slow by design: agreeing what a
word means is a human decision.

### `plain-language-upgrade`

The exchange starts as ordinary prose, such as an email between two people or between a
person and an agent. Structured terms are added when both sides can handle them. Under this
profile a message in prose alone can be read and answered, but it MUST NOT be relied on for
anything the receiver's domain profile requires in structured form: prose can ask for a meeting;
it cannot be the evidence of income. Each side advertises the structured vocabularies it
supports, so the next message can use them. What an agent may do with prose, pictures and
its own free text under any profile is in [04 Content that does not fit](04-unstructured-content.md). The baseline document describes how this profile,
with the email transport, lets people start with what they already have.

## Open questions

- The terms of this family itself (the checks, verdicts, reason codes and the other closed
  lists) are now concept schemes (MW-5a), and SM-7 says how terms are added. Their
  governance is not decided: who may publish a new version of a registry scheme, and where.
  Planned on a deliberation platform.
- How much of a domain's meaning can be validated by machine. Structural validation shows a
  message is well formed. It does not show that both sides mean the same thing by it.
