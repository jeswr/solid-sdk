<!-- AUTHORED-BY Claude Opus 5.6 -->

# Find and replace

`findMatches(doc, query, matchCase)` searches a ProseMirror document for literal text and
returns `{ from, to }` document positions in order. It reads the document directly rather than
its JSON, so every node counts its real size: an earlier JSON walk counted a smart chip as two
positions and replaced the wrong text after one.

- A match can span bold, links and other marks. It cannot span blocks, line breaks or chips.
- Matching ignores case unless `matchCase` is true, using Unicode simple case folding.
- The last search of each document is cached, as the highlights and the find bar ask for the
  same matches after every change.

`replaceMatches(tr, matches, text)` replaces them in one transaction, so one undo restores
them all. `nextMatch(matches, position)` moves on after a single replacement, so a replacement
that contains the search text is not replaced again.
