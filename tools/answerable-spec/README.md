<!-- AUTHORED-BY Claude Opus 5.6 -->
# Answerable specification tool

Keeps the [Answerable specifications](../../docs/specs/agent/00-overview.md) in agreement with
their [description in RDF](../../docs/specs/agent/formal/). It generates tables, figures and Lean
data from the RDF, and checks that the sentences of the documents say what the RDF says. The
documents remain authoritative: where the two disagree, the difference is a finding.

From the root of the repository, with Node 24:

```sh
pnpm install
pnpm --filter '@jeswr/answerable-spec^...' build
pnpm --filter @jeswr/answerable-spec check    # changes nothing, fails on any difference
pnpm --filter @jeswr/answerable-spec write    # writes what is generated
```

Both take the names of parts, to run only those: `node tools/answerable-spec/src/cli.ts --check terms`.

## Adding a part

Each file in `src/parts/` is a part. It needs no registration: its default export is a
[`Part`](src/model.ts), whose `run` reads through the context and returns

- `findings`, each of which fails the check;
- `files`, complete generated files, and `owns`, the folders that hold nothing else;
- `blocks`, text for a place in a Markdown file;
- `notes`, which are printed and never fail: counts, and known differences.

A part writes nothing itself. Put its code in a folder of its own (`src/<area>/`) and keep the
file in `src/parts/` short.

A block stands between two marker comments, each on its own line. [`src/blocks.ts`](src/blocks.ts)
has their exact form. Add the markers around today's text by hand. The first generation has to
give that text byte for byte.

```md
<!-- generated:threats-b1 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Id | Threat | ... |
<!-- /generated:threats-b1 -->
```

## The graphs

`context.data` is the union of every `.ttl` under `docs/specs/agent/formal/` and the published
vocabularies `answerable`, `answerable-registries` and `answerable-profiles`. The part
[`terms`](src/parts/terms.ts) checks that every `ans:` term and every address under
`https://answerableagents.org/ns/` that a graph uses is described in one of them, and applies every
`*.shacl.ttl` in a folder under `formal/`.

Terms that several areas share are declared in [`formal/terms.ttl`](../../docs/specs/agent/formal/terms.ttl).
An area declares its own terms in its own folder.

## The check rules

A clause that says which verdict or reason a check gives has that part as an `ans:CheckRule` in
`formal/rules/<document>.ttl`, written by hand, and links to it with `ans:formalisedBy`. A condition
that needs facts a trace does not carry stands in the rule's comment. The part
[`rules`](src/parts/rules.ts) refuses a rule that no clause links to, and a rule that gives a reason
code none of its clauses prints. It lists the codes that stand only in the text.

- **Order.** `ans:orderedCases` means that the first case that applies wins. Use it only for an order
  that a clause gives.
- **Choice.** A default and an allowed alternative are two rules.
- **Record and reply.** A reason that stays in the record is `ans:recordReason`. `ans:replyReason` is
  for what is sent.
- **Two rules at once.** `ans:givesWayTo` stands on the rule that is used only where none of the
  named ones holds. A comment in the other rule isn't enough. The part refuses a circle.
- **No order.** `ans:noOrderWith` stands between two rules that can both hold, where no document says
  which one counts.
- **Review.** A rule with `vs:term_status "testing"` waits for its independent review. The part
  refuses it in every graph but the rules and the clauses. Code that draws or exports a rule calls
  `isTesting` from [`src/rules/testing.ts`](src/rules/testing.ts) and refuses it too.
- **Versions.** Every rule says with `ans:appliesUnder` which text, profile version or configuration
  it holds for, and the part refuses a rule that does not. `ans:coversVersion` and
  `ans:excludesVersion` name published versions, so that a tool can decide them against what a
  configuration selects. When neither decides, the answer is unknown, and never yes.
