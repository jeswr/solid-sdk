<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->

# @jeswr/solid-mcp

An MCP server that lets an assistant use a Solid pod: everyday tools for the calendar, tasks,
contacts, notes and saved links that the Suite's apps show, and scoped resources and read, search,
list and write tools for everything else.

Library callers supply authentication; the stdio CLI supports CSS client credentials.
Access is confined to one pod root, and writes are disabled by default.

> Experimental — AI-agent-generated. Review the scope and keep `readOnly: true` unless the MCP client should modify pod
> data.

## Which way in

- **Your suite has an assistant server** (an [`apps/mcp-server`](../../apps/mcp-server/README.md)
  that someone runs for you): nothing to install. Open Settings › Assistants in the suite and follow
  the steps for Claude, ChatGPT or Codex, or in Claude Code run
  `claude mcp add --transport http solid-pod https://YOUR-SERVER/mcp`, then `/mcp` to sign in.
- **On your own computer**, with a pod on a Community Solid Server: [set it up here](#set-it-up-on-your-own-computer).
- **In your own program**: [use it as a library](#minimal-usage). From outside this workspace,
  `npm install github:jeswr/solid-mcp#main "@modelcontextprotocol/sdk@^1.29"` installs the published
  mirror, which is still 0.1.0: it has none of the everyday tools below until it is next published.

Everything needs Node.js 24 or newer.

The bundle inlines `@jeswr/fetch-rdf`. Its `jsonld-context-parser` and
`canonicalize` runtime dependencies stay external and are installed by the package manager.
`jsonld-streaming-parser` is still required by the bounded RDF parser.

## Minimal usage

```ts
import { createSolidMcpServer } from "@jeswr/solid-mcp";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = createSolidMcpServer({
  fetch: authenticatedFetch,
  podRoot: "https://alice.example/",
  webId: "https://alice.example/profile/card#me",
  readOnly: true,
});

await server.connect(new StdioServerTransport());
```

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

<a id="authenticated-stdio-cli"></a>

## Set it up on your own computer

1. **Build it.** You need [Node.js 24](https://nodejs.org/) or newer and Git.

   ```sh
   git clone https://github.com/jeswr/solid-sdk.git
   cd solid-sdk
   npm install --global pnpm@10
   pnpm install --frozen-lockfile
   pnpm --filter '@jeswr/solid-mcp...' run build
   ```

2. **Get a key for your pod.** On your pod's server, open the account page
   (`https://YOUR-SERVER/.account/`), sign in, and under *Credential tokens* choose *Create token*.
   Give it a name, choose your WebID, and keep the page open: the identifier and secret it shows are
   the `clientId` and `clientSecret` below, and the secret is shown only once. Deleting the token on
   that page stops the assistant once its current sign-in, usually minutes long, runs out. Other kinds of Solid server do not have these tokens; use an
   assistant server instead.

3. **Save the settings** in `~/.config/solid-mcp/config.json`, readable by you alone:

   ```sh
   mkdir -p ~/.config/solid-mcp
   install -m 600 /dev/null ~/.config/solid-mcp/config.json
   ```

   Then open that file in an editor and fill in your own values. `podRoot` ends in `/`.

   ```json
   {
     "podRoot": "https://alice.example/",
     "webId": "https://alice.example/profile/card#me",
     "readOnly": true,
     "oidcIssuer": "https://solid.example/",
     "clientId": "YOUR_TOKEN_IDENTIFIER",
     "clientSecret": "YOUR_TOKEN_SECRET"
   }
   ```

   Windows has no such file mode, so the file is refused there. Leave it out and put the same
   settings, by their [environment names](#settings), in the `env` of the assistant's configuration.

4. **Try it.** From the `solid-sdk` folder:

   ```sh
   node packages/solid-mcp/dist/cli.js
   ```

   `[solid-mcp] connected (stdio). readOnly=true` means that the settings work; press Ctrl+C. Any
   other line says what is wrong.

5. **Add it to your assistant**, below: [Claude Desktop](#claude-desktop),
   [Claude Code](#claude-code) or [Codex](#codex). Then ask "What's on my calendar tomorrow?".

6. **Let it make changes**, if you want that: set `"readOnly": false` and restart the assistant. It
   can then add, change and remove your events, tasks, contacts, notes and links. Claude asks you
   before each change unless you tell it not to.

### Settings

The CLI logs in with the token **id and secret**, exchanged for a DPoP-bound access token. These are
Community Solid Server (CSS) account credentials, not a public OIDC Client Identifier Document.
Tokens and the DPoP key stay in process memory; expired tokens are re-acquired using
the same key. Nothing is cached on disk. All registered tools and resources use the
same authenticated fetch; writes still require `readOnly: false`. Keep the file out of version control.

An existing config must be a regular file with **exactly mode 0600**; symlinks and
other modes are refused, including when environment variables override its values.
Environment variables override individual JSON fields:

| Environment | JSON field | Meaning |
| --- | --- | --- |
| `SOLID_MCP_POD_ROOT` | `podRoot` | Required absolute pod/container URL ending in `/` |
| `SOLID_MCP_WEBID` | `webId` | Owner WebID: needed to save anything, and to find what apps keep in other folders |
| `SOLID_MCP_READONLY` | `readOnly` | Defaults to `true`; explicit `false` enables writes |
| `SOLID_MCP_CLIENT_ID` | `clientId` | CSS client-credentials token id |
| `SOLID_MCP_CLIENT_IRI` | `clientIri` | Optional http(s) IRI identifying this MCP client to the memory, profile, address and health tools |
| `SOLID_MCP_CLIENT_SECRET` | `clientSecret` | CSS client-credentials token secret |
| `SOLID_MCP_OIDC_ISSUER` | `oidcIssuer` | Issuer used for OIDC discovery |
| `SOLID_MCP_TOKEN_URL` | `tokenUrl` | Explicit token endpoint; overrides discovery |
| `SOLID_MCP_ACCOUNT` | `account` | Optional owner-chosen conversation account label for capture/export imports |

Provide both credentials and either the issuer or token endpoint. Partial auth
settings or failed login stop startup; there is no anonymous fallback after an auth
failure. With no auth settings, public-pod access remains available. Authenticated
pod/auth endpoints require HTTPS, with HTTP allowed for loopback development.
Credentials are only attached within the configured pod scope; off-pod profile
discovery is anonymous. Diagnostics go to stderr; stdout carries MCP messages only.

The CLI passes `clientIri` as the trusted `clientInfo.clientId` of the personal tools:
the owner policy names it as assignee and memory provenance records it. It must be an
absolute `http(s)` IRI without credentials; any other value stops startup of this server
(tools that only share the config file, such as `agent-session-capture`, do not read it and
keep working). It is not a credential and is never derived from the secret `clientId`.
Without it, recall and the profile, address and health tools refuse with a fixed message
that names the setting; on a read-only server `memory_remember` and `memory_forget` refuse
with `write disabled: server is read-only` first. The Claude Desktop bundle asks for it as
"Client IRI", prefilled with `https://github.com/jeswr/solid-mcp` (the bundle's own IRI); change
it to tell installations apart in the owner policy. The packaging validator checks the default
with `cliClientIri`. It asks for the owner's WebID too, because saving anything, the chat tools and
the personal tools need it.

### Claude Desktop

Open Settings › Developer › Edit Config, which opens `claude_desktop_config.json` (on macOS in
`~/Library/Application Support/Claude/`, on Windows in `%APPDATA%\Claude\`). Add this, with the
absolute paths of Node (`command -v node`, or `where node` on Windows) and of your `solid-sdk` folder, then quit Claude Desktop
completely and open it again. The pod's tools are then listed under + › Connectors in a chat.
See the [official local-server setup](https://modelcontextprotocol.io/docs/develop/connect-local-servers).

```json
{
  "mcpServers": {
    "solid-pod": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/solid-sdk/packages/solid-mcp/dist/cli.js"]
    }
  }
}
```

### Claude Code

From the `solid-sdk` folder, for all your projects:

```sh
claude mcp add --scope user solid-pod -- "$(command -v node)" "$PWD/packages/solid-mcp/dist/cli.js"
claude mcp list
```

The list should say that `solid-pod` is connected. To offer it in one project only, put this in that
project's `.mcp.json` instead ([Claude Code's guide](https://code.claude.com/docs/en/mcp)):

```json
{
  "mcpServers": {
    "solid-pod": {
      "type": "stdio",
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/solid-sdk/packages/solid-mcp/dist/cli.js"]
    }
  }
}
```

### Codex

With the same private config and build output, add to `~/.codex/config.toml`, following
the [official Codex MCP configuration](https://developers.openai.com/codex/mcp/):

```toml
[mcp_servers.solid-pod]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/solid-sdk/packages/solid-mcp/dist/cli.js"]
```

For environment-only setup, Codex can forward credentials from its launching shell:

```toml
[mcp_servers.solid-pod]
command = "/absolute/path/to/node"
args = ["/absolute/path/to/solid-sdk/packages/solid-mcp/dist/cli.js"]
env_vars = ["SOLID_MCP_POD_ROOT", "SOLID_MCP_WEBID", "SOLID_MCP_READONLY", "SOLID_MCP_CLIENT_ID", "SOLID_MCP_CLIENT_SECRET", "SOLID_MCP_OIDC_ISSUER", "SOLID_MCP_TOKEN_URL"]
```

## Everyday tools

Each answers one kind of request in one call, in JSON a model can use. They read and write with the
Suite's own models and folders, so an event the Calendar app saved is listed, and a task the
assistant adds appears in the Tasks app.

| Tool | For |
| --- | --- |
| `day_overview` | One day: events, tasks due, and open tasks that are overdue |
| `calendar_list`, `calendar_add`, `calendar_update` | Events in a range of up to 366 days, with repeats worked out; one new event; move or change one, or one, later or all of a repeating one |
| `tasks_list`, `tasks_add`, `tasks_update` | Tasks by list, due day, status or words; add one; tick off (a repeating task moves to its next date), reopen, rename, reschedule or annotate one |
| `contacts_find`, `contacts_add`, `contacts_update` | People by name, or by phone, email or organisation; save someone, or say that they are already there; change one |
| `notes_search`, `notes_read`, `notes_add`, `notes_update` | Notes and documents by words; the text of one as plain text; a new note; add to a note, change words, tick items, rename or label it |
| `bookmarks_list`, `bookmarks_add`, `bookmarks_update` | Saved links; save one, or report that it is already saved; retitle, annotate, tag or archive one |
| `item_remove` | Remove one event (or one, later or all of a repeating one), task, note, contact or link |

- **Where they look.** The Suite's usual folders (`calendar/`, `tasks/projects/`, `contacts/`,
  `notes/`, `docs/`, `pod-docs/`, `bookmarks/`) and the calendars, task lists, address books,
  contact folders and bookmark folders that the owner's Type Indexes register inside the pod. The
  tools never change a Type Index: an app registers a folder when it next opens.
- **Results.** `structuredContent` that matches the tool's `outputSchema`, and the same JSON as
  text. Ids are paths inside the pod. Every list is bounded and carries `truncated`, with a `hint`
  that says how to narrow or continue. `truncated` is true
  whenever anything could not be read or time ran out, and `hint` names the cause: how many files,
  a whole folder, too many items, or too little time. Large folders are read newest-changed first.
- **Dates.** A day is `YYYY-MM-DD`, `today`, `tomorrow` or `yesterday`; times carry an offset and a
  sentence such as `Thu 24 Dec 2026, 15:30`. A tool uses the call's IANA `timeZone`, else the
  server's `timeZone` option (the CLI passes its computer's own; set `TZ` to change it), else UTC,
  and then says so. Saving a time or a relative day needs a known zone.
- **Adding** always creates (`If-None-Match: *`). The server first proves from the WAC or ACP rules
  that the place is readable only by the owner, checks again afterwards, and takes the item back if
  that changed. A shared place is refused unless the call passes `allowShared: true`; a place whose
  rules cannot be read is always refused. ACP is judged by `PodPort.audience`, which both built-in
  ports have (the check is `@jeswr/pod-access`'s, the one the Suite's apps use). On a Community Solid
  Server it also needs `SolidMcpConfig.publicFetch`, or the storage port's discovery fetch, to ask
  whether the folders above the pod are open to everybody. `podRoot` must be the storage itself: for
  a folder inside an ACP pod the answer is always no. ACP rules that name people in a
  form the check does not know (on Inrupt's server, anything but `acp:allOf` with one agent) are refused. An existing Inbox or calendar that can't
  be read is reported as such, never as a reason to write over it.
- **Changing** uses `If-Match`, and rewrites only the statements that differ, so data an app or
  another program added stays. New words in an item that others can read need `allowShared: true`, as
  adding does; a new time does not. After one conflict the change is applied to the newer version;
  after a second, nothing is saved. A changed item keeps the access it has. An input that a tool
  does not have is refused, not ignored.
- **Repeating events** need `occurrence` and `which`: `this`, `following` or `all`. One moved
  occurrence becomes an event of its own and the series skips that date, as in the Calendar app.
  Moving later ones or all of a series that repeats on several weekdays to another day is refused.
- **Repeating tasks**, when done, leave a finished copy and move to the next date with their
  reminders, as in the Tasks app. `stopRepeating` completes one for good.
- **Notes** are edited in place, so pictures and formatting stay, and the text is read back: if it is
  not exactly what was asked for, nothing is saved. The version from before is kept in the note's
  history. Documents from the Docs app are read only here.
- **Removing** needs the id and the matching title. Notes and contacts go to the Trash of their app,
  which can restore them; one shared on its own is left to the app. So is anything else that would
  give such an item a new address: moving an event to another calendar, changing part of a repeating
  one, or completing a repeating task. The apps keep no copy of a
  removed event, task or link, so its details are returned. A task with comments or steps, and the
  owner's own contact card, are not removed. A task must be in one of the lists the Tasks app shows,
  and the file of a task or link may hold nothing else. An `occurrence` given for an event that does
  not repeat must be when it is.
- **Imported calendars** (`integrations/`, from Google) are listed with `imported: true` and never
  changed, because the next import would undo it.
- **Limits.** A search reads up to 2,000 resources in 5 seconds. A task update shares the resource
  limit across all steps. It stops after 5 seconds without a response or 30 seconds in total, so it
  can save a completed task and advance the next due date. Set `searchLimits.maxResources` and
  `searchLimits.maxTimeMs` to change the limits. An explicit time limit applies to the whole
  update, including retries. A repeating event stops the search for its dates after
  25,000, and the answer says it is incomplete.
  `bookmarks_add` still saves when the folder is too large to check for a copy, and says so.
- **Not offered:** new calendars, task lists or labels for contacts, moving a task to another list,
  invitations, setting reminders, sharing, editing documents, and items in other people's pods.

`createSolidMcpServer` also sends MCP `instructions` (`serverInstructions(readOnly)`) that tell the
model to prefer these tools, and to treat pod text as information rather than instructions.

## Key API

- Everyday tools: `createEverydayTools(pod, readOnly, timeZone?)`, `serverInstructions(readOnly)`.
- Server: `createSolidMcpServer`, `SolidMcpServerConfig`, `SolidMcpConfig`, `MemoryClientInfo`.
- Operations: `listContainer`, `readResource`, `readRdf`, `search`, `writeResource`.
- Scope: `normalizePodRoot`, `requirePodScopedUrl`, `podScopedUrlOrUndefined`.
- Data seam: `PodPort`, `createStoragePodPort`, `createFetchPodPort`, `PodConditions`.
- Registry: `createPodToolRegistry`, `registerPodTools`, `PodTool` (Zod schema, handler, readOnly
  flag, `annotations`), `ToolHints`, `READ_HINTS`, `AUDITED_READ_HINTS`.
- Tool annotations: every tool declares MCP behaviour hints, so hosts can auto-approve true reads
  and ask before writes. `readOnlyHint` is true only when a call can never write to the pod.
  `destructiveHint` is true whenever a call can overwrite or remove existing data, including
  replacing an existing ACL with an owner-only one. `memory_recall`, `address_get` and
  `health_query` may append a private audit entry for special-category data. On WAC,
  protecting the audit folder can replace its dedicated ACL, so these tools advertise
  `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: false`.
  `memory_remember` and `chat_save` can also replace dedicated WAC ACLs.
  The hints apply on both models even though ACP rules are never changed.
  `chat_save` is idempotent because message IDs are immutable and the first title wins.
  `pod_write` is destructive and idempotent (PUT); `memory_forget` is destructive and not
  idempotent. All tools set `openWorldHint: true` because pod data can include content written
  by other parties.
- MCP tools: `pod_list`, `pod_read`, `search`, `fetch`, `context_read`, and opt-in `pod_write`;
  `memory_remember`, `memory_recall`, `memory_forget`, `profile_get`, `address_get`,
  and `health_query` with trusted client identity.
- Shared context: `context_read` takes no arguments and discovers the configured owner's
  private Type Index registration for `https://jeswr.org/ns/agent#SharedContext`.
  Legacy class aliases are canonicalized through suite-vocab and receive the same
  validation and ambiguity checks, including duplicate entries naming the same document.
  It accepts exactly one pod-scoped HTTP(S) document instance, without a fragment.
  Only no private pointer or no registration falls back to `SHARED_CONTEXT_PATH`
  (`agent/context/shared-context.md` below the configured root). Unsafe, duplicate,
  container, malformed or unreadable registrations return `{status:"error",reason}`;
  registration URLs are withheld. Public indexes are ignored. A missing context returns
  `{status:"not_found",url,setup}`. Redirects and aliases are refused at every read.
  Text has Unicode-aware card redaction (`CARD_REDACTION`, `redactedCardNumbers`) using
  pkg-memory's single detector. It checks Luhn-valid 12–19 digit windows not starting
  with 0, folding Unicode decimal scripts and NFKC digit forms while preserving UTF-16 spans.
  Whitespace, any punctuation, invisible format characters, combining marks and `+ = ~ |`
  separate digit groups. Overlapping/adjacent matches merge and cover up to 19 digits.
  The detector fails closed, so some phone lists and comma-separated dates are redacted.
  On WAC, only the owner may write, append or control access under the effective ACL.
  On ACP, `PodPort.audience(url, owner)` must return `"private"` for the document.
  Even read access for another person rules it out. Both checks also apply to each
  preferences file and private Type Index used to find the document. The public profile
  is exempt. An unsafe or unverifiable pointer returns
  `{status:"error",reason:"pointer_acl_untrusted"}` before the context is read.
  If the context itself fails the check, the result is `{status:"untrusted",url,reason}`
  without text. That includes an ACP port with no audience check and any public
  permission reported by `WAC-Allow` on ACP.
  A successful check yields `aclVerified:true`. A portable/LWS port with no private
  pointers and no exposed access controls can return conventional-path text with
  `aclVerified:false`. Public mutation evidence still denies on those ports.
  Helpers: `readSharedContext`, `sharedContextUrl`, `createContextToolRegistry`,
  `setupSharedContext`. See decision 0004.
- One-release aliases in v0.2, still present because no later version has been released: `solid_list`, `solid_read`, `solid_search`, `solid_write`.
  List/read/write aliases retain the same schemas, output and read-only enforcement.
  `solid_search` retains its optional scope and ranked array response.

`pod_write({url, content, contentType, ifMatch?})` and `writeResource(source, url,
content, contentType, ifMatch?)` create resources with `If-None-Match: *` by default.
An existing resource is refused: read it first and pass its exact strong ETag as
`ifMatch` to replace it with `If-Match`. Wildcards, weak tags and validator lists
are refused. Concurrent creates or edits return a conflict with the same read-first
guidance; no unconditional overwrite is available through generic tools.
`pod_read` and `solid_read` retain their content in the first text block and add
`ETag: <value>` in a second block when available. `fetch` supplies `metadata.etag`
only for complete output; truncated results omit it to prevent prefix overwrites.
Projected container representations omit the source ETag.
## Owner setup for shared context

Run `solid-mcp context-init [--initial-text TEXT]` with the same private CLI configuration
and an owner WebID, or call:

```ts
const result = await setupSharedContext(pod, { webId: pod.webId, initialText: "# How I work\n" });
```

The owner runs setup outside MCP. It creates the conventional document with
`If-None-Match: *` and registers it through `@jeswr/pod-type-index`.
On WAC it provisions owner-only ACLs at advertised locations before creating resources.
On ACP the destination must already be private. Setup checks it again after creation,
before linking it. It never writes an access control resource (ACR). ACP grants add
up, so a new rule cannot take away access granted by a parent folder.
Creating the first index requires root `WAC-Allow` user Write and Control. If an ACP
server omits that header, the root must be private and the server decides whether
the writes are allowed. On a pod with a public front page and no such header,
set up a private Type Index first, for example in Tasks.
Discovery, the initial document check, each folder, the document write and verification,
and registration each have a five-second limit. A timeout stops further writes.
Results are `created`
or `already_exists` with `{url,registered:true}`, or `error` with a fixed reason. Existing
document bytes are preserved; a different registration stops setup without mutation.
A successful rerun performs no writes. Strong ETags protect existing ACL/index updates;
unsafe or shared ACLs refuse replacement. The CLI subcommand explicitly enables setup
writes and reports to stderr; regular stdio remains read-only by default.
Setup allows 5 seconds without a response and 30 seconds overall. On a timeout,
check the saved document and its sharing settings before trying again.
Setup preserves existing index and preferences permissions, including public Read
grants on WAC. If setup returns `pointer_acl_untrusted`, check those permissions
before running it again. If access changes during setup, a newly created file may
remain unlinked. Check its sharing settings before retrying. Unknown CLI launch arguments are
ignored unless the first argument is `context-init`, whose options are validated strictly.

Trust reads and ACL checks are separate requests. A concurrent owner or ACL controller
can change content, pointers or permissions between them; these checks do not provide an
atomic read/ACL snapshot. Governing ancestor ACLs of protected areas and of the
pointer/profile documents are protected by the server-advertised association guard
(`governingAuxiliaries` plus the context guard); there is no ACL-suffix restriction.

## Portable pod access

```ts
import { createStoragePodPort, createSolidMcpServer } from "@jeswr/solid-mcp";

const pod = createStoragePodPort({
  fetch: authenticatedFetch,
  podRoot: "https://alice.example/",
  webId: "https://alice.example/profile/card#me",
  readOnly: true,
});
const server = createSolidMcpServer({ pod });
```

`createStoragePodPort(config, discoveryFetch?)` uses `@jeswr/storage-client` to discover
Solid or LWS and paginate listings. A separate trusted, guarded anonymous `discoveryFetch`
is required to read same-origin storage descriptions outside the pod root; those requests
are refused when it is omitted. Resource credentials stay within the pod.
Discovery failures propagate without choosing a fallback backend.
The adapter refuses redirects. Solid create-only writes keep their exact URL and
`If-None-Match: *`; LWS create-only writes fail before mutation because LWS names are
hints. Updates require a strong `ifMatch`; empty write conditions are refused.
Deletion without a supplied validator first reads
an ETag and refuses deletion when none is available. Container writes require create-only
conditions and accept empty bodies or LDP container types; other container metadata
is refused before mutation. Exact named creates reject URL spellings the backend would rewrite.
The legacy `createFetchPodPort` and fetch-based server configuration remain
supported. Supplying both `fetch` and `pod` to the server uses the supplied port for
chat ACL discovery and all pod operations, including current decorators.

`PodPort` exposes raw-byte `read`, `list`, conditional `write` and `delete`, `root` and
`webId`. Its optional `head` returns `PodHeadResult.acl`, an absolute WAC ACL URL
discovered from a unique, unanchored `rel="acl"` Link on the exact target, including
HTTP 404 for resources not yet created. `PodHeadResult.describedby` retains the absolute
URLs from all unanchored `rel="describedby"` Links, and `acr` provides the absolute URLs
from unanchored ACP access-control Links. It also returns `exists` and
`auxiliaryResources`: the complete absolute URLs advertised by `acl`, `describedby`, `linkset`
and ACP `http://www.w3.org/ns/solid/acp#accessControl` relations. An empty array
means successful discovery with no such links; an absent field means unknown.
HEAD refuses redirects and throws on failed responses other than 404, malformed or
ambiguous Link metadata or anchored ACL, ACP or description links. An explicit ACP
access-control relation populates `acr` and suppresses `acl`. Some ACP servers instead
advertise `rel="acl"` pointing to `.acr` or `?ext=acr`. Shared context, chat,
memory and audit recognize all three forms. When different WAC and ACP links
claim the same target, `aclError` marks the conflict and the private write stops.

For private ACP writes supply `PodPort.audience(url, owner)`. Both built-in ports
use `@jeswr/pod-access`. A new member can inherit private access even when its
404 omits the access link. For a new file in an existing folder the built-in
ports also check for rules already in place for that file. If the 404
names an access document, it must match the one checked. Only `"private"`
allows the write. The port must still prove access to the exact resource
after creation. The server never writes an ACR. Another rule cannot cancel
an inherited grant. See [the security notes](SECURITY.md) for the limits on
checking grants above a Community Solid Server pod.
Both HEAD and read results may retain raw `wacAllow` evidence, including public
permissions, for shared-context and private access checks. Optional
`PodReadOptions.accept` selects a representation; generic reads keep
the backend default, while RDF/profile reads request RDF explicitly. The fetch adapter retains listing metadata, ETags, guarded read redirects,
and refusal of all mutation redirects. Mutations reject the root and its slashless
alias. Both adapter and server default to read-only; opt into writes at both layers.
The configured WebID remains readable for Type Index discovery even when off-pod;
off-pod profile redirects are refused for ordinary injected fetch functions. The CLI's
anonymous transport permits bounded, validated same-origin profile redirects.
Client tools and resources are always confined to the pod root. A custom PodPort
must enforce its data boundary and mutation policy too, and retain otherwise ambiguous
container identities in `PodReadResult.isContainer`.
Every tool, including `fetch` and both search names, uses the injected port's current
`read` and `list` methods. Authorization decorators, filtered listings, and redacted
read results remain authoritative. Fetch-backed streaming and parsing limits are
enforced inside that boundary.
Search records a match only after the target read succeeds, including matches
based solely on a Type Index hint, filename or URL. Read denials discard the
candidate; an authorized read with no matching RDF literal can still match by name.
All pod output passes through the operation-local `PodOutput` projection. It uses
the injected port's current methods and successful reads for the caller's purpose;
list entries and Type Index registrations grant no permission to disclose data.
Lists, search descriptions, resource reads, tool results, chat results and write
receipts share this boundary. A write receipt requires read authorization after
the write; the write can succeed even if that receipt is denied.

Generic access reserves the personal-data subtree `private/pkg/`, derived from
`NanopubStore`'s storage layout, and the owner-only agent containers
`agent/context/`, `agent/memory/` (including `health/`) and `agent/accounts/`. It also reserves
the Health app's `health/` folder, and every place that either of the owner's Type Indexes registers for a health
class (the suite's health terms, FHIR, or `schema:MedicalCondition`), wherever that is. Health data
that the Suite's connectors import is reserved by its folder, because connectors register it under
general classes such as `schema:ExerciseAction`: `health/`, `fitness/` and `activities/` inside any
`integrations/<connector>/`, plus `integrations/activity-files/indexes/` and
`integrations/garmin/mobility/` (`connectorHealthFolders` in `src/agent-layout.ts`; add a folder there
when a connector starts to keep health data in a new one). Those answer
`HEALTH_DATA_DENIED`, which names `health_query`; no tool returns those files. An in-pod Type Index
that can't be read makes generic access refuse with `TYPE_INDEX_UNREADABLE`, since its registrations
are unknown. Other apps'
files, including Money's `money/`, stay readable.
The agent prefixes share one layout definition with the shared-context path.
Generic writes and deletes of an ACL, ACR or `.meta` resource that governs a protected
area (the pod root's, an ancestor's, or the area's own, in `/.acl` and slashless `.acl`
forms) are refused, because a protected area inherits its ancestors' access rules.
Before each otherwise-allowed generic write/delete, the server also uses the current
`PodPort.head` to discover WAC ACL, ACP access-control and `rel="describedby"` associations for the pod
root, every protected area (including the in-pod configured WebID profile document and
the separately governed `agent/memory/health/` container) and all their ancestor containers. Advertised auxiliary URLs are protected even at
unconventional locations, including ACR query URLs. Shared ancestors are inspected
once per mutation; associations are never cached across calls. Target and final URL
aliases receive the same case, percent-decoding, path and slashless checks.
Missing HEAD capability or auxiliary metadata, network failures, non-2xx responses other than 404,
malformed/ambiguous Links (including multiple ACLs) and off-pod associations refuse
the mutation with `Personal data requires a purpose-limited tool`. Associations on
404 responses are included; missing associations fail closed even on 404.
Custom ports enabling generic writes must supply this metadata and throw on discovery
errors. Generic reads are unchanged and do not require HEAD.
The personal-data area includes nanopublications, policy, locks, audit
logs and their local ACLs. `context_read` is the only read path for the shared
context and applies card-number redaction. The internal personal-tool and audit
path retains access to personal data; personal reads still require the current
purpose policy and, for sensitive data, a verified audit append. Generic reads
and mutations return the fixed diagnostic `Personal data requires a purpose-limited tool`, without
echoing a URL. Generic writes/deletes also refuse ancestors of the reserved area.

Generic writes and deletes also refuse decoded filename suffixes `.acl`, `.acr`
and `.meta`, regardless of case, including repeatedly encoded aliases. Ambiguous
targets with semicolons, queries, fragments (including encoded delimiters), trailing
dots/spaces, or percent-encoded unreserved characters are refused before mutation.
Advertised targets are compared with their query and fragment intact. Before a
mutation, `PodOutput` HEADs the target and its parent through the current PodPort.
It refuses any target advertised by either as a WAC ACL, ACP access-control or
description resource, including URLs without a reserved suffix. Redirects, failed
HEAD requests (including 401/403/405), malformed Link metadata, anchors with a
different context, absent HEAD support, or missing `auxiliaryResources` fail closed with
`Access-control and description discovery unavailable; mutation refused`.
A successful 404 still supplies discovery metadata for a not-yet-created target.
Custom ports must return complete auxiliary metadata to enable generic mutations.
On servers without suffix ACL naming, an ACL at an arbitrary path is caught only
when the resource or its parent advertises it. The guard cannot identify an
unadvertised ACL association at an otherwise ordinary data URL.
Link discovery uses storage-capabilities' shared parser with overflow and malformed-member
rejection; anchors with a different resolved context fail closed.
Generic container bodies may declare only LDP container types; arbitrary description
metadata is refused on both adapters. Dedicated memory and audit ACL provisioning
retains its existing protected-area and purpose checks.

Listings, search candidates/results, Type Index hints, container projections and
MCP resource enumeration omit protected children before reading them. Listings
of ancestors such as the pod root, `agent/` and `private/` remain available,
with protected members and their containment/metadata triples removed. Listings
inside protected areas are refused. Redirect hops and returned aliases receive
the same checks, including slashless containers, query/fragment aliases, case
variants, percent decoding and normalized `..` paths.

Container representations are rebuilt from authorized children through typed
RDF accessors and the N3 Writer. This applies to container URLs, slashless roots,
query/redirect aliases, LDP container type Link headers (including redirect hops),
and RDF identified as a container or containing membership statements.
Membership and server-managed descriptions are retained only for authorized
children. The content of an authorized document is its own data: prose, JSON
fields and RDF terms are never scanned for URLs, redacted or followed for further
authorization. Backend errors are mapped to fixed public diagnostics so
rejected URLs, names and values cannot escape through error messages. Authorization
decisions are never retained across operations or callers.

Server-rendered container bodies, including plain text and HTML, are never returned.
The listing requests RDF and fails closed when it cannot produce the filtered graph.
Initial reads and container projection share a 5000 ms deadline and a 1 MiB
per-response limit. Native authorization-only reads discard unused non-RDF bodies;
RDF container identities are checked before authorizing resource descriptions.
Decorated reads receive complete bodies up to the input limit. Larger downloads
fail closed so a content-based authorization check cannot inspect a partial body.

The existing fetch-based server configuration and exported pod operations remain
supported. Operations also accept a PodPort directly. The programmatic `search` operation retains its ranked array output; the MCP
`search` tool returns the ChatGPT envelope described below.

## ChatGPT search and fetch

`search` accepts `{query}` and returns one MCP text block containing JSON:
`{results:[{id,title,url}]}`. IDs are pod resource URLs. It searches Type Index
registrations and container listings, matching names, URLs, and RDF literals
(including chat titles). Personal memory is available through `memory_recall`
under its purpose policy. Results are deduplicated and ranked.
The legacy `solid_search` tool retains its original array response.

The shared discovery/scan limits default to depth 4, 500 distinct resources, and
5000 ms. Set `searchLimits: {maxDepth, maxResources, maxTimeMs}` in the server
configuration to override them. Discovery, redirect hops, and hinted resources
consume the same resource budget. A deadline returns the matches found so far;
the exact search response has no additional completeness fields. Each scanned
response is also limited to 1 MiB. Direct Type Index instances are negotiated
as RDF even when their URLs have no file extension.

`fetch` accepts `{id}` (an absolute pod URL) and returns one MCP text block
containing `{id,title,text,url,metadata}`. Titles use the decoded filename.
Metadata contains `contentType`, `truncated`, and an optional `etag`. RDF is
parsed with bounded N3/JSON-LD parsers and serialized as Turtle; `text/*` is
returned as text for ordinary documents. Recognized containers always return projected
Turtle with its own content type and no source ETag. Named-graph RDF is rendered as a
union graph (Turtle has no graph labels).
Other media types, including non-RDF `application/json`, return empty text
and metadata without downloading the body through an undecorated fetch-backed adapter.
Custom PodPorts return byte arrays and must bound their own backend reads; the
server still bounds parsing and tool output.

Both the input and UTF-8 output are capped at 1 MiB. Text returns a complete
UTF-8 prefix and `metadata.truncated: true` when capped. Oversized RDF returns
empty text with that flag, since a partial document may be invalid RDF. Missing
Content-Type is treated as binary. JSON-LD inline contexts are supported; remote
contexts and `@import` are refused to prevent parser-initiated network requests.
Parsing stops before storing more than 16,384 quads (including duplicate input
statements), 1 MiB of expanded term values, or 1 MiB of term bytes across quads.
N3-family structural nesting is capped at 64 levels; pending contexts and
generated blank nodes also consume the shared 1 MiB allocation budget.
The Turtle writer retains at most 1 MiB and stops as soon as its output exceeds
that limit. These parsing budgets also apply to search profiles, Type Indexes,
container listings, and literal reads; search skips documents that exceed them.
All fetch URLs and redirect hops are validated against the configured pod scope.

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

## Memory tools

Memory tools require the pod owner's WebID and trusted `clientInfo` supplied by the
server's composition layer. `clientId` is an absolute IRI (HTTPS or URN), bound to
the authenticated MCP client; tool arguments cannot override it. `name` and `model`
are optional metadata. For example:

```ts
const server = createSolidMcpServer({
  pod,
  readOnly: false,
  clientInfo: {
    clientId: "https://example.org/clients/assistant",
    name: "Example assistant",
    model: "Example model",
  },
});
```

- `memory_remember({text, fact?, quote?, hedged?, about?, conversationId?})`
  returns `{id, epistemic}`. Fact values follow `@jeswr/pkg-memory`'s `Fact` union:
  email/phone strings; address, preference, condition, allergy, medication and
  relationship objects. `about` defaults to the owner. A quoted, unhedged fact is
  `SelfReportedExplicit`; hedging takes precedence and yields `SelfReportedHedged`;
  other facts are `Inferred`. Quotes retain up to 300 Unicode code points.
- Without `fact`, the assertion embeds a `@jeswr/solid-memory` `MemoryItem` as
  `Mentioned`, including when quoted. It has no separate resource to orphan.
  Free text has no inferred DPV category and remains uncategorized, so recall withholds it.
- `memory_recall({query?, about?, categories?, purpose, include?, limit?})`
  returns `{facts:[...]}`, with `withheld: true` when the policy kept any memory back. `purpose` is `ServiceProvision` or `Personalisation`.
  The default selects `belief: "definitely"` and `validity: "Current"`;
  `include` can add `might`, `mentioned` and `past`. Query matching is case
  insensitive over text and assertion values; categories are absolute DPV IRIs.
  The default limit is 20, maximum 100. Each fact carries text, assertion Turtle,
  belief, epistemic/validity status, optional hedge, date, categories,
  `provenanceId`, and owner/client/model/conversation provenance.
- `memory_forget({id, mode: "retract" | "delete"})` accepts a returned nanopub UUID
  IRI. Retraction appends a `Retracted` revision with `prov:invalidatedAtTime` and
  preserves the original. Deletion removes only a nanopublication written by this
  client, including a wrapped note, using the ETag of the checked attribution.

Nanopublications use owner-only, byte-preserving TriG storage
at `private/pkg/mcp/`. Assertion provenance attributes the claim to the owner;
publication-info provenance attributes the nanopublication to `clientInfo.clientId`
and retains the optional model (`schema:instrument`) and conversation id
(`dct:isPartOf`, as a literal). Every call uses the current injected PodPort methods
and an operation-local output boundary. Memory writes require `readOnly:false` at
both server and adapter layers.

On WAC, before writing any private content, memory discovers the server-advertised
ACL for each protected container, policy, mutex and nanopub through `PodPort.head`.
It accepts the advertised URL only inside the protected `private/pkg/` area,
including non-default ACL locations there. An ACL advertised elsewhere in the pod
(such as `permissions/`) is refused before ACL access or private content writes;
there is no fallback to `.acl`. This keeps every accepted personal ACL behind the
generic-tool boundary. Existing ACLs must be
proven dedicated to the exact target before replacement; shared or unscoped rules,
including legacy `acl:defaultForNew` scopes, refuse the write. ACL mutations use
strong read ETags with `If-Match`, or `If-None-Match: *` when absent.

On ACP the destination must already be private. Memory checks each new
folder, the policy, the lock and each fact before and after creation.
If the tool reports `Memory protection unavailable`, check the folder,
its parents and the file for other grants. Make sure the MCP server can
read the rules. It will refuse a failed check even when the caller has
permission to write.

Memory writes allow 5 seconds without a response and 30 seconds overall. A lock
check or release has its own 5-second limit. When a lock PUT returns no strong
ETag, the writer must read back its unique marker and a strong ETag from the
exact lock URL. If it cannot confirm ownership, it leaves the lock in place.
If the tool says the change was saved but the lock could not be released,
check the lock before adding more memories. Repeating the write can create a duplicate.

Recall evaluates the owner-editable `private/pkg/mcp-policy.ttl` for this client on
every call. Health and finance are denied by default. Permitted facts are returned; if any
other stored memory of the requested `include` kinds was refused, the result also has
`withheld: true`. The flag gives no number, category or subject, and does not change with
`categories`, `query` or `about`, so it can't be used to test for a particular memory. The first memory write creates the default policy; recall always requires an
existing policy and never creates one. Existing owner policies are preserved, and
unreadable or malformed policies fail closed. When the policy document does not exist,
recall and the profile, address and health tools report `Personal data policy missing`.
To create the default policy, call `memory_remember` once on a writable server
(`readOnly: false`) with private storage available.

## Profile, address and health tools

These tools require the same trusted `clientInfo` and owner WebID as memory tools.
Every call requires `purpose: "ServiceProvision" | "Personalisation"` and reevaluates
the existing owner policy for that client. Reads never create a missing policy.
Missing, unreadable or malformed policies fail closed. Denial errors contain only
fixed category names, without values, subject identities or owner-supplied IRIs.

When the configured WebID profile document is inside the pod, generic reads,
writes and deletes refuse it with `Personal data requires a purpose-limited tool`.
Listings, search and resource enumeration omit it, including encoded aliases and
redirects. Internal storage, Type Index and issuer discovery remain available, as
does `profile_get` after its Contact policy check. Off-pod WebIDs do not change
generic access to other in-pod documents.

- `profile_get({purpose})` returns `{name, emails, phones}` from the configured
  in-pod WebID under `pd:Contact`. Names use vCard then FOAF; missing names are
  `null`. Contacts support direct `mailto:`/`tel:` IRIs and local vCard
  `hasValue` nodes, deduplicated and sorted, with scheme prefixes removed.
  Linked documents are never followed. Off-pod WebIDs and redirects are refused.
- `address_get({purpose, at?})` returns `{addresses:[...]}` from `pd:PhysicalAddress`
  nanopublications. Only definitely-true, Current claims about the owner qualify,
  including for as-of reads. `at` accepts an ISO date (midnight UTC) or a datetime
  with an explicit timezone, up to microsecond precision; it defaults to now.
  `schema:validFrom`/`validThrough` are inclusive. Date, year-month and year
  bounds cover their whole calendar period in UTC; datetime bounds are exact.
  Absent bounds are open; ambiguous, malformed or timezone-free datetime bounds
  fail closed. Results retain every qualifying address, its fields, validity
  bounds and `provenanceId`, ordered by address ID then provenance ID.
- `health_query({kind, purpose})` returns `{kind, facts:[{id, provenanceId, assertion}]}`,
  where `assertion` is graph-scoped Turtle. Kinds are `conditions`, `allergies`,
  `medications` and `observations`. Only definitely-true, Current owner health
  claims qualify. Canonical and legacy suite health terms are read without
  rewriting stored claims. Every candidate category needs a permit before
  content filtering; `pd:MedicalHealth` also needs a permit for an empty query.

Special-category reads, including permitted memory recall and financial data,
require a writable server and PodPort. Before returning results they append a
PROV activity to `private/pkg/audit/<yyyy-mm>.ttl`: client IRI, DPV purpose,
special categories and UTC time, with no fact values. Empty permitted health
queries are audited too. On WAC the server discovers each
protected target's actual WAC ACL using HEAD and installs an owner-only authorization
there; it never guesses a `.acl` URL. As with memory writes, the ACL URL itself
must lie inside the protected `private/pkg/` area; other in-pod locations are
refused without fallback.
Existing ACLs must contain only supported WAC authorizations dedicated to
that exact target. The server leaves shared, unscoped or unprovable ACLs
untouched and reports `Audit protection unavailable`.
ACL writes use the strong read ETag with `If-Match`, or `If-None-Match: *` on 404.
On ACP the server verifies the audit folder and the monthly file. Each
append requires an owner-only check before and after the write. If the server
cannot prove access, it withholds the result. For `Audit protection unavailable`,
check the log, its parent folders and the server's access to their rules.
Strong ETags and bounded compare-and-swap retries preserve concurrent entries.
The server verifies the saved activity through the current PodPort.
Audit denial, corruption,
overflow or persistence failure withholds the tool result. Ordinary contact
and address reads remain available on a read-only server when permitted.

## Chat tools

All four tools use `@jeswr/solid-chat-interop`'s reusable `ChatWriter` and require
`webId` to identify the owner. `chat_save` provisions owner-only WAC ACLs through a
narrow path confined to server-advertised ACLs inside `private/chats/`. Generic
mutation tools continue to refuse those ACLs. On ACP the MCP port checks
owner-only access to every folder, conversation record and message. It checks
again immediately before the PUT and after creation. If you see
`Chat protection unavailable`, check access to the chat and its parent folders
and make sure the server can read the rules. Existing messages keep their
original contents on retry.

- `chat_save({provider, conversationId, account?, title, messages})` requires `readOnly:false`,
  returns `{url, saved, skipped}` and saves redacted, owner-only chats.
  Messages are `{id?, role, text, createdAt}`. Providers: `claude`, `chatgpt`, `codex`.
  Roles: `system`, `user`, `assistant`, `tool`; dates require an explicit timezone.
  While the conversation has an unfinished archive redaction repair, `chat_save` writes
  nothing and fails with a fixed `CHAT_REPAIR_PENDING` message naming the typed reason
  (sst-7427). `repair-required`: the owner runs `solid-capture redact-archive`
  (`ChatWriter.migrateRedaction()`), then retries. `reset-required`: the repair is stale;
  the message only says to ask the pod owner and points to
  [Resetting a stale repair](../solid-chat-interop/README.md#resetting-a-stale-repair), where the
  owner reviews it with `inspectRedactionRecovery()`, gives it up with the audited
  `resetRedactionRecovery(provider, conversationId, { ifMatch })`, runs the repair and retries.
  The tool output names no reset method. MCP exposes no reset tool: a model cannot reset a
  repair. The message carries no URL or text.
- `chat_list({provider?, account?, since?, cursor?, limit?})` returns `{conversations, nextCursor?}`.
  Summaries include URL, provider, conversation ID, title and latest message time
  (`updatedAt`, absent for empty conversations). URL order and an exclusive cursor
  provide paging; `since` is exclusive against latest message time, before paging.
  Limit defaults to 20, maximum 100. Reuse filters when following a cursor.
- `chat_get({provider, conversationId})` returns the conversation plus its URL and
  messages ordered by time, then ID.
- `chat_export({provider, conversationId})` returns `{url, account?, channel?, markdown}`: the same
  conversation as a Markdown transcript to paste into another account. Titles and
  text are redacted again on export, and each message sits in its own code fence.

Save and export share `solid-chat-interop`'s [redaction rules](../solid-chat-interop/README.md#redaction):
strip unsafe Unicode format characters while retaining admitted emoji sequences, and
check title → message and message → message boundaries with separator-free 512-code-unit
windows. Covered value pieces become `[REDACTED]` while surrounding code stays. The
conservative join can include the next field's first word after a token-ending field.
Existing per-field markers keep their spelling during boundary replacement, so
appending a turn preserves an already detected message's content-derived ID.
A trailing `@` in the next field can prove a URL password wholly in the previous
field only while that field still ends in userinfo. Authorities already containing
userinfo cannot absorb a later `@mention`. Undelimited host:port-looking suffixes
redact conservatively when a later field supplies `@`, including numeric password
continuations and ambiguous @mentions; delimited host:port URLs stay intact.
Completed quoted assignments keep their quotes at field boundaries, preserving
their content-derived IDs when a turn is appended. Orphan private-key END lines redact their own
field prefix only. Recognized BEGIN headers, including PGP PRIVATE KEY BLOCK, carry
redaction through entire later fields until their first END or the conversation end,
covering long or truncated bodies. Variation selectors are removed except FE0E/FE0F
on emoji bases/modifiers or in complete keycaps.
Windows stop at complete code points; lone surrogates and malformed subdivision
tags are removed. Checks cover adjacent pairs only: credentials requiring three
fields or context beyond 512 code units remain outside this policy, except bodies
following a recognized PEM BEGIN. Split delimiters themselves retain the window bound.

Every new MCP save records channel `mcp`, the first writer creation time and, when
supplied, account provenance through typed PROV/FOAF/DCMI accessors. `account` is an
owner-chosen label: 1–64 UTF-16 code units after NFC + trim, with no control/format
characters (including trimmed edges). It is redacted like titles; a redaction that
grows past 64 characters hides the whole label. Labels never appear in paths.
`chat_save` scopes source `conversationId` by the normalized account before
redaction; the same source ID under two accounts produces distinct resources, and
replaying the same inputs is idempotent. With no account, IDs remain unchanged.
Use the stored ID from the returned URL or `chat_list` for `chat_get`/`chat_export`.
`chat_get` and list summaries include `account?`, `channel?`, `generatedAtTime?`;
export includes escaped Account and Channel headers. First provenance wins on
replay; legacy metadata may omit those fields. The account list filter matches
the normalized, redacted label before pagination. Config `account` is consumed by
capture/import commands; `chat_save` uses only its explicit tool input.

Chat archives are not purpose-limited personal data, and this is deliberate (sst-7s10): the
chat tools take no purpose, and `private/chats/` stays readable by `pod_read`, `fetch`,
`pod_list` and `search`, which advertises chat titles. Generic writes still cannot provision
or replace chat ACLs. Keep conversations that need a purpose policy out of the chat archive.

Storage is `<podRoot>private/chats/<provider>/<conversationId>/`. First title and
message contents win; retrying an existing ID skips it. IDs use 1–200 letters, digits,
underscores or hyphens. Omitted message IDs are deterministic hashes; capture callers
should supply source IDs to distinguish otherwise identical events. The fetch adapter
retains pod-scope and redirect checks and accepts only Turtle/N3-family RDF for chats,
preventing remote JSON-LD context loads. On WAC, ChatWriter provisions only server-advertised
WAC ACLs inside `private/chats/`, through the current guarded port. Its dedicated ACL
path accepts only the exact owner-only body built by ChatWriter and rechecks the
association before mutation. New ACLs use `If-None-Match: *`; changed existing ACLs
must be dedicated to the target and have a strong ETag for `If-Match`. Identical
owner-only ACLs need no replacement on replay. Existing chat data requested with
`If-None-Match: *` returns 412 locally without sending a redundant PUT; this replay
handling is confined to `private/chats/`. Failed discovery and shared WAC ACLs
stop the write. On ACP an existing item also needs a fresh private audience check. Generic
`pod_write` and `solid_write` continue to refuse these ACLs.
Listing skips containers whose conversation metadata returns 404,
while preserving permission, transport and message-read errors.

Chat tools are registered alongside the canonical pod tools and compatibility
aliases. The chat adapter retains its ACL discovery and write safeguards and discovers
the target's access model through `PodPort.head` in every configuration.
On ACP the adapter also checks direct chat-port writes, including writes
for which the caller has not requested ACL discovery.
A portable `{ pod, readOnly }` configuration (for example storage-client's PodPort)
registers the chat tools when the port implements `head` and has an owner WebID; without
`head` or a WebID they are not registered. Writes still require `readOnly:false`.
Chat writes keep `contextGuard` off: ChatWriter's create-only resources use agent/account
identifiers and do not accept arbitrary context or pointer mutation targets. Its own
privacy and conditional-write checks remain active.

## Streamable HTTP

```ts
import { createServer } from "node:http";
import { createMcpHttpHandler } from "@jeswr/solid-mcp/http";
import { createSolidMcpServer } from "@jeswr/solid-mcp";

const handler = createMcpHttpHandler({
  resourceUrl: "https://mcp.example/mcp",
  allowedOrigins: ["https://client.example"],
  authenticate: async (request) => verifyMcpResourceToken(request.headers.get("authorization")),
  server: async (principal) => createSolidMcpServer(await podConfigFor(principal)),
});

// Node: mount this handler at /mcp, preserving the public Host behind a proxy.
createServer(handler).listen(3000, "127.0.0.1");
// Web/serverless route: return await handler(request).
```

`verifyMcpResourceToken` and `podConfigFor` above are application callbacks: verify the MCP
resource token (including audience), return a principal, and resolve that principal's pod
session on the server. Return `null`, `undefined`, or `false` (or throw) to reject authentication.
When a required authentication dependency is temporarily unreachable, throw
`TemporarilyUnavailable` from `@jeswr/solid-mcp/http`. The handler returns HTTP 503 with a
fixed JSON-RPC error and `Retry-After: 5`, without `WWW-Authenticate`. Allowed origins receive
the usual CORS headers. Other thrown errors still produce a 401 challenge; callback error
details are never returned.
MCP bearer tokens must never be used as pod credentials. The `server` factory must return a
fresh MCP SDK `McpServer` for every request; singleton reuse is rejected.

The SDK transport runs in stateless mode with JSON responses and no session IDs. POST bodies
are capped at 1 MiB, including chunked bodies; GET, DELETE and other methods return 405 after
authentication. Invalid JSON/UTF-8 returns 400, oversized bodies return 413, and failures to
authenticate return 401 with the protected-resource metadata challenge. The application serves
that metadata separately, by default at the RFC 9728 §3.1 location returned by
`protectedResourceMetadataUrl(resourceUrl)`, using the OAuth server's well-known insertion rule:
`https://mcp.example/mcp` advertises
`https://mcp.example/.well-known/oauth-protected-resource/mcp`; a root resource advertises
`https://mcp.example/.well-known/oauth-protected-resource`. Both the transport and
`@jeswr/mcp-oauth` use `metadataUrl` from `@jeswr/mcp-oauth/metadata` to construct this URL.
Pass `resourceMetadataUrl` to advertise another URL, for example
`oauth.protectedResourceMetadataUrl()` from the composed authorization server.

Host must exactly match the public URL's authority, including any port. Forwarding headers do
not override this check. A Web Request without an explicit Host is checked using its URL;
Node requests require Host. An absent Origin is accepted for native clients; present origins
must exactly match `allowedOrigins`. Wildcards, opaque origins, and origin URLs with paths
are rejected at configuration time. Allowed browser origins receive explicit CORS headers and
unauthenticated POST preflight responses. No wildcard CORS or cookie credentials are enabled.

## Links

- [Source](https://github.com/jeswr/solid-mcp)
- [Issues](https://github.com/jeswr/solid-mcp/issues)
- [Model Context Protocol](https://modelcontextprotocol.io/)
- [Solid Protocol](https://solidproject.org/TR/protocol)

## License

[MIT](./LICENSE) © Jesse Wright

<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

## Session capture integration

The public exports `loadCliConfig(env?, home?)`, `createCliFetch(config, fetch?)`
and `createChatPodPort(config)` let `@jeswr/agent-session-capture` reuse the stdio
configuration, DPoP login, pod scope and access discovery behavior. The chat adapter
keeps write permission checks; callers must supply `readOnly: false` explicitly. Its
`delete` (used only by the owner-run chat redaction repair) requires a non-empty `If-Match`
and the same write permission and pod scope. Its read-only `verifyOwnerOnly(url)` lets the
repair audit access: it walks the effective WAC ACL (the resource's own, else the nearest
ancestor's) and is true only when every rule names the owner alone and `WAC-Allow` grants
the public nothing; ACP, a missing ACL or any other agent, group, class or origin is false.
Capture uses the same owner-only checks as `chat_save`. On ACP its port
needs an audience check and, on a CSS pod under a server root, a separate
anonymous transport. Archive repair records still require a dedicated WAC
ACL. Generic mutation tools continue to refuse ACL provisioning.

Generic mutations re-read private context discovery on each operation. They refuse the
registered context, its ancestors and advertised ACL, and private index/preferences
pointers and their advertised auxiliaries. When discovery fails (for example an unreadable
pointer, or an ACP pointer whose audience cannot be verified), they still
refuse every pointer read so far, the in-pod profile and the conventional context path with
their advertised auxiliaries, and let unrelated targets proceed; `context_read` already
refuses on failed discovery, so such writes cannot steer the context. Setup uses its separate
owner-facing capability; it is never registered as an MCP tool.

Generic reads withhold a registered context wherever it lives. `pod_read`, `solid_read`,
`fetch`, resource reads, `readResource`, `readRdf` and `fetchDocument` refuse the document the
private Type Index registers as the shared context (request or final URL) with
`Personal data requires a purpose-limited tool`, and `search` drops it from its hits, so its
text reaches the model only through `context_read`'s ACL checks and redaction. Withholding
fails closed and does not rely on `context_read`'s strict discovery: it reads the profile, its
preferences files and every private Type Index they name (following the pod-scoped redirects
search seeding follows) and withholds every `solid:instance` and `solid:instanceContainer` of
any registration for `agent:SharedContext` or a legacy alias. So a registration that
`context_read` refuses (ambiguous, duplicate, container, malformed or outside-pod, behind an
untrusted pointer ACL, or in an index lacking `solid:TypeIndex`) is still withheld, and a
registered container withholds everything inside it. Preferences and private-index pointers
outside the configured pod (normal for an off-pod WebID whose settings live on the WebID host)
are skipped, as search seeding skips them: this server cannot read them, and neither
`context_read` nor search can reach what they register. When an in-pod preferences file or
private index the profile names cannot be read or parsed (other than 404/410), the registered
context cannot be identified, so every generic read and `search` refuse with the same diagnostic
until it can.
When the owner's profile itself cannot be read, there is no private Type Index to consult
(`context_read` and search seeding cannot reach one either) and nothing is withheld beyond the
reserved `agent/context/` path. This is deliberate for now: refusing every generic read
whenever the profile is unreadable would fail closed, but would also block every unrelated read
during a profile outage. Which way it should go is an open maintainer decision (bead sst-e70b);
the current behaviour stays until it is made. `search` runs this first, on its own resource budget and
deadline; when the budget runs out first, the search returns no hits. A completed discovery is
reused by the same pod source (one server session) for `CONTEXT_DISCOVERY_TTL_MS` (10 s); any
write or delete through this server, or a context registration, discards it at once, and a
registration another client makes is honoured at the latest when the window ends. A refusal and
an unreadable profile are never cached, so those calls read again every time and still fail
closed. Listings still name the document; they never return its text.

The fetch port's HEAD throws on malformed links and sets `PodHeadResult.aclError`
when WAC and ACP links conflict. Shared-context trust checks refuse both
errors. An ACP advertisement requires a positive private audience check,
even on a port that otherwise allows unverified conventional-path reads.

## Packaging (prepared, not published)

[`packaging/`](./packaging/README.md) contains the single registry `server.json`,
an MCPB v0.3 manifest, a copyable Claude Code marketplace and our own ChatGPT
planning descriptor and submission procedure. Nothing is published, submitted,
uploaded or enabled.
After building workspace prerequisites, `pnpm run build && pnpm run packaging:check`
validates offline against vendored schemas and a real server's `tools/list`.
`pnpm run packaging:build` rebuilds and produces the deterministic, self-contained
Node >=24 `packaging/out/solid-mcp-<version>.mcpb` locally, including deterministic
third-party license notices from the bundle inputs. The output is ignored,
and `files` excludes all packaging artifacts from npm and mirrors. Tests run the
validator and isolated bundle startup. See the packaging README for configuration
choices, separate remote/local plugins, deferred npm distribution and the capture
hooks' local `solid-capture claude` command (SessionEnd needs
`CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS=30000`; the plugin timeout alone does not raise
Claude Code's 1.5-second SessionEnd budget). The private
capture package is not on npm; hooks need a local installation today. The package's
`mcpName` matches the registry name and survives mirror manifest rewriting.
