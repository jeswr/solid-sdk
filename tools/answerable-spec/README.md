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

## The proofs

The part `lean` writes the decision rules and the published configurations as Lean data into
`docs/specs/agent/formal/lean/Answerable/Generated/`. The statements and proofs beside that folder
are written by hand. To check them, with Lean 4.33.0 on the path:

```sh
bash docs/specs/agent/formal/lean/check.sh
```

The part `proofs` holds [`results.ttl`](../../docs/specs/agent/formal/lean/results.ttl) to those
proofs. Every theorem that a result names has to exist, and each guarantee needs a result for the
architecture and for each published configuration. It writes `Answerable/Results.lean`, with which
the build of the proofs compares the premises and the rules. The words of a result need a reader.

[`lean-toolchain.lock`](lean-toolchain.lock) installs that version from conda-forge on Linux. A
proof is about the model of the specification under the assumptions that it names. It does not
cover the cryptography or the running code.

[`answerable-spec.yml`](../../.github/workflows/answerable-spec.yml) runs the check, the tests and
the proofs on a pull request that changes anything they read.
