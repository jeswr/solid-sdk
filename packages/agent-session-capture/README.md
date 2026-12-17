<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/agent-session-capture

> Experimental — AI-agent-generated. Private Node >=24 ESM package; review before enabling hooks.

`solid-capture` copies Claude Code and Codex CLI sessions and imports ChatGPT and
Claude.ai exports to owner-only AS2 chat history in a Solid pod. It reuses
MCP-08's ChatWriter and MCP-12's CSS
client-credentials configuration and DPoP login. Nothing is published or enabled
by building this package.

## Build and configure

From the workspace root:

```sh
pnpm exec turbo run build --filter=@jeswr/agent-session-capture
```

Use the same environment variables or `~/.config/solid-mcp/config.json` as
[`@jeswr/solid-mcp`](../solid-mcp/README.md#authenticated-stdio-cli). An existing
config must be a regular **0600** file, even with environment overrides. Capture
requires `podRoot`, `webId`, `clientId`, `clientSecret`, an `oidcIssuer` or `tokenUrl`,
and explicit `readOnly: false` (`SOLID_MCP_READONLY=false`). Missing, invalid,
read-only or anonymous configuration disables capture; no anonymous fallback.
The default HTTP transport uses the DNS-pinned guarded-fetch Node adapter;
loopback is allowed only when explicitly present in operator configuration.
Tokens and DPoP keys stay in process memory.

Set optional `account` in the same private JSON config, or `SOLID_MCP_ACCOUNT`, to
an owner-chosen label such as `Work`. Library `CaptureOptions.account` and
`ExportImportOptions.account` override it. Labels are NFC-normalized and trimmed,
1–64 UTF-16 code units, and reject control/format characters, including trimmed
edges. Labels use title redaction before queueing/upload; if redaction grows past
64 characters the whole label becomes `[REDACTED]`. Source conversation IDs are
hashed with the normalized label before redaction, so two accounts stay distinct
even when their stored labels redact identically. Without a label, previous IDs
remain byte-identical. Hook metadata uses channel `hook`; export imports use
`export`. ChatWriter preserves the first creation time, account and channel.

## Commands and hooks

When the bin is available on PATH:

```sh
solid-capture claude --transcript /absolute/path/to/session.jsonl
solid-capture codex --since 2026-10-25T00:00:00Z
```

`claude` also accepts hook stdin JSON containing `transcript_path` and optional
`cwd`, so shell interpolation of a transcript path is unnecessary. For a local
checkout, configure Claude Code's `SessionEnd` and `PreCompact` command hooks:

```json
{
  "hooks": {
    "SessionEnd": [{
      "hooks": [{
        "type": "command",
        "timeout": 15,
        "command": "/absolute/path/to/node /absolute/path/to/solid-sdk/packages/agent-session-capture/dist/cli.js claude"
      }]
    }],
    "PreCompact": [{
      "hooks": [{
        "type": "command",
        "timeout": 15,
        "command": "/absolute/path/to/node /absolute/path/to/solid-sdk/packages/agent-session-capture/dist/cli.js claude"
      }]
    }]
  }
}
```

The 15-second hook timeouts leave room for process startup around capture's
10-second budget.

`codex` reads `~/.codex/sessions/**/rollout-*.jsonl`. `--since` keeps messages
strictly newer than a timestamp with an explicit timezone. Without `--since`, all
available messages are eligible within the budget. It also accepts the JSON
argument appended by Codex `notify`, selecting that `thread-id` and checking its
`cwd`. In `~/.codex/config.toml`:

```toml
notify = ["/absolute/path/to/node", "/absolute/path/to/solid-sdk/packages/agent-session-capture/dist/cli.js", "codex"]
```

Both commands are silent and always exit **0**, including invalid arguments,
missing files, import failures, unavailable auth and network errors. A CLI watchdog
starts before SDK loading; processing and requests share a **10-second** budget.
A timeout aborts outstanding requests and preserves queued snapshots. Repeated
runs use stable opaque conversation/message IDs and ChatWriter's
`If-None-Match: *` writes, so partial uploads and retries do not duplicate messages.
ChatWriter writes owner-only WAC ACLs before content and refuses unsupported ACL
discovery or redirects.

## Export imports (MCP-16)

With the same writable MCP configuration:

```sh
solid-capture chatgpt-export /path/to/export.zip
solid-capture chatgpt-export /path/to/conversations.json
solid-capture claude-export /path/to/conversations.json
```

ChatGPT accepts the export array or a `{ "conversations": [...] }` wrapper.
All user/assistant mapping branches are retained in timestamp order, matching the
Pod Manager importer. Claude.ai accepts conversation arrays with `chat_messages`,
using text blocks or the legacy `text` field. Both drop system/tool messages,
images, attachments, tool arguments/results and thinking. Titles and message text
are redacted before upload. Missing/invalid message dates use the conversation's
creation date, then the Unix epoch; no current-time fallback changes retry IDs.

Imports use the `chatgpt` and `claude` ChatWriter providers with opaque IDs scoped
separately from coding-agent hooks. Source IDs and filenames never become pod paths.
Stable message IDs and private local sequence assignments preserve idempotence and
timestamp-tie order across retries, including exports that remove earlier messages.
Exports lacking source IDs use deterministic content/position fallbacks; modified
exports without IDs may be treated as new conversations or messages.

Inputs must be regular, non-symlink UTF-8 files of at most **16 MiB**. JSON is
limited to **10,000 conversations**, **100,000 source message nodes** in total,
and **10,000 content parts** per message. Oversized inputs fail instead of being
silently truncated. ZIPs also have a 16 MiB archive limit and independently capped
16 MiB decompression. Only single-disk stored/deflated ZIPs with one root
`conversations.json` are supported; unrelated entries are not decompressed.
Encrypted/ZIP64 archives, symlinks, unsafe entry paths, duplicate JSON entries and
CRC/header mismatches are refused. Nothing is extracted to disk.

An import checks `.solid-capture-ignore` in the invoking directory and export's
parent chains, including real paths, and rechecks before saving each conversation.
It writes owner-only ACLs before AS2 content with the shared DPoP transport.
Imports exit **0** on success or **1** with a fixed, content-free diagnostic on
failure. They run outside the hook watchdog and do not queue export snapshots;
after an interrupted/failed upload, re-run the same export to complete it safely.
The library accepts an `AbortSignal` to cancel file reads and requests.

## Repairing chats stored before redaction (sst-5ax.39)

```sh
solid-capture redact-archive --dry-run   # count what would change; read-only config is enough
solid-capture redact-archive             # fix it; needs the writable owner configuration
solid-capture redact-archive --verbose   # also list each counted resource on stderr
solid-capture redact-archive --allow-unverified  # exit 0 for reviewed oversized tied runs
```

Runs `ChatWriter.migrateRedaction` over every conversation in the pod's chat archive with
the same MCP configuration and DPoP login as imports. It re-redacts titles and messages
stored before every save path redacted (or before a newer rule), and deletes the
unredacted originals that a later replay duplicated. Every write and delete uses
`If-Match`. It prints one JSON line of counts (`conversations`, `titles`,
`messagesRewritten`, `messagesReplaced`, `conflicts`, `failed`) and nothing from the chats.
A conflict (a resource changed between read and write, or a server whose weak ETags make every
`If-Match` fail) leaves that resource unredacted. One chat that cannot be read or fixed does not
stop the run; it is counted in `failed`. Exit status is **0** only when the whole archive was
repaired. It is **1**, with a fixed, content-free line on stderr saying the archive is NOT fully
redacted, when `failed` or `conflicts` is above 0, or **1** with a fixed "Check the owner MCP
configuration" line when the run could not start; run it again. A failed write stops its own
chat (the rest of it is counted in `conflicts`) so the next run can finish it. The chat
interop README states what the repair does and does not guarantee, including equal
timestamps and replay IDs. A chat with more than 64 messages sharing one timestamp cannot be
proven repaired: it is counted in `failed` and `unverified` on every run, and a line asks you
to review it by hand (`--verbose` names it). When nothing else failed or conflicted, the
"NOT fully redacted" line is not printed, and after your review `--allow-unverified` makes
such a run exit 0; it never hides another failure or a conflict (sst-0ruv N6). The flag is
a blanket acknowledgement: it accepts every unverified conversation in that run, including
ones that appeared after your review, so do not leave it in a script that runs unattended.
The reminder line is still printed whenever `unverified` is above 0. A report whose
`failed`, `unverified` or `conflicts` count is not a number exits 1 with the "NOT fully
redacted" line.
When `tieRedacted` is above 0, a line says some messages sharing a timestamp are (after a
dry run: would be) redacted beyond their stored order (sst-0ruv N3); `--dry-run --verbose`
lists them as `tie-redacted` before anything is written. It does not change the exit status.

`--verbose` (with or without `--dry-run`) prints two shapes of JSON line on stderr, told
apart by their top-level key: a progress line `{"progress":{"conversation":n,"of":total}}`
before each conversation (sst-0ruv N4), and one line per counted resource,
`{"issue":"…","url":"…"}`, naming the owner's own chat resource and the cause (`unreadable`,
`invalid`, `missing-etag`, `not-owner-only`, …), never chat text (sst-44ba). When the report
has `notOwnerOnly` above 0, a fixed stderr line says some chats are readable by more than the
owner. That alone does not change the exit status: those resources were still redacted, and
the status reports only whether the archive is fully redacted.

## Content and opt-out

Capture retains user/assistant text and tool names. Claude Code `tool_result`,
Codex tool outputs, tool arguments, images, thinking/reasoning and progress are
dropped. Codex `event_msg` mirrors are dropped in favor of `response_item` records.
Malformed/incomplete JSONL rows and messages without valid timestamps are skipped;
transcripts containing conflicting session IDs are refused. Files must be regular,
non-symlink files of at most **16 MiB**. Hook input is limited to **64 KiB**.

Before queueing or uploading, text is redacted for private-key PEM blocks (including
unfinished blocks), `sk-` and GitHub tokens, AWS access-key IDs, JWTs,
`Authorization:`/`Proxy-Authorization:` lines, and shell/.env assignments including
multiline quoted values. All title/message and content-part boundaries are checked
with separator-free 512-code-unit windows before queueing, timestamp filtering or
100-message import batches. Replay checks complete snapshots before one-message saves.
The shared normalizer removes Unicode format characters except admitted emoji ZWJs
and subdivision flags (two tag lowercase country letters, then 1–4 tag lowercase
letters/digits, then the terminator), and strips lone surrogates. Window edges retain
whole code points. Variation selectors are stripped except FE0E/FE0F on emoji
bases/modifiers and complete keycaps. Capture reuses the shared `redactConversation`;
export parsers pass `{ chunks }` in message order, leaving raw-chunk checking,
newline assembly, trimming and final conversation redaction to that helper. Existing markers
stay byte-for-byte stable across repeated passes. URL password detection includes the
trailing `@` across a join only while the left field still ends in userinfo; a complete
authority with existing userinfo cannot absorb a later `@mention`. Undelimited
host:port-looking suffixes redact conservatively when the following field supplies
`@`, even for numeric password continuations or ambiguous @mentions. Delimited
host:port URLs stay intact. Completed quoted assignments keep their quotes when a
turn is appended, preserving their content-derived IDs. An orphan private-key END
line redacts only its own field prefix. Recognized BEGIN headers (including PGP PRIVATE
KEY BLOCK) carry redaction through entire later fields to their first END or the
conversation end, even for long bodies without END. Other adjacent-pair checks cannot
detect a secret requiring three fields or context beyond 512 code units; split PEM
delimiters themselves retain that bound. See the exact
[redaction rule](../solid-chat-interop/README.md#redaction).
Queue replay redacts again. Source IDs are hashed; titles
are fixed provider labels. Pattern redaction does not identify every possible
secret format, so use project opt-out for sensitive work.

Create an empty `.solid-capture-ignore` in a project or any parent directory to
opt out. This is a **presence marker**, not a glob-pattern file. Capture checks the
invoking cwd, hook/notify cwd, and transcript project directories, including real
symlink targets and their parents. Missing/unreadable or non-absolute project
metadata fails closed. Replay rechecks project opt-out and discards snapshots
whose projects have opted out. A hook invoked inside an ignored project performs
no capture or replay.

## Offline queue

Redacted snapshots are atomically queued **before** network I/O in
`~/.local/state/solid-capture/queue/` (0700 directories, 0600 files). No auth
credentials or raw transcript records are queued. Local project paths are retained
only to recheck opt-out; they are never included in uploaded conversations.
Snapshots are bound to the configured pod root **and** owner WebID, so changing
accounts cannot replay old data to a different pod or owner.
An opaque account scope also binds labelled snapshots to their source account;
changing the configured label retains the previous backlog until that account is
selected again. Sequence/progress checkpoints are independent per account.
Legacy queued snapshots without account/channel replay as unlabelled `hook` captures.

Codex retries queued snapshots before scanning rollouts, including when no
new rollout exists. Claude queues its current transcript before network I/O so
PreCompact can safely replace the source, then retries older snapshots. New snapshots
are queued and uploaded one at a time, so a long scan cannot prevent upload progress.
Each message is saved independently. Atomic private `.progress-*` checkpoints retain
only opaque message IDs, scoped to the pod root, owner and conversation. Retries skip
acknowledged messages even when a transcript grows or the timestamp filter changes;
completed Codex rollouts require no further upload requests. A save interrupted before
its checkpoint is recorded may be retried with the same create-only ID.
Private `.sequence-*` files retain opaque source hashes and their assigned sequence
positions before snapshots are queued. Transcript trimming preserves existing uploaded
IDs and checkpoint matches; sequence prefixes retain source order on timestamp ties.
Claude messages without a native ID use their timestamp, role, retained content and
occurrence among identical rows. Previously uploaded ID-less messages can be captured
once more when a transcript still contains them after upgrading from line-based IDs.
Successful snapshots are removed; checkpoints and sequence assignments remain. Failed
or partial uploads, corrupt entries and unsafe files remain local. Delete unwanted
snapshots manually, or remove the queue to clear all pending captures, completion
checkpoints and sequence assignments. Config and opt-out checks still apply before replay.

## Library and tests

The root exports `runCapture(args, options?)`, `parseClaudeTranscript(jsonl, source?)`,
`parseCodexTranscript(jsonl, source?)`, `redactSecrets(text)`, and their public types.
It also exports `runExportImport(args, options?)`, `parseChatgptExport(json)`, and
`parseClaudeExport(json)`. Export parsers accept optional `{account}` as their
second argument; transcript parsers accept it as their third argument after `source`.
Parsers return already scoped IDs, redacted account labels and the appropriate
channel. Export parsers return redacted `ChatConversation[]`
and throw on malformed top-level JSON or exceeded limits; the import runner
returns `0 | 1` and suppresses error details.
Parser results include redacted `ChatConversation` values and local-only project
locations. `runCapture` accepts injected home/cwd/env/stdin/HTTP transport and a
shorter budget for embedding or tests; it always resolves to `0`.
`./testing` exports an in-memory HTTP pod/token transport with versioned strong ETags
and conditional create/update checks, plus a ZIP fixture builder.

```sh
pnpm --filter @jeswr/agent-session-capture test
```

Tests use reduced, redacted JSONL/export shape fixtures and the real ChatWriter and DPoP
code over fixture HTTP. Coverage thresholds remain 100% for statements, branches,
functions and lines, including privacy boundaries and CLI exit behavior.
