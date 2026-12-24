<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# @jeswr/solid-money

Shared, browser-safe finance RDF model extracted from Suite Money. Account, category,
transaction (including standalone Transfer, Payment and CardPayment), balance association,
and currency fields are generated from the ontology and finance-sector compatibility
profile in `codegen/`, using `@jeswr/federation-codegen` and `@jeswr/model-runtime`.
Vocabulary constants come from `@jeswr/suite-vocab`; every existing written IRI is retained.

```ts
import { MoneyDocument, putTransaction, serialiseMoney, parseMoney } from "@jeswr/solid-money";
const document = new MoneyDocument();
putTransaction(document, {
  id: "https://pod.example/money/transactions/2026-10.ttl#one",
  account: "https://pod.example/money/accounts/current.ttl#it",
  amount: "-12.50", currency: "GBP", postingTime: "2026-10-24", description: "Market",
});
const turtle = await serialiseMoney(document);
const back = await parseMoney(turtle, "https://pod.example/money/transactions/2026-10.ttl");
```

Depend on `"@jeswr/solid-money": "workspace:*"`. `MoneyDocument` exposes `accounts()`,
`balances()`, `transactions()` and `categories()`. `putAccount`, `putBalance`,
`putTransaction`, `putCategories` and `createTransfer` validate domain policy before writes.

`transactions()` is strict: one transaction subject that cannot be read (a required field
is missing or invalid, for example a subject another application wrote in its own form)
throws for the whole document, so a total over its result never misses a stored record.
`listTransactions()` reads the same document leniently and returns
`{ items, skipped }`: `items` holds every readable transaction, in the order and form
`transactions()` gives for a clean document, and `skipped` holds one `{ id, reason }` per
subject left out, where `reason` is the message the strict read throws for it (such as
"Incomplete money RDF record"). Use it where one bad subject must not hide a month.
A skipped subject may be a real transaction, so its amount is missing from any sum over
`items`: show the person that records were skipped. A skipped `id` is the stored subject
(an IRI or a blank node label) and is not validated, unlike every other ID the model
returns, so never use it as a link. Skipped subjects stay in the dataset and survive
writes of other records. `accounts()`, `balances()` and `categories()` have no lenient
form.

`putMoney(document, ownerId, money)` is the low-level amount-node writer shared with Suite
budget assignments. It validates the owner IRI, the decimal amount and the three-letter
currency before writing, isolates shared/self-referencing amount nodes and returns their RDF
term; the caller validates the rest of its record and links that term through `amountNode`.

### Split payments

A payment for several things stays one transaction with its full amount. Its parts hang off
it by `schema:hasPart`, each a blank `fin:MonetaryAmount` with a value, a currency and a
`pm:category`. No part is typed as a transaction, so a reader that doesn't know about parts
sees one payment with the right total.

- `parts` (`{ amount, category? }[]`, largest first) is there only when the stored parts can
  be used: at least two, none zero, all in the payment's currency and with its sign, adding
  up to its amount exactly, on a payment without a category of its own. `putTransaction`
  refuses any others.
- Otherwise the record has `brokenParts`, the ones that could be read. Count such a payment
  by its own amount and category, never by these. Saving it with `brokenParts` still set
  leaves the stored parts alone; saving it with `parts`, or with neither, replaces or
  removes them. Copying it to another document is refused, as the parts would be lost.
- A payment saved without `parts` or `brokenParts` loses its stored parts. Unchanged parts
  keep their nodes, with whatever else was said about them. Anything else linked by
  `schema:hasPart` that is not a monetary amount is ignored and kept.
- `refileParts(document, id, from, to)` files the parts under one category under another,
  or under none, for merging and deleting categories.

### Closed accounts

`closeAccount(document, id, day)` adds the class `fin:ClosedFinancialAccount` and the day as
`schema:endDate`; `reopenAccount(document, id)` takes both away. `accounts()` then gives
`closed: true` and `closedOn`. The class is what closes an account: a date that can't be read
leaves it closed without one, and a date alone doesn't close it. `putAccount` changes only
the name.

### Income

`Category.income` says whether money filed there is income, stored as `fin:categoryConcept`
with `fin:class-income` or `fin:class-expense`. It is absent when the file says neither or
both, and the reader then decides (Suite Money goes by the parent, then by the name
"Income"). `putCategories` keeps the stored fact when `income` is left out, and always keeps
concepts of other kinds.

Pod data is untrusted. Every resource IRI the snapshots return (record IDs, accounts,
categories, links and a balance's `account`) is a safe http(s) IRI: a `javascript:`,
`data:`, `file:` or `urn:` value never projects, and the writers refuse one. An http(s)
IRI with userinfo (`https://user:secret@host/x`) is not refused: it projects and can be
written, so never display one or use it as a link without your own check.
`MoneyNode` preserves the public partial-edit API using generated property descriptors;
it implements only the representation gaps below locally. `addAmounts`, `runningBalance`,
`latestBalance`, category-tree validation, month routing and statement value parsers are
pure shared helpers. Fetch, storage preconditions, statement imports, React and UI remain
in `apps/suite`; the package has no network I/O.

Build/parse of generated fields delegates to `entities.*`; writes upsert just their
manifest-declared predicates, preserving other subjects, types and unknown data. Partial
setters invoke the generated descriptors on an outgoing-subject Store before applying the
patch, so appending a shard does not scan all its records or exhaust the runtime migration
budget. This profile has no generated aliases or composite links. Namespace migration is
the existing vocabulary-only operation (preserving IDs, literals and graph identities).
Serialization retains the existing `@jeswr/rdf-serialize`/`n3.Writer` document boundary,
including unknown and unprofiled literals; named graphs are rejected for Turtle writes.

## Generator gaps and profile scope

The model is a release of the Personal money ontology made in
[Concord](https://github.com/standards-concord/standards-concord), copied into `codegen/concord/` and
pinned in `codegen/concord.json` through
[`@jeswr/concord-models`](../../tools/concord-models/README.md). It is an application profile: every
class and property comes from the Solid Finance vocabulary,
the `pod-money` terms, schema.org, SKOS or PROV, and the ontology says only
which of them this package's files need, and in what form. Rules the sector grades SHOULD or MAY are
advice in the release too.

Compared with `solid-federation-vocab/sectors/finance/finance.shacl.ttl`:

- An account has exactly one `skos:prefLabel`. Its holder (required by the sector), provider and
  identifier are left out, as Suite data has none.
- A transaction, transfer, payment or card payment has exactly one `pm:account`. The amount and posting
  time are checked by the package instead (see below). The counterparty is optional, one link, with no
  class required because the app never writes one. Payer and payee are left out.
- An amount uses `schema:currency`; `fin:amount` is left out and `schema:value` is read and written by
  the package as an exact decimal string.
- A balance has `pm:ofAccount` where the sector has `core:about`. Its amount and `pm:asOf` are checked
  by the package.
- A category is the app's category tree (`skos:prefLabel`, `skos:broader`), with `categoryConcept`
  as advice. The allocated amount and `dcterms:title` are left out.
- Release 1.1.0 added parts of a payment (`schema:hasPart`), closed accounts
  (`fin:ClosedFinancialAccount`, `schema:endDate`) and `fin:categoryConcept`, all as advice, so
  data that follows 1.0.0 is still valid. That parts add up is checked by the package, since
  SHACL can't add.
- Debit and credit links are advice on a transfer in the sector, with a class check. Here they are
  optional, without the class check, and allowed on the other three types too.
- Every field holds one value. Descriptions, categories and provenance are added.
- Statuses, instruments, holdings, budgets, ledgers and private equity are outside this package.

This package preserves the app's
wire format; it does not claim full sector conformance or invent absent account holders,
payers, allocations, instruments or ledger records.

- **Blank nodes** (sst-ild.4.11): generated wrappers and composite links require named subjects/IRIs.
  Existing `fin:hasMonetaryAmount` objects, new amount subjects and the parts of a split
  payment are blank nodes.
  `MoneyNode.amountNode` keeps a typed RDF term; generated currency/label descriptors also
  work on the compatibility view's blank subjects. Allocation reserves existing subject,
  object and graph blank labels; updates isolate shared or self-referencing amount nodes.
- **Exact numbers:** runtime decimal projection is a JS number. Money uses arbitrary
  precision decimal strings and preserves trailing zeros. `MoneyNode.amount` uses typed
  decimal writes and the original lexical numeric reader, including legacy integer,
  decimal, float, double and plain-string values; no significand passes through Number.
  Typed numeric expansion is capped at 64 Ki characters before allocation.
- **Dates** (logical datatype unions: sst-ild.4.3.2): closed admission cannot express the date/dateTime/plain-string union with
  exact lexical string projection. `postingTime`/`asOf` stay typed view accessors;
  timestamp validation preserves date-only values and exact UTC instant spellings.
- **Currency pattern** (sst-ild.4.11): admission accepts only a small fixed pattern inventory, excluding
  `^[A-Z]{3}$`. The existing `validateMoney` enforces the uppercase three-letter code.
- **Aliases across shared predicates:** generated alias ownership cannot cover this app's
  global suite namespace migration or co-typed/shared field predicates. `migrateMoney`
  retains the existing vocabulary-only mapping, including pm:Category/pm:parent and
  graph names. The amount view preserves fin:amount/fin:currency reads and clears those
  legacy predicates on explicit setters.

Category cycles/orphans, exact arithmetic, transfer pair policy, amount ownership and
inclusive UTC ranges are domain policy outside SHACL and stay in the package facade.

## Exact divergences

Pinned in `test/compatibility.test.ts`; the copied 43-case model oracle passes verbatim
apart from import paths. The app oracle remains untouched.

- Generated required labels accept exactly one `xsd:string`; language-tagged, numeric or
  ambiguous labels now reject the snapshot instead of projecting the first literal's text.
- Malformed or ambiguous optional descriptions drop, using the existing `Transaction`
  default. The stored terms are not lost on the next save: `putTransaction` keeps them when
  the snapshot still carries that default, and replaces them only when given another
  description. The exported `DEFAULT_DESCRIPTION` (`"Transaction"`) is that sentinel: a
  save carrying exactly that text never replaces an unreadable description, so replacing
  one needs another text. `document.unreadableDescription(id)` returns those terms; a caller
  that moves a record to another document must check it, since the copy carries only the
  default (Suite Money refuses such a move). A present category parent that cannot be projected rejects the category snapshot.
  Ambiguous required account links reject the record.
- A present optional transaction link (`pm:category`, `fin:hasCounterparty`,
  `prov:wasDerivedFrom`, `fin:debitAccount`, `fin:creditAccount`) that does not project
  (a literal, an unsafe IRI or several values) is left out of the listed record, which still
  reads so that one bad link cannot hide the rest of the ledger. The listed record carries
  `unreadableLinks` (the keys left out) and `isTransactionWritable(record)` is false for it.
  `putTransaction` refuses with "Invalid transaction link" when the stored record holds such
  a link, and when the snapshot carries `unreadableLinks`, whatever document it targets. It
  cannot see a copy of an unmarked snapshot written to another document: a caller that
  writes a record elsewhere and then deletes the original (a move between shards) must call
  `document.assertTransactionWritable(id)` on the source first. `linkIris(id, key)` returns
  every stored IRI of a link, including values the read left out. Deleting a record still
  removes all its quads, including links that could not be read. The oracle kept the first
  value.
- The amount link (`fin:hasMonetaryAmount`), the amount (`schema:value`, or the legacy
  `fin:amount` when the canonical predicate is absent), `fin:postingTime` and `pm:asOf`
  must each hold exactly one value. Several values reject the record with "Incomplete money
  RDF record" instead of returning whichever quad the store yields first. Writing a record
  whose stored node carries such duplicates also fails, since the write path reads the
  amount link first.
- A balance whose `pm:ofAccount` is not a safe http(s) IRI rejects the balance snapshot
  with "Invalid money resource IRI"; the oracle returned the IRI unchecked.
- A blank-node balance or account root that the oracle projected is rejected even when its
  amount node is valid (pinned with a complete fixture).
- Canonical `schema:currency` must be one `xsd:string`. When absent, a single legacy
  `fin:currency` literal remains readable, including language-tagged literals. Ambiguous
  legacy currencies reject the record and appear in the skipped list.
- A transfer requires both leg IDs to be unused as subjects, even by untyped data.
  Ambiguous amount links abort edits before balance or transaction fields change.
- Generated text builds/setters strip control characters. Required account labels,
  category labels and transaction descriptions are validated after that stripping, so a
  value made only of control characters is rejected before writing. Public `types.add` rejects an
  unsafe type IRI immediately, before changing the dataset.
- Generated record snapshots require safe absolute named subject IDs. The public partial
  view still supports blank subjects (including monetary nodes), but a blank account
  or balance root that previously projected now rejects its snapshot.

Exact amounts, blank-node money, lexical dates, standalone transaction subclasses,
namespace migration, original resource IDs and unknown RDF retain their oracle behavior.

## Regeneration and validation

```sh
export PATH=/opt/node24/bin:$PATH
pnpm --filter @jeswr/federation-codegen... run build
pnpm --filter @jeswr/solid-money run codegen --update-lock
pnpm exec turbo run lint build typecheck test --filter=@jeswr/solid-money --filter=@jeswr/app-suite
pnpm run lint:root
```

Never edit `src/generated/`. `test/codegen.test.ts` regenerates every artifact, including
its input/output lock, and compares bytes. Build copies the generated JS and declarations
into `dist/generated/`. `dist/` is never committed. This new package has no mirror configured.
