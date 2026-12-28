<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Mail search

Pure TypeScript; import from `./index`.

```ts
const ast = parseQuery('from:mira@example.org subject:"garden club" -is:unread OR has:attachment');
const canonical = serialiseQuery(ast);
const match = evaluateQuery(ast, {
  from: "Mira Vale <mira@example.org>",
  to: ["noel@example.org"],
  subject: "Garden club",
  body: "Fictional meeting notes",
  folders: ["inbox", "label:garden", "Garden"],
  hasAttachment: false,
  unread: false,
  starred: false,
  dateSent: Date.parse("2026-04-03T12:00:00Z"),
});
const shown = excerpt("A long message with the notes in it", wantedWords(ast));
```

- `parseQuery` never fails. Whatever isn't an operator below, or doesn't fit one, is read as
  words to look for: `re: invoice`, `10:30`, `(draft)`, an open quote.
- Operators, in any case: `from:`, `to:`, `subject:`, `in:<place or label>`, `label:<label>`,
  `has:attachment`, `is:read`, `is:unread`, `is:starred`, `before:YYYY-MM-DD`,
  `after:YYYY-MM-DD`. Dates are UTC days; `before` is strictly earlier and `after` strictly later
  than the start of the day.
- Whitespace ANDs terms. Uppercase `OR` separates AND groups. A leading adjacent `-` leaves out
  what the term finds. Empty input matches everything.
- Words and double-quoted phrases are found anywhere in the sender, a recipient, the subject or
  the whole body, whatever their case or accents (`fold`).
- `asksForPutAway` says whether a search names Trash or Spam; otherwise the caller leaves that mail
  out. `excerpt` gives the text around the first match.
- `hasFilter`, `withFilter`, `dateRange` and `withDateRange` read and change the filters of a typed
  search for the buttons on the search page, leaving the rest as it was typed.
- `evaluateQuery` and `serialiseQuery` throw `SearchQueryError` for a tree or a message summary of
  the wrong shape, which is a fault in the caller and never in what was typed.
- No React, hooks, RDF, fetch, clocks, dependencies or network access. Coverage for every
  TypeScript file here is enforced at 100% in Vitest.
