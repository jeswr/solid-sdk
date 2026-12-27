<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Codex GPT-6 -->

# Owned audio

`importMusic` takes files with readers for the bytes, MIME types and optional same-named LRC text.
Browser file reads stay in the UI. Tags come from `lib/metadata`; embedded JPEG, PNG and
WebP covers and the LRC sidecar are stored beside the audio in `music/files/`. Resource
names use the first 32 hexadecimal characters of the audio's SHA-256 digest, computed
with `crypto.subtle`. Audio, artwork and lyrics use create-only PUTs; a 412 accepts only
byte-identical content, comparing SHA-256 digests after checking the byte lengths. Failed
attempts re-read the library before best-effort deletion of binaries they created, keeping
anything referenced as audio, lyrics or album artwork. If that read fails, the binaries are
retained. Retrying the same file targets the same resources.

The recording target is selected before writing any binary. Tagged recordings match on
title and first artist (NFKC, English lowercase, collapsed whitespace), with agreeing albums
when both have one and durations within 3 seconds when both have a duration. Among several
candidates, a unique exact album and track-number match wins; otherwise a new recording is
created. Files without either title or artist tags always create a new recording, using the
filename, Unknown artist and Unknown album as display fallbacks. An already linked resource
identifies a retry even without tags. An exact retry checks for the linked files and restores
missing audio, artwork and lyrics from the selected files. A failed repair stays in the list
for another try. A match with a different audio URL keeps its original audio.
New recordings use the content URL's fingerprint, avoiding
collisions between versions. Existing fields, artist names, credits, albums, likes, playlist
membership and source links are retained; only blanks are filled. Metadata writes use ETags
and bounded re-read/merge on 412. Embedded art fills only an empty album cover; an album cover
chosen concurrently is kept. Artwork and lyrics binaries are only uploaded for empty fields.

Drive picking uses Drive's typed container listing helper with pod-scoped fetch, recursively
lists audio under `drive/`, and links the authenticated original without copying or writing
to Drive. Deleting or moving that original can make a library song unavailable.

Music makes a private copy in `music/trash/` before removing songs, albums, playlists or
smart playlists. This needs room for the files in the pod, strong version tags and private
access. A file may be up to 1 GiB and the description up to 16 MiB. If making the copy fails,
the library stays in place. Undo and Restore use the same copy. Restoring brings back the
library entries, files and playlist positions without re-opening any shared links. When a
file has changed, Music leaves it alone and keeps the recovery copy. Trash keeps each deletion
for 30 days. Music checks for expired copies when you open your library or Trash.

Playback fetches the next song ahead of time. On Chromium a second audio element can
decode it and begin playing as the first ends. Other browsers reuse one element. For recordings
of ten minutes or longer, Music tries an authenticated range request when the service worker is
available. It streams files of at least 16 MiB in parts of up to 1 MiB when the server supplies
consistent ranges and a strong ETag. The worker receives no pod URL or credentials and caches
no audio. A missing worker, unsupported ranges or a stalled start fall back to loading the whole
file. Whole-file playback and downloads are limited to 1 GiB per file. Restarting
a song reuses the loaded source. Music releases the audio URLs and aborts unused reads when
the queue changes or the player closes. Pod artwork shares one authenticated fetch and object URL per cover within a session,
revoked after its last consumer unmounts. Browser codec support varies; decode failures offer a
retry. Album artwork in the pod is authenticated and always available; remote artwork still
requires the existing privacy opt-in.

Music keeps a private queue in `music/playback/queue.json`. It includes the song IDs from
your own library, the current place, elapsed seconds, repeat and shuffle order. The saved
window holds up to 500 songs including the current one. Friends’ songs are left out.
Closing the player saves an empty queue. Signing out clears this device’s copy only.
On another device, the player waits for Play before starting at the saved position.
Concurrent edits need a choice. Writes check privacy and use the previous version’s ETag.

History uses the normal month-sharded writer and `schema:ListenAction`/`media:PlaybackEvent`
shape, with agent `https://solid-suite.app/music` displayed as “Solid Suite”. A pure helper
qualifies a listen at 30 seconds or half a known positive duration, whichever comes first.
The audio adapter accumulates actual listening time; seeking, paused time and downloads do
not count. Each queue occurrence/restart gets a stable event ID for conditional-write retries.
