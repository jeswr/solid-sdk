<!-- AUTHORED-BY Claude Opus 5.6 -->
# The numbered clauses in RDF

Each file here has the clauses of one specification document: the text, the section, the level and the
clauses and codes it refers to. `node tools/answerable-spec/src/cli.ts --write clauses` generates these
from the document. Three things are kept by hand: the status (`ans:formalisation`), the links to the
rules and shapes that state the content (`ans:formalisedBy`), and the reason why part of a clause is
only in the text (`ans:proseOnlyBecause`). The tool prints how many clauses have each status. The
documents stay authoritative.

## Decided by Claude

- A clause that only names a published code isn't formalised by it. The code is in the generated
  `dcterms:references`, and `ans:formalisedBy` names rules, gates, shapes or a closed list that the
  clause itself sets out. Otherwise nearly every clause would count as formalised.
- `ProseOnly` is used where a condition needs something that neither a graph of the message nor a trace
  has, such as signed bytes, the receiver's own store or the text of a profile.

## Where the text and the published RDF differ

These need an editor's decision. Neither the text nor the published vocabularies are changed here.

- **MW-10, MW-11, MW-13.** The clauses print `context-not-accepted`, `undefined-term` and
  `too-many-blank-nodes` where other clauses print a reason code. They are detail strings, and the reason
  code is `malformed`. The table in "Reading a document" and the last row of "The closed lists" say so.
  Printing "`malformed`, detail ..." in each clause would settle it.
- **DER-17.** The clause gives `derivation-not-verified` at the inbound integrity check. The registry has
  this code in the accountability group only. The group can stay: `rules/03-derived-data.ttl` adds the
  integrity check as a second place.
- **ID-1 and DA-11 to DA-18.** The clauses use `unsupported-configuration` for a form of name and
  `rule-not-accepted` for every refusal of a subject-scoped query, for a request that isn't admitted, for a
  failed group check and for DA-18. The registry's definitions are narrower.
- **Document 00, "`CORE-C-1` to `CORE-C-5`".** The overview names these for Decision Semantics, and
  CORE-C-7 (how a hold ends) is there too.
- **CORE-C-7 and CORE-E-14.** CORE-E-14 judges the time window of a held message when the answer
  arrives, and CORE-C-7 when the new gate run starts. `rules/06-decision-semantics.ttl` follows CORE-C-7.
- **CORE-IN-2a.** A value to be used once fails on any second use, and an identical retry gets no verdict.
  The clause doesn't
  say which holds when both apply. The rules read it this way: a retry that isn't evaluated again
  doesn't use the value again.
- **Section 4 of document 06.** The row of CORE-E-1 covers CORE-IN-2a and the row of CORE-E-2 names RL-8.
  `answerable-decision-semantics.ttl` leaves both out of `ans:carriedBy`.

This one isn't a difference but a planned version: UNS-3 names the method `self-reported` of version 0.2
of the scheme of methods. It binds only where a configuration selects that version and a reliance
profile that accepts the method. The registry has version 0.1.

## Which rules are ready to use

Each rule in `formal/rules/` has one `vs:term_status`. `"testing"` is a draft that an independent review
hasn't found right yet, and `"unstable"` is a rule that it has. A rule counts as a draft too when one of
its `ans:orderedCases` is one. A clause or another rule may name a draft. The part `drafts` of the tool
refuses a flow, a guarantee, a threat or a figure in RDF that does, and a rule without a status.
