<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# @jeswr/solid-odrl

Build, parse, and evaluate ODRL 2.2 policies for Solid resources and agent interactions.

> Experimental. This is a client-side policy expression and evaluation library; it does not
> enforce policies inside a Solid server.

Phase-1 writers keep emitting `https://w3id.org/jeswr/odrl-delegation#` delegation
terms. Canonical emission is deferred to phase 2 because deployed verifiers pinned
to earlier packages reject it. Policy readers accept `https://jeswr.org/ns/odrl-delegation#`,
legacy and mixed terms; contradictory parent edges are rejected. The published
`https://w3id.org/jeswr/odrl-delegation` profile identifier remains unchanged because
it identifies the protocol opt-in. The A2A adapter uses plain action verbs and has
no dependency on A2A namespace constants.

## Install

```sh
npm install github:jeswr/solid-odrl#main
```

Requires Node.js 24 or newer.

The bundle inlines `@jeswr/fetch-rdf`. Its `jsonld-context-parser` and
`canonicalize` runtime dependencies stay external and are installed by the package manager.

## Minimal usage

```ts
import { evaluate, parsePolicy, policyToTurtle } from "@jeswr/solid-odrl";

const policy = {
  id: "https://alice.example/policies/read",
  type: "Set" as const,
  permissions: [
    {
      type: "permission" as const,
      action: "read",
      target: "https://alice.example/private/notes.ttl",
      assignee: "https://bob.example/profile/card#me",
    },
  ],
};

const turtle = await policyToTurtle(policy);
const parsed = await parsePolicy(turtle);
if (!parsed) throw new Error("No ODRL policy found");
const result = evaluate(parsed, {
  agent: "https://bob.example/profile/card#me",
  action: "read",
  target: "https://alice.example/private/notes.ttl",
});
```

`result.decision` is `"permit"`, `"deny"`, or `"notApplicable"`; it also explains matched
rules, conflicts, and outstanding duties.

For enforcement, treat `"notApplicable"` as a default deny. Duties are advisory unless evaluation
uses `{ requireDuties: true }`; enable it when outstanding duties must block access.
An unreadable time boundary on a matched permission's duty or a policy obligation
denies access even when duties are advisory and the conflict strategy is `perm`.

## Recipient collection membership

Use standard ODRL 2.2 `odrl:isPartOf` (`http://www.w3.org/ns/odrl/2/isPartOf`)
with the `recipient` left operand and a single `odrl:PartyCollection` IRI as the
right operand. The caller supplies trusted membership through
`EvaluateOptions.resolvePartyCollection`; the evaluator never fetches collections.

```ts
import { evaluate, type OdrlPolicy } from "@jeswr/solid-odrl";

const organisation = "https://alice.example/parties/organisation";
const bob = "https://bob.example/profile/card#me";
const policy: OdrlPolicy = {
  id: "https://alice.example/policies/share-with-organisation",
  permissions: [{
    type: "permission",
    action: "distribute",
    constraints: [{
      leftOperand: "recipient",
      operator: "isPartOf",
      rightOperand: organisation,
    }],
  }],
};
const members: ReadonlySet<string> = new Set([bob]);
const result = evaluate(policy, {
  action: "distribute",
  attributes: { recipient: bob },
}, {
  resolvePartyCollection: (iri) => iri === organisation ? members : undefined,
});
// result.decision === "permit"
```

Membership uses exact IRI strings, including non-HTTP absolute IRIs. Non-members,
missing/non-IRI/array recipients, missing resolvers, unknown collections (`undefined`),
and resolver errors leave the constraint unsatisfied. A constrained permission then
does not match; if no other rule matches, the result is `"notApplicable"` (default deny).
A prohibition with a satisfied membership constraint denies under the default
conflict strategy. Unavailable membership evidence is indeterminate: if a
prohibition otherwise could apply, evaluation returns `"deny"` before conflict
resolution, including with `conflict: "perm"`. Only confirmed nonmembership or
another unsatisfied constraint rules out that prohibition. Its action, target,
and assignee must still apply to the request. Indeterminate prohibitions are not
reported as matched rules; the decision reason explains the denial.
Other left operands, array right operands, and literal
datatypes are unsupported for `isPartOf`; policy serializers reject malformed forms.
Collection RDF type declarations are not required inside the policy; the resolver
identifies the referenced PartyCollection and its members.

The resolver option also applies to `matchingPermissions`, the optional fourth
argument of `constraintSatisfied(constraint, request, now, options)`, duty constraints,
`evaluateDelegated`, and `recordEvaluation`. Supply a stable membership snapshot throughout evaluation
and recording. When calling `decisionRecord` or `decisionRecordJsonLd` separately,
pass the same `resolvePartyCollection` in their input so anonymous deciding rules
are attributed correctly. Records preserve the `isPartOf` constraint and collection IRI.

## Missing, malformed and multiple values

A permission or duty is satisfied only by a value the request supplies in a comparable
form. A prohibition that would otherwise apply denies when the request leaves out the value
it tests, or supplies one that cannot be compared: being silent about the purpose does not
escape "prohibited unless the purpose is care". The exception is a matching permission under
`conflict: "perm"`, which wins whether or not the prohibition applies; a delegation chain
has no such exception.

- `gt`, `gteq`, `lt` and `lteq` compare two numbers or two XSD dates or dateTimes. Plain
  text has an order only against plain text, and never for an amount (`count`, `elapsedTime`,
  `delegationDepth`). Durations have none.
- Dates and dateTimes compare as exact instants: every fraction digit counts, offsets are
  applied, and `Z` equals `+00:00`. A date is midnight in its stated zone. The
  evaluation clock is a `Date`, so assert `attributes.dateTime` to evaluate a time below a
  millisecond. A date or dateTime without a zone is unreadable. An unreadable policy boundary leaves the rule undecided, even under `conflict: "perm"`.
- `eq`, `neq` and the ordering operators take exactly one right operand.
- When a request supplies a list, every value must comply for a permission or a duty, and one
  matching value is enough for a prohibition. `isAllOf` asks that every listed right operand
  is among the request's values.
- A prohibition also applies to a requested action that covers the prohibited one: `write`
  includes `append`. A request for `use` names no single operation, so a prohibition on
  `distribute` leaves it alone; ask for the operation itself before performing it.

## Key API

- Express: `policyToRdf`, `policyToTurtle`, `policyToJsonLd`, `serialize`.
  Rule and duty actions accept an ODRL short name or an absolute profile IRI.
  Actions in the standard action table must use their short names, including
  `append` and `control`. The policy writers and the decision-record writers
  (`decisionRecord`, `decisionRecordJsonLd`, and `recordEvaluation`) reject the
  corresponding full IRIs.
  Writers retain profile IRIs verbatim and reject invalid actions with
  `OdrlSerializationError`. Standard evaluation applies only the standard action hierarchy.
- Parse with `parsePolicy` or `policyFromRdf`. By default, readers map standard
  action IRIs to short names and leave out permissions with unrecognized actions.
  What cannot be read never widens a policy. A permission with an unreadable constraint,
  target or assignee is kept but never matches, and an unreadable duty is kept but is never
  fulfilled. An unreadable prohibition (an unrecognized action, or several actions, targets
  or assignees in one rule) or policy-level ODRL term (such as `odrl:inheritFrom`) makes the
  reader return `undefined`: treat that as no permission. A policy-level `odrl:target` or
  `odrl:action` applies to the rules that name none.
  Pass `PolicyReadOptions.allowedActionIris` to admit specific extension actions
  by exact IRI match. For example, with `const options = { allowedActionIris: ["urn:example:pay"] }`,
  call `policyFromRdf(dataset, options)` or `parsePolicy(turtle, undefined, undefined, options)`.
  A term from a vocabulary the reader does not know counts as a limit it cannot read. If your
  code reads and applies such terms itself, name them in `PolicyReadOptions.handledTerms`.
- Evaluate: `evaluate`, `constraintSatisfied`, `matchingPermissions`.
- Delegation: `evaluateDelegated`, `delegationProvenance`.
- Adapters: `requestContextFromA2AIntent` (`undefined` for a verb with no ODRL mapping: do
  not permit it), `requestContextFromWac`.

## Links

- [Source](https://github.com/jeswr/solid-odrl)
- [Issues](https://github.com/jeswr/solid-odrl/issues)
- [ODRL 2.2 Information Model](https://www.w3.org/TR/odrl-model/)
- [Delegation profile](https://github.com/jeswr/solid-odrl/blob/main/docs/delegation-profile.md)

## License

[MIT](./LICENSE) © Jesse Wright

<!-- AUTHORED-BY Codex GPT-6 -->

Explicit target (including duty targets), assignee, assigner and profile identifiers
accept clean absolute HTTP(S) IRIs and syntactically valid RFC 8141 URNs. URN NIDs
contain 2–32 ASCII letters, digits or hyphens, with alphanumeric endpoints; the NSS
is nonempty and uses RFC 8141 syntax (including valid percent escapes). Optional
r/q components and fragments follow that RFC. Identifiers are preserved exactly.
Relative references, blank-node identifiers, other schemes, empty strings, whitespace
and characters requiring `escapeIri` escaping are refused. An invalid explicit value
throws rather than disappearing and widening the policy to a wildcard.
