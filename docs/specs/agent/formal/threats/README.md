<!-- AUTHORED-BY Claude Opus 5.6 -->
# Threat models in RDF

| File | What it holds |
|---|---|
| [threat-model.ttl](threat-model.ttl) | The [threat model of the architecture](../../07-threat-model.md): assets, boundaries, adversaries, assumptions, guarantees and threats |
| [baseline.ttl](baseline.ttl) | The [threat model of the baseline](../../22-baseline-threat-model.md): its answer to each threat that varies with a layer |
| [checks.ttl](checks.ttl) | What each check decides against an adversary, and the guarantees it helps to give (section 7 of the threat model) |
| [threats.shacl.ttl](threats.shacl.ttl) | What every entry has to say |
| [terms.ttl](terms.ttl) | The terms. They are a draft and are not published |

The tables of both documents are generated from these files by the
[specification tool](../../../../../tools/answerable-spec/README.md). To change a row, change the
RDF, run the tool with `--write`, and read the difference in the document. A fact that several
tables show is stated once: that G-1 rests on ASM-1 gives one cell of the table of assumptions and
one of the table of guarantees.

The prose around the tables is written by hand. The tests of the explorer
(`apps/agent-explorer/test/threat-model.test.mjs`) compare its counts and lists with the tables.

## What the documents do not say

Two kinds of link are in the RDF and in no document. Claude chose both, and nobody has reviewed
them yet.

- `ans:holdsWhile` names the assumptions while which a threat is prevented. The documents say
  "while the assumptions hold" and do not list them for each threat.
- `ans:threatens` names the assets that are lost when a threat succeeds. TH-10 and TH-32 have
  none. Availability is not an asset (section 2), and no asset covers harm that the principal does
  on the agent's advice.

## What is checked

- Every clause, assumption, adversary, profile and recorded run that is named exists.
- Every threat has one answer and says what remains. A prevented threat names a clause and its
  assumptions. An assumed one names the assumption that excludes it.
- A configuration's threat model answers each threat that varies with a layer, and no other. It
  says what is trusted for each profile that the configuration selects.
- A threat, an assumption, a clause or a profile that the text on what remains names is also a
  link.

That a check passes says that the entries are complete and agree. It does not say that an answer
is right.
