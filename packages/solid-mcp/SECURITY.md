# Security policy

## Reporting a vulnerability

To report a vulnerability, email [security@jeswr.org](mailto:security@jeswr.org) with the subject
"Vulnerability report: solid-mcp".

<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY Codex GPT-6 -->

## What this server protects

An assistant that uses this server is not trusted with the pod beyond its tools, and neither is the
text in the pod, which other people may have written.

- **Scope.** Every read, listing and write stays inside one pod root, after redirects. Ids and
  addresses that a model supplies get the same check as any other input.
- **Writes are off** unless the server is started with `readOnly: false`, and off again in the pod
  adapter. Tools create, or replace one named version (`If-Match`). Two
  remove. `memory_forget` removes a fact, and only one this client wrote. `item_remove` removes one
  event, task, note, contact or saved link: notes and contacts move to the Trash of their app,
  while events, tasks and links are gone for good. It takes only an item of that kind from
  where its app keeps them, whose title matches the one given, and refuses a task or link whose file holds anything
  else. None changes who can see an existing file, and an item with sharing of its own is not moved
  or copied.
- **New items stay private.** The everyday tools prove that a place is readable only by the owner
  before saving and again afterwards. They refuse a shared place unless the call says
  `allowShared`, and always refuse one whose rules, WAC or ACP, cannot be read. One thing they can't see: on a
  Community Solid Server with ACP, rules above the pod that let in signed-in people or one other
  person. They do ask whether those rules let in the public. New words
  in an existing event, task, note, contact or link get the same check from every update tool. A
  change of date, time, length, repeat, priority or archive state, and ticking a task or list item,
  do not: whoever can read the item already sees the change, without being asked about.
- **Chat, memory and audit writes** require owner-only access. There is no
  `allowShared` option for them. On WAC the server protects the exact target
  using its advertised ACL. On ACP it checks the existing rules with
  `@jeswr/pod-access`. It never writes an ACR because a local rule cannot undo
  an inherited grant. The same limits on detecting grants above a Community
  Solid Server pod apply. Check those server rules before using a pod for
  private data. Keep anonymous probes separate from the authenticated pod session.
  A missing or inconclusive check stops the write. Sensitive results also
  require a verified entry in a private audit log.
- **Access can change during a write.** The server checks again after writing.
  If that check fails, someone else may already have seen the data. For a
  newly created file, the server attempts a conditional delete only with a
  strong ETag from the PUT, and checks that the same URL now returns 404.
  Community Solid Server can omit that ETag. A later read could identify a
  different writer's copy. In that case, or after an append, the server leaves
  the file in place. If you see a warning, check both the file and its parent
  folders before trying again.
- **Shared context.** On ACP, `context_read` and owner setup require a private audience
  for the context, its private Type Index and any preferences file. Even another reader
  rules it out. The same limits on checking grants above a Community Solid Server pod
  apply here. Setup checks access before and after creation and never writes an ACR.
  On WAC only the owner may write, append or control access. A port that exposes no
  access controls or private pointers can return the conventional file with
  `aclVerified:false`. Treat that text as unverified.
- **Personal data** (`private/pkg/`, `agent/memory/` including health, `agent/context/`,
  `agent/accounts/` and the owner's profile) is reachable only through the purpose-limited tools,
  under the owner's policy, with an audit entry for sensitive reads. The generic and everyday tools
  refuse these places and leave them out of lists and searches, and the everyday tools do not return
  the owner's own contact card.
- **Health files** are closed to every tool, for reading, listing, searching and writing. `health_query` answers only
  from facts saved in assistant memory. They are the Health app's `health/` folder, wherever the
  owner's Type Indexes register health classes, and what the Suite's connectors import as health
  data, whatever class it is registered under: `integrations/*/health/` (Google Health, Fitbit,
  Garmin, WHOOP, Apple Health, Google Takeout), `integrations/*/fitness/` (Strava workouts),
  `integrations/*/activities/` and `integrations/activity-files/indexes/` (activity files), and
  `integrations/garmin/mobility/` (rides described with their heart rate). If a Type Index in the
  pod cannot be read, generic access stops, and says so, until it can.
- **Bounds.** Reading, parsing, recurrence and output all have limits, so a hostile file cannot hold
  a call open.

## What it cannot do

- It cannot stop a model from obeying text it reads. Tools remove invisible characters, return pod
  text only as data fields, and tell the model not to follow it. Keep writes off, or approve each
  change, if other people can write to the pod.
- `allowShared` is set by the model. The instructions allow it only when the person agreed, but the
  server cannot check that they did.
- `item_remove` checks that the title given is the stored one, which guards against removing the
  wrong item. The model supplies both the title and `which` ones of a repeating event to remove, so
  the server cannot check that the person asked for it. Approve each removal, above all of events,
  tasks and links, which nothing can bring back.
- `pod_write` does not check who can read the place it writes to. An assistant can copy text it read
  into a folder that other people can see.
- Other apps' files are readable, Money's included. So are rides and journeys that Strava imports as
  travel (`integrations/strava/travel/`: name, time, distance, no heart rate).
- A health file outside the folders above that is not registered under a health class cannot be
  recognised, for example one that another app saved as a plain `schema:PropertyValue`, or a health
  detail in a note, a calendar entry or an imported message. The Type Index and each connector's
  import record still show that health data exists, and their addresses can give its kind and date.
- Access checks and writes are separate requests. Someone who controls the access rules can change
  them in between. If shared context setup detects that change after creating a file,
  it stops before linking the file. The file may still be there and accessible to others.
- Everything a tool returns goes to the assistant's provider. Contacts, notes and calendar entries
  and Money files can themselves hold sensitive details, and reading them is not audited: only
  sensitive facts in assistant memory are.
