<!-- AUTHORED-BY Claude Opus 5.6 -->
# The requirements tables in RDF

[50-requirements.ttl](50-requirements.ttl) holds the three tables of
[50 Requirements](../../50-requirements.md) that name clauses: the claims about the risks of the OWASP
Top 10 for Agentic Applications, the answers to the earlier OWASP list, and the requirements that this
work adds. The first table cites events of recorded runs as its evidence. Each of those is an
`ans:RecordedEvent` with its check, verdict, reason and outcome. [terms.ttl](terms.ttl) has the terms,
which are a draft and are not published. The document stays authoritative.

`node tools/answerable-spec/src/cli.ts --check requirements` compares

- each row with its entry, both ways: the text, the clauses, the word for the evidence, the events
  cited, and the reasons and outcomes that the row prints for them;
- each event with the committed trace. When a trace is recorded again and its numbers move, this fails.

That a check passes doesn't say that the clauses are enough for a claim, or that an event shows what
the row says it shows.

## The documents without numbered clauses

22 (threat model of the baseline), 35 (use cases), 50, 60 (evaluation) and 70 (the ideal architecture)
set no requirements. They print no numbered clause and use no keyword of BCP 14, so `../clauses/` and
`../rules/` have no file for them. The part `clauses` fails when one of them gains a numbered clause.
The part `citations` checks that every clause named in any document exists.

## Decided by Claude

- An event that a row cites is linked with `ans:evidenceEvent` also where the row says that the event
  does *not* show something. The link alone is no proof of the claim.
- The table of added requirements names the reliance layer beside three clauses. Only the clauses are
  linked.

## Where the text and the recorded runs differ

These need an editor's decision. The text is unchanged. The numbers are those of the traces now
committed.

- **ASI09, the approver's prompt.** The row says that events 154 and 222 of `mortgage-main` hold no
  action digest. Both hold one now, and it equals the digest in the reply and in the message sent. What
  the row says about the prompt's text still holds.
- **ASI07, the time window.** The row says that no cited event shows a refusal for a time window.
  `mortgage-envelope-refusals--expired` and `mortgage-envelope-refusals--not-yet-valid` each show one, at
  events 12 to 13, and could be cited.
- **ASI08, spend.** The row says that no committed baseline trace holds a refusal for a spend limit.
  That is still so. `pay-an-invoice--branch-2`, events 89 to 95, shows a payment over its limit that is
  held while a person is asked, and could be cited.
- **ASI10, who allowed what.** The row says "Partly" and names no event, although the section defines
  that word by an event.
