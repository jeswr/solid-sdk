<!-- AUTHORED-BY Claude Opus 5.5 -->

# Notes offline

Notes is offline-first (spec 07 "Capability behaviour"). Both parts keep data in
`localStorage`, namespaced by the full WebID; `state/offline.ts` wires them into the
Notes provider.

## Device copy (`snapshot.ts`)

After every load in which all three folders (notes, archive, Trash) were read, the
500 most recent notes (by modified, then created date) are written to
`suite.notes.offline.v1\0<webId>\0<pod>`, without revision history and bounded to
2,000,000 characters of JSON: older notes are dropped first. A full or unavailable
storage removes the old copy instead of leaving it stale.

A folder that fails to load shows the device copy only when the pod could not be
reached: the browser reports offline, `fetch` rejected with a `TypeError`, or a read
failed with an `RdfFetchError` carrying such a cause and no status or code. HTTP,
permission, session, abort and parse failures keep the error state. Notes in a stored
copy outside the account's pod are ignored. A status line says when the copy was
saved, and Notes reloads the folders on reconnect. Copies of accounts that are no
longer signed in are removed when Notes opens. Version history needs a connection.

## Notes created offline (`capture-queue.ts`)

`create` (quick capture, Make a copy) first tries the pod. When the pod can't be
reached, the note is kept under one key per note
(`suite.notes.capture-queue.v1\0<webId>\0<id>`), so tabs never overwrite each
other, and appears as a disabled "Saved on this device" card. Storage failure throws,
so the capture bar keeps its text.

Queued notes are created oldest first on reconnect and whenever the folders load
again. `NotesStore.createOnce` names the note `<slug>-<first 12 hex of the id>.ttl`
and writes it with `If-None-Match: *`; when that name exists and holds the same
title, body and labels (an earlier attempt whose answer was lost, or another tab),
that note is adopted, otherwise the next free name is used. An unreachable pod stops
the drain; any other failure marks the note, which then waits for Try again or
Discard (with Undo) in the status line. Queued notes are kept across sign-out, like
unsaved drafts, and image clean-up treats them as drafts.
