# Security policy

## Reporting a vulnerability

To report a vulnerability, email [security@jeswr.org](mailto:security@jeswr.org) with the subject
"Vulnerability report: solid-mcp".

<!-- AUTHORED-BY Claude Opus 5.6 -->

## What this server protects

An assistant that uses this server is not trusted with the pod beyond its tools, and neither is the
text in the pod, which other people may have written.

- **Scope.** Every read, listing and write stays inside one pod root, after redirects. Ids and
  addresses that a model supplies get the same check as any other input.
- **Writes are off** unless the server is started with `readOnly: false`, and off again in the pod
  adapter. Tools create, or replace one named version (`If-Match`). Only
  `memory_forget` removes anything, and only a fact this client wrote. None changes who can see an
  existing file.
- **New items stay private.** The everyday tools prove that a place is readable only by the owner
  before saving and again afterwards. They refuse a shared place unless the call says
  `allowShared`, and always refuse one whose rules cannot be read (including ACP pods).
- **Personal data** (`private/pkg/`, `agent/memory/` including health, `agent/context/`,
  `agent/accounts/` and the owner's profile) is reachable only through the purpose-limited tools,
  under the owner's policy, with an audit entry for sensitive reads. The generic and everyday tools
  refuse these places and leave them out of lists and searches, and the everyday tools do not return
  the owner's own contact card.
- **Bounds.** Reading, parsing, recurrence and output all have limits, so a hostile file cannot hold
  a call open.

## What it cannot do

- It cannot stop a model from obeying text it reads. Tools remove invisible characters, return pod
  text only as data fields, and tell the model not to follow it. Keep writes off, or approve each
  change, if other people can write to the pod.
- `allowShared` is set by the model. The instructions allow it only when the person agreed, but the
  server cannot check that they did.
- Access checks and writes are separate requests. Someone who controls the access rules can change
  them in between; the check after saving narrows that gap but does not close it.
- Everything a tool returns goes to the assistant's provider. Contacts, notes and calendar entries
  can themselves hold sensitive details, and reading them is not audited.
