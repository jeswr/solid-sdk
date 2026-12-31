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
the row says it shows. It also doesn't see

- a change in the words of the evidence column other than its first word, the events, the reason codes
  and the outcomes, such as "fails" for "passes" or a reason named for the wrong event;
- a whole run that a row cites without an event. The tool only checks that its trace exists;
- a run that the RDF doesn't know, named after one that it does: its events count for the earlier run;
- a link `ans:sameActionAs` that was taken out;
- another event with the same number, kind, check, verdict, reason and outcome;
- the traces at all where they weren't checked out. The tool then prints a note;
- a clause identifier whose family of letters no document uses, such as one with a letter missing.

## The documents without numbered clauses

22 (threat model of the baseline), 35 (use cases), 50, 60 (evaluation) and 70 (the ideal architecture)
set no requirements. They print no numbered clause and use no keyword of BCP 14, so `../clauses/` and
`../rules/` have no file for them. The part `clauses` fails when one of them gains a numbered clause.
The part `citations` checks that every clause named in any document exists, for the families of identifiers in use.

## Decided by Claude

- A claim and its links say what document 50 says and cites. They don't say that the clauses are enough.
- An event that a row cites is linked with `ans:evidenceEvent` also where the row says that the event
  does *not* show something. The link alone is no proof of the claim.
- The table of added requirements names the reliance layer beside three clauses. Only the clauses are
  linked.

## Reading the evidence in document 50

- **ASI09, approval.** Follow `ans:sameActionAs` in `mortgage-main` from the prompt to the
  reply to the message sent. Events 154, 162 and 173 cover the balance request. Events 222,
  223 and 232 cover acceptance of the offer. Delivery at 246 carries a different digest.
  The trace shows the prompts but cannot establish how the gate built them.
- **ASI07, the time window.** Events 12 and 13 of `mortgage-envelope-refusals--expired` and
  `mortgage-envelope-refusals--not-yet-valid` show the check and refusal on either side of the window.
- **ASI08, spend.** In `pay-an-invoice--branch-2`, events 94 to 96 show the payment held for
  approval when the amount exceeds a limit.
- **ASI10, the decision record.** Events 222 and 223 of `mortgage-main` show who was asked
  and who replied. Events 229 to 232 show the approval check, decision and acceptance sent.
  Reproducing a verdict also takes the original inputs and rules.
