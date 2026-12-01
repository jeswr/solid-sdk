<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-26) -->
# Brief 60-26 — Step-down memory hardening

| Bead | Change | Regression coverage against the starting revision |
| --- | --- | --- |
| sst-ans.129 | Typed eviction records carry the evicted configuration. A returning party is held for weaker or unordered offers, and one approval preserves its previous floor. A legacy eviction without a configuration requires approval for every new-conversation offer. | The flood and bounded-list tests failed on the missing configuration. The unordered-offer and legacy-ledger tests failed because the offers were admitted. The typed RDF test failed on the missing predicate. The old record still round-trips. |
| sst-ans.104 | The weaker-offer test now checks the stored floor before and after approval. Crossing the burst threshold writes a `configuration-eviction-burst` ledger entry. | The existing weaker-offer hold already worked for baseline versus entry email. The expanded flood regression failed on the old record shape. The burst test checks one alert at the threshold while two evictions occur inside the window. |
| sst-ans.130 | The eviction count uses a rolling replay window and persists independently of the eviction list. The default cap is one quarter of replay capacity rounded down, with a minimum of 1 and maximum of 32. The default alert threshold is 8, lowered to the cap for smaller windows. Gate options configure both. An approved weak offer that still needs a slot is subject to the cap. | The cap test failed when a new party's weaker offer was admitted. It now checks a returning party, restart, retained floors, lack of replay admission for the held offer, and the exact rolling-window boundary. Both snapshot tests failed against the old format and now cover the added state section. |
| sst-ans.105 | The existing remembered-party refusal filter also applies to evicted floors. BL-9 specifies when a party has no remembered floor and how an unbound signing key is handled. | The active-floor denial and unbound first-contact checks already passed on the starting revision. The new evicted-floor case verifies the signed refusal advertises only floor-compatible alternatives. The represented unbound test checks that an unordered offer is admitted and the represented party's floor is preserved. |
| sst-ans.133 | A failed seed persists an initialized empty list and emits a warning. A writable ledger receives the warning as an event. If the ledger requires a trusted checkpoint and cannot be written, the warning goes to the presentation sink or host console while the saved checkpoint is preserved. | Both the in-memory and file-ledger tests failed because the state had no initialized list. They now verify the warning, the persisted empty list, and that another start emits no duplicate warning. |

## Checks

- Compiled with `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`.
- TypeScript typecheck and Biome at error level passed.
- 95 tests passed with `--maxWorkers=1` across `no-step-down`, `labels`, `fixtures-jsonld`, `codegen`, `record-rdf`, `state-rdf`, and `store-vocabulary`.
- All five `engine.test.ts` data contract tests passed with `--maxWorkers=1`.
- 70 tests passed with `--maxWorkers=1` across `implementation-statement`, `ledger-file-format`, and `loadable-stores`.
- `record-corpus.test.ts` passed in 11 minutes 7 seconds with `--maxWorkers=1` and `NODE_OPTIONS=--max-old-space-size=2048`.
- The workspace codegen guard passed for all 23 generated projects.
- The trace guard preserved traces, outlines, and manifest rows. It reported 295 manifest runs, 0 disagreements, and 5 blocked rows.
- The RDF pipeline check reported 0 failures and 216 existing ratcheted violations.

## BL-9 as revised

> - **BL-9.** Once two parties have exchanged messages under a configuration, an agent MUST
>   NOT accept a message under a weaker one in the same conversation, and MUST ask its
>   principal before accepting one in a new conversation with a party whose stronger
>   configuration it remembers. An offer unordered with a remembered configuration also
>   requires approval in a new conversation. An approval applies to the offered message
>   and does not lower the party's remembered floor. The per-party memory survives restarts
>   and uses the configured replay-set capacity as its size limit. Time alone never expires
>   an entry. When the memory is full and a new verified
>   party needs an entry, the agent evicts only the least recently seen entry older than the
>   replay window (the maximum message lifetime plus two clock-skew allowances). If no entry
>   qualifies, the agent refuses with `capacity` before asking for configuration approval.
>   The agent records each eviction with the party, its configuration floor, its last-seen
>   time and the eviction time. It separately retains the most recent evicted parties and
>   their floors across restarts, up to the replay-set capacity. A party with neither an active
>   entry nor a retained eviction has no remembered floor. A retained eviction supplies the
>   same floor as an active entry. If a legacy eviction lacks the configuration, every offer
>   in a new conversation requires approval. When a party returns to the active memory, the
>   agent carries its floor forward and removes the eviction from the list. It records when an
>   eviction supplied the floor for an approval request. On upgrade, the reference engine
>   seeds a missing list from verified retained eviction records. If verification fails, it
>   issues a warning and saves an empty list.
>
>   The agent caps evictions in a rolling replay window and records an alert when the
>   configured burst threshold is reached. When the cap prevents an eviction, the agent holds
>   a new party's offer for approval if the host accepts a configuration declared stronger
>   than the offer. An offer that still requires an eviction to proceed is refused with
>   `capacity` while the cap prevents it.
>
>   When a new conversation starts through a verified key without a party binding, the agent
>   requires approval if the host accepts a configuration declared stronger than the offer.
>   The agent applies this rule even if the key claims to act for a party with a remembered
>   floor. A key binding or a verified representation can identify the party for memory
>   updates, which preserve its floor.
>   A refusal based on a remembered floor advertises only accepted configurations that meet
>   that floor, excluding the refused offer. An explicitly empty list closes the conversation
>   without advertising alternatives.
