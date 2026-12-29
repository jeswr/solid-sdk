<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42) -->

# Brief 60-42 · Errand delivery dates and restore

## Before changes

The bead recorded consecutive desktop restores of 6,104 and 6,079 ms from navigation to an enabled composer. Both production builds succeeded locally. The sandbox refused the timing server's loopback listener with EPERM. Chromium and headless shell also failed to launch because socket operations were denied.

The fallback profile started from worktree HEAD `cac46c14c` and used Node 24 with the reference browser platform bindings and the app's IndexedDB test double. It completed a sneaker purchase, reloaded, reordered socks, approved the jacket once, and finished a North Bank mortgage. The fixture used a $90 monthly limit after paying for sneakers once so the jacket required separate approval. The checkpoint contained 723 trace events, 903 ledger entries, and 6.5 MB of runtime JSON.

| Restore phase | Before |
| --- | ---: |
| Host open, two unprofiled restores | 3,056 / 2,740 ms |
| World reconstruction | 2,967 / 2,668 ms |
| Checkpoint storage read | 15 / 13 ms |
| Runtime snapshot parsing and normalization | 26 / 26 ms |
| Ledger clone, reseal, and head check | 13 / 14 ms |
| Archive validation and pending view | <1 / <1 ms |
| Runtime recovery | 28 / 23 ms |
| Checkpoint storage write | 27 / 20 ms |

Trace replay accounted for 0 ms. The archive is read as data during restore. CPU samples during reconstruction showed about 460 ms under SHACL validation, 476 ms under attachment admission and 382 ms cloning JSON-LD contexts. These samples can overlap. Mandate verification and reconstruction ran once per party. Of 60 retained signed proofs, 30 were distinct. Restore also inspected 30 outgoing packets to seed credential resolution.

The same profile sampled about 304 ms in the packet verification path and 12 ms in the compact JWS verifier. The latter counts JavaScript on the sampled stack. WebCrypto's asynchronous signature work falls outside those CPU samples.

## After changes

| Restore phase | After, same fixture |
| --- | ---: |
| Host open, two unprofiled restores | 2,055 / 1,383 ms |
| World reconstruction | 1,977 / 1,275 ms |
| Checkpoint storage read | 15 / 17 ms |
| Runtime snapshot parsing and normalization | 26 / 28 ms |
| Ledger clone, reseal, and head check | 13 / 14 ms |
| Archive validation and pending view | <1 / <1 ms |
| Runtime recovery | 24 / 23 ms |
| Checkpoint storage write | 20 / 48 ms |

Host restore was 33% and 50% faster in the two comparable runs. These figures measure host open with browser platform bindings in Node, so navigation-to-composer time on desktop is still unverified. The browser timing script now runs two idle reloads after the completed errands and enforces a 3,000 ms budget for both Pages and the standalone artifact.

The cache lives for one world reconstruction. It shares successful verification only for identical proof bytes and the same pinned actor record. An outgoing packet uses that projection only when the whole packet and its attachments match. Each runtime gets its own graph for credential resolution. Ledger, mandate, recovery, generation and checkpoint checks still finish before startup returns.

Delivery estimates use the injected clock and UTC calendar days. On November 30, 2026, the three estimates are December 3, 7 and 9. The test moves the clock into late December and verifies the new estimates across the year boundary in both the worker and in-thread paths.

## Verification

- App and reference typecheck and lint passed with existing lint warnings.
- The app's full Vitest run passed all 277 tests across 17 files with one worker and a 2 GB heap. Coverage passed with 95.68% lines and 86.4% branches.
- Reference compile used `npx tsc -p tsconfig.build.json && node scripts/copy-generated.mjs`. The wire, runtime packet and carriage bounds suites passed all 23 tests. The cache regression also checks that concurrent readers perform one signature verification, cannot reuse a proof under a non-actor pin, receive independent graphs, and cannot reuse a projection if the outbox attachments differ.
- The agent layer, RDF discipline and app duplication guards passed. The trace stability check preserved both scenarios' traces, outlines and manifest rows. Trace generation wrote five traces, and cleanup restored the trace paths and manifest using a temporary copy of the read-only Git index.
- The Pages and artifact production builds passed. The browser timing script reached the same loopback restriction after the changes, leaving desktop navigation-to-composer timing unverified.
