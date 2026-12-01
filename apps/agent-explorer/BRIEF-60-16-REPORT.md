<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-16) -->
# Brief 60-16 report

## Changes

- `paper/paper.md`, `paper/template.html`, `scripts/build-paper.mjs`, and `paper/index.html` now carry the draft date from the Markdown metadata to the line under the title. The rebuild fixes a duplicate `supp-1` anchor and filters a stray editorial note from the online supplement. The Markdown differs from HEAD by the date and attribution only.
- `media/chapters.json`, `scripts/bundle-data.mjs`, and `js/home.js` move the existing 16 chapter times and titles into the bundle and date the current video 13–15 November 2026, as recorded in the plan of record. The first chapter remains at 0:00, 350 ms before the first caption.
- `media/SHOTLIST.md` has 14 chapters, including the replay refusal, Sam’s stop, Conformance, and opening an Errand session in Explore. Its 15 starting and cut hashes are checked against the public bundle.
- `test/paper.test.mjs`, `test/walkthrough.test.mjs`, and `test/trace-data.test.mjs` cover the paper’s byte-for-byte rebuild, the date and rendering, chapter timing and seeking, and shot destinations.

## Verification

- Before the functional changes, the draft-date and paper anchor tests failed on the hard-coded date and duplicate anchor. The chapter timing, bundled Home, and shot-list tests failed because their media metadata or shot list was missing. The original paper was already byte-for-byte reproducible. Pandoc’s synchronous stdin handling stalled in the sandbox, so the builder now sends Markdown asynchronously.
- `node scripts/build-paper.mjs` succeeded with Pandoc 3.1.3. The resulting HTML has 40 references and 57 supplement sources. Tests verified the figure, headings, fragment targets, and removal of draft markup.
- `node --test --test-isolation=none test/*.test.mjs` passed all 87 tests. The targeted walkthrough rerun also passed after adding the cut from the lender’s request to Harbour Bank’s challenge.
- With Pandoc removed from PATH, the paper tests reported two explicit skips and still passed the static HTML check.
- `node scripts/build-public.mjs` and `node scripts/check-public-bundle.mjs` passed against a temporary output directory. The output included the rebuilt paper and chapter metadata byte for byte. The existing in-process Explorer tests exercised the Errand session handoff.
- Biome passed on the new tests and chapter JSON. `git diff --check` passed. A comparison against HEAD verified the 16 chapter entries and paper prose.

## Handoff and proposed tracker beads

- Continue P1.12 with the orchestrator’s recording, voice, and edit. Publish the new media and update `media/chapters.json` against the final captions when it is ready.
- Remove the obsolete editorial sentence from the canonical paper source at the next author-approved draft refresh. The current renderer omits it from the public article.

## Lead changes before commit

The draft date now sits in the existing status line ("Working draft of {date}, prepared for
Communications of the ACM. Not yet peer reviewed; the text will change.") instead of a second
status line, keeping the original wording; `test/paper.test.mjs` checks that line. Markers name
GPT-6.2 Sol.
