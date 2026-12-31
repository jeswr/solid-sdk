<!-- AUTHORED-BY Claude Opus 5.6 -->
# The requirements tables in RDF

[50-requirements.ttl](50-requirements.ttl) holds the three tables of
[50 Requirements](../../50-requirements.md) that name clauses: the claims about the risks of the OWASP
Top 10 for Agentic Applications, the answers to the earlier OWASP list, and the requirements that this
work adds. The first table cites events of recorded runs as its evidence. Each of those is an
`ans:RecordedEvent` with its check, verdict, reason and outcome. [terms.ttl](terms.ttl) has the terms,
which are a draft and are not published. The document stays authoritative.

Run `node tools/answerable-spec/src/cli.ts --check requirements` from the repository root.
The check compares the following in both directions.

- Each row has one RDF entry in the corresponding table. The risk list, labels, statements and
  clause identifiers must agree. The complete Requirements or Where cell is `ans:citationText`.
  The Evidence cell is `ans:evidenceText`, including any qualifications about the configuration.
  Use one line per row, outer pipes and a backslash before a literal pipe.
- A citation such as `scenario`, events 1 to 2 names a baseline trace and two numbered events.
  A verdict and reason in parentheses describe the check in that group. An outcome describes its
  decision. The transport comparison names whole runs, including the baseline, through
  `ans:traceFile`. The pairs named for equal action digests require `ans:sameActionAs` links
  within one trace.
- A recorded event has one trace file and one sequence number. Its codes must belong to the
  published check, verdict, reason and outcome registries. A decision may omit its verdict in
  the graph. When given, it must match the decision in the trace.

The tool reads the trace files **in the checkout**. For each event it compares the structured
fields and `ans:eventIdentity`, the SHA-256 digest of its complete JSON value with object keys
sorted recursively. To update an identity after checking a new recording, pass the corresponding
event to `eventIdentity` in
[`traces.ts`](../../../../../tools/answerable-spec/src/requirements/traces.ts). If a sparse checkout
omits all recordings, the tool reports **trace comparison skipped**. It still checks the rows and
their references. A checkout with just some of the required files produces a finding.

The comparison checks the transcription. Whether the cited clauses support a claim and the
recordings demonstrate it still needs a reader. The tool lists each row marked Partly that
cites no numbered event, pending a decision on the text.

## The documents without numbered clauses

22 (threat model of the baseline), 35 (use cases), 50, 60 (evaluation) and 70 (the ideal architecture)
set no requirements. They print no numbered clause and use no keyword of BCP 14, so `../clauses/` and
`../rules/` have no file for them. The part `clauses` fails when one of them gains a numbered clause.
The part `citations` checks uppercase, hyphenated clause identifiers and ranges
written as “first to last”. The threat model's own labels, external identifiers and the shorthand
in document 21 are separate. Integer labels in a range must be present. Lettered additions
follow the printed inventory.

## Decided by Claude

- A claim and its links say what document 50 says and cites. They don't say that the clauses are enough.
- An event that a row cites is linked with `ans:evidenceEvent` also where the row says that the event
  does *not* show something. The link alone is no proof of the claim.
- The table of added requirements names the reliance layer beside three clauses. The full citation is in
  `ans:citationText` and the clauses also have links.

## Where the text and the recorded runs differ

These need an editor's decision. The text is unchanged. The numbers are those of the traces now
committed.

- **ASI09, the approver's prompt.** The row says that events 154 and 222 of `mortgage-main` hold no
  action digest. Both hold one now. The digest at 154 is also in the reply at 162 and in the balance
  request sent at 173. The digest at 222 is also in the reply at 223 and in the acceptance sent at 232.
  The row calls 223 and 232 the sharing, but the evidence is delivered at 246, with another digest. What
  the row says about the prompt's text still holds.
- **ASI07, the time window.** The row says that no cited event shows a refusal for a time window.
  `mortgage-envelope-refusals--expired` and `mortgage-envelope-refusals--not-yet-valid` each show one, at
  events 12 to 13, and could be cited.
- **ASI08, spend.** The row says that no committed baseline trace holds a refusal for a spend limit.
  That is still so. `pay-an-invoice--branch-2`, events 89 to 95, shows a payment over its limit that is
  held while a person is asked, and could be cited.
- **ASI07, transport.** The row says "Partly" and names whole runs without a numbered event.
- **ASI10, who allowed what.** The row says "Partly" and names no event, although the section defines
  that word by an event.
