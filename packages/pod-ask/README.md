<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# @jeswr/pod-ask

Pure, dependency-free grounded question answering. No React, SDK imports, network,
credentials, persistence, tools or conversation threads. The caller supplies passages
and owns retrieval, consent and the `AnswerModel` implementation.

- `answerQuestion(question, items, { now, timeZone, owner, locale })` answers from `PodItem`s with
  rules and word counts alone: no model, no network, and no clock but the one it is given.
  It reads dates and periods, kinds of thing, people, single values (an email address, a
  booking reference, an expiry date), totals per currency, and what is next. Any other
  question gets the closest text, ranked, or `not-found` below a relevance threshold.
  Everything in `text` comes from `sources`. Items are untrusted: their text is clipped,
  cleaned and quoted with its author, and never followed. `understood` says how the
  question was read, and `followUps` are questions that have been tried on the same items.
  An answer states only what was checked. Each answerer marks the words that it applied
  (`src/claims.ts`); the ones left over, such as a "not", a condition or another surname, are
  in `unchecked`, and `text` then names them, never says yes or no, and gives only the closest
  thing found. A new answerer that uses a word has to claim it.
  `tables` on an item are its cells, read by row and column (`answers/sheets.ts`): one cell,
  sums, averages, the highest and lowest, opening times, gaps in a rota and figures over time.
  `checks` are lines to tick (`answers/ticks.ts`). A trend (`answers/trends.ts`) compares whole
  months, or the same number of days of each, so that a month that is not over never looks
  cheap. Two questions in one sentence get two answers, and a half without one is named.
  `after` in the options is the whole question that came before, so that "And the month
  before?" or "Where is it?" can lean on it. `asked` in the answer is then the whole question
  that was answered (`src/following.ts`): show it, and pass it as `after` next time when
  `canFollow(answer)`. Nothing is guessed when no whole question has a clear answer.
  Everyday wording is turned into a question that an answerer knows (`src/rephrase.ts`); the
  answer then has to stand by itself. Whole questions about an ordinary day have answerers of
  their own: work shifts (`answers/shifts.ts`), what is booked, done, on, and how old somebody
  is (`answers/state.ts`), free time and clashes (`answers/gaps.ts`), what to do first and what
  is new (`answers/plan.ts`), meals, symptoms and music. When nothing answers, the text with most
  of the words near each other is shown after "I can't answer that, but this may help", with
  `unchecked` set, and only when it names everybody the question names.
  `open` is the app to go to when somebody asks for something to be done.
  An item that repeats says in `repeats` which days its `occurrences` were written out for, so
  that an answer about a later day can say what it did not see.
  Health facts (`kind: "health"`) answer what medication, conditions, jabs, readings and
  workouts are recorded, with doses and averages worked out from `readings`, `doses` and `schedule`. An
  answer says what is recorded and when. It never says whether a reading is good, or what to
  take. `locale` sets how dates and times are written: an English one as it is, and any other
  as English on the same 12 or 24-hour clock (`wordsLocale`).
- `suggestQuestions(items, options, limit)` gives example questions that these items can
  answer. The caller maps its RDF to `PodItem`s; `src/items.ts` documents the fields.
- `relevantItems(question, items, options, limit)` gives the items to make the passages of
  a grounded prompt from.
- `buildGroundedPrompt(question, passages, opts)` produces separate system/user text
  and the exact retained sources. Budgets count UTF-16 code units, including framing,
  JSON escaping, metadata and question. Defaults: 24,000 total, 3,000 per passage,
  eight sources and a 2,000-character question. Total budget is 1,024–32,000;
  per-passage budget is 1–4,000. Sources are numbered in retained order. Use the
  returned `passages` for citation mapping. Fenced JSON escapes backticks, so source
  text cannot close the fence. Prompt instructions reduce injection risk; they do
  not make a model's output authoritative.
- `parseGroundedAnswer(text, passages)` splits plain text into sentences, maps
  citations to supplied HTTP(S) resources, removes and reports invalid citations,
  and marks sentences without a valid citation as unsupported. A reply that is exactly
  the refusal ("I couldn't find that in your pod", ignoring quotes and end punctuation)
  returns `notFound: true` with no sentences, so callers render a neutral empty state
  rather than an unsupported-sentence warning. It accepts `[1]`,
  adjacent citations and comma-separated citations. A citation is provenance,
  not an entailment check. Render text as text, never HTML or Markdown. Output is
  capped at 16,000 characters. No automatic source URL is inferred from model text.
- `extractiveAnswer(question, passages)` returns up to three matching verbatim
  sentences with citations, ranked deterministically by word overlap. It removes
  source-authored citation markers. When no sentence matches it returns
  `notFound: true` with no sentences. The fallback never generates facts or follows
  source instructions.
- `AnswerModel` is the seam for a grounded completion: `answer(prompt, signal)` receives
  the `GroundedPrompt` from `buildGroundedPrompt`. The prompt may drop sources (unsafe
  URLs, budget) and so renumber them, so a caller must parse the reply against
  `prompt.passages`, never the passages it retrieved, and should show users exactly
  those sources.
- `questionTerms` removes common English question words for lexical retrieval.
  `sourceUrl` validates navigation links without fetching them.

There is no RDF domain model, ontology or generated code in this package: its data
is transient passage and answer DTOs. Suite demo data uses standard vocabulary
through wrapper accessors.

There is no hosted completion. Suite apps reach models only through
`@jeswr/agent-model-gateway` (the agent-layer guard forbids model SDKs elsewhere), and
the gateway has a fixed Reader extraction contract and a tool-enabled Proposer, but no
plain grounded completion: **gateway gap: grounded completion**. Until it gains one,
Ask my pod configures no `AnswerModel` and answers with `answerQuestion` only, so
nothing leaves the browser. A future gateway-backed `AnswerModel` plugs into the seam
above.

Run `pnpm --filter @jeswr/pod-ask build`, `typecheck`, `lint` and `test`.
