# Solid Issues

Issues is now folded into the Solid Suite's Tasks app at `/tasks/issues`. It reads and writes the same trackers and issue documents in your pod, so no data migration is needed. Set `SUITE_ORIGIN` to the suite's origin (for example `https://suite.example`) to redirect the standalone app's root to `/tasks/issues`. The redirect runs in the browser on every deploy (static export or server build): it forwards only a `tracker` query parameter (or the tracker this origin last had open) and the hash, and never redirects an OIDC callback, whether its parameters are in the query or the fragment. Leave it unset for standalone local development; `/clientid.jsonld` continues to be served for existing sessions.

> ⚠️ **Experimental — AI-agent-generated.** This project was created by an AI coding agent (Claude Opus 4.8, @jeswr's PSS agent) and is under active development. It is not yet production-hardened; review before relying on it.

An issue tracker where the data lives in **your own Solid Pod**, not a central
server. Sign in with your WebID; issues are read and written over authenticated
HTTP to a single document in your pod.

Built following the [`solid-ai-coding`](https://github.com/jeswr/solid-ai-coding)
guide (`AGENTS.md`).

## Stack

| Concern | Library |
|---|---|
| Browser auth (patched `fetch`, DPoP) | `@solid/reactive-authentication` + the issuer-from-profile `WebIdDPoPTokenProvider` (`src/lib/`) |
| Fetch + parse RDF | `@jeswr/fetch-rdf` |
| Typed Solid data access | `@solid/object` |
| Typed RDF wrappers (`Issue`, `Tracker`) | `@rdfjs/wrapper` |
| RDF terms / Turtle | `n3` |
| UI | Next.js (App Router) · Tailwind · shadcn/ui · react-hook-form + zod · `@jeswr/suite-ui` toasts |

## Data model

Issues use the **W3C workflow ontology** `wf:`
(`http://www.w3.org/2005/01/wf/flow#`) + Dublin Core Terms — the SolidOS
issue-pane model, so the data interoperates with the wider ecosystem. State is
carried by `rdf:type` (`wf:Open` / `wf:Closed`). Rationale and the full mapping:
[`decisions/0001-issue-tracker-vocabulary.md`](./decisions/0001-issue-tracker-vocabulary.md).

Storage is **one document per issue** in an `issues/` container, beside a
`tracker.ttl` config document — so each issue can carry its own ACL. Priority and
labels are `wf:issueCategory` classes; comments are `wf:Message` (`sioc:content`)
fragments; the assignee group is a `vcard:Group`. Writes are conditional `PUT`s
(`If-Match`) per issue, so a concurrent edit surfaces as a recoverable conflict.
A SHACL shape (`shapes/issue.ttl`) validates the model in CI.

## Sharing & cross-pod (milestone 2)

- **Share** a tracker with another person by WebID (view or edit) — managed via
  Web Access Control, with ACP (Inrupt ESS) supported through the access-control
  converters. The owner always keeps control (fail-closed).
- **Discovery**: the tracker is registered in your **public type index** so others
  can find it; `resolveTracker(webId)` falls back to the conventional pod path.
- **Open another pod's tracker** by WebID; read-only access is detected from the
  `WAC-Allow` header and the UI adapts.
- See [`decisions/0002-sharing-and-discovery.md`](./decisions/0002-sharing-and-discovery.md).

## Priority, labels, comments, per-issue sharing & teams (milestone 3)

- **Priority** (high/medium/low) and **labels** on issues, shown as badges/chips
  and filterable.
- **Comments** thread per issue (`wf:Message`).
- **Per-issue access control**: share a single issue, or the whole tracker
  (the container cascades via `acl:default`), with named WebIDs.
- **Teams**: define a `vcard:Group` of members; assign issues to the team and
  grant the team access (`acl:agentGroup`).
- See [`decisions/0003-per-issue-documents-and-advanced-features.md`](./decisions/0003-per-issue-documents-and-advanced-features.md).

## Develop

```sh
npm install
npm run dev      # in-memory CSS on :3000, seeds alice/bob + prints creds, app on :3200
```

Open http://localhost:3200 and sign in with the printed WebID.

> **Port note:** the dev script and tests default to CSS on `:3000` (per the
> guide). If `:3000` is occupied, override the test port — the app uses an
> issuer-from-profile auth provider, so it is not tied to `:3000`:
> ```sh
> IT_CSS_PORT=3100 IT_CSS_BASE=http://localhost:3100 npm run test:e2e
> ```

## Test

```sh
npm run typecheck   # tsc --noEmit
npm test            # Vitest — data layer unit/integration (src/lib)
npm run test:e2e    # Playwright — golden path against a real local CSS (popup login)
npm run test:css    # Vitest — WebSocketChannel2023 live board + LDN inbox against an in-memory local CSS
npm run build       # next build
```

## Views & productivity

- **Eight views** — List, Kanban board, Epics, Backlog, Timeline (Gantt),
  Calendar, Dashboard, and Workload (persisted choice; keyboard l/b/e/d/t);
  the board groups by **status** (To Do / In Progress / Done) or **priority**,
  with drag-and-drop between columns and per-column quick-add; the workload
  view buckets each assignee's open points by due week against an adjustable
  weekly capacity, flagging overload and overdue work.
- **Projects (workspaces)** — several trackers per pod, each a self-contained
  container with its own issues, sprints, and sharing; switch or create from
  the header, discovered via the public type index.
- **Sprints & backlog** — story-point **estimates**, drag-free ranked ordering,
  sprint planning, start/complete with unfinished work released back to the
  backlog, a **velocity** report (done vs committed, snapshotted at
  completion), and a **sprint burndown** (issues stamp their completion time,
  charted against the ideal line).
- **Issue types** — Epic / Story / Task / Bug with Jira-style colored badges;
  the **Epics view** rolls up child progress per epic with add-to-epic.
- **Dashboard** — stat cards (incl. overdue), status/type/priority charts,
  per-assignee workload, velocity, created-per-week.
- **Automations** — built-in "when X then Y" rules (auto-complete parents,
  escalate overdue issues), applied client-side — pods have no server compute.
- **Custom fields** — per-project typed fields (text, number, date, link,
  select) on every issue; modelled as RDF properties with SKOS option sets, so
  the data stays self-describing for other apps.
- **People as contact cards** — assignees, authors, team members and
  collaborators render with profile names + avatars resolved from their WebID,
  never raw IRIs.
- **Workflow statuses** in addition to open/closed; status badges on every card.
- **Search** + **multi-facet filters** (priority / label / assignee / state) +
  **sort**; **saved views** to remember filter presets; a **JQL-style query
  syntax** in the search box (`status:done p:high label:auth due:overdue
  sort:-due` + free text). Tokens are case-insensitive and AND with the menu
  filters, except `is:`/`state:` and `sort:`, which override the state tab and
  sort dropdown so a pasted query is self-contained.
- **Bulk actions** — multi-select to close / reopen / delete many at once.
- **Command palette** (⌘K) and keyboard shortcuts (c, /, b, l).
- **Issue detail view**: metadata, description, activity timeline, **comments**
  with **@mentions**, **attachments**, and **sub-tasks / dependencies**
  (parent, blocked-by, blocking).
- **Real-time live-sync** — changes by collaborators (or another tab) appear
  without a reload (Solid Notifications, with a polling fallback).
  `@jeswr/pod-notifications`' shared `watchInvalidations` owns discovery, Solid WebSocket/StreamingHTTP, LWS
  push, legacy NSS, reconnection and cleanup. The board watches membership and
  each loaded issue's edits; first connection and reconnect resync refresh it too.
  Polling checks ETags/membership every 25 seconds, with an initial reconciliation.
  Push remains restricted to the user's own pod roots and service origins;
  foreign services and missing browser transports fall back to polling without repeated
  discovery. Trackers outside the user's own roots use a poll-only watch bounded to the
  tracker's origin. When storage metadata cannot be discovered, periodic full-refresh hints
  keep that already-readable tracker current every 25 seconds. HTTP/WS requires a development
  build and literal loopback destinations.
- **Dark mode** (system / light / dark), responsive, overdue highlighting.

## Roadmap (future)

A pod SPARQL endpoint to replace the N+1 listing fetches; richer custom workflows.
