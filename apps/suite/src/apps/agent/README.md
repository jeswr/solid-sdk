<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# Agent app: owner approval keys

Each device the owner approves agent actions from has its own non-extractable P-256 key
(`lib/keys.ts`). The private key stays in that device's IndexedDB. The public key is published
in the owner's WebID profile as a `sec:assertionMethod` Multikey with the id
`#agent-approval-YYYYMMDD-xxxxxxxx`. Approvals, control statements, mandate credentials and the
mandate status list are signed with it, and verifiers accept a signature only while its key is
still in the profile.

## Listing keys (Home, Permissions, "Signing keys")

The profile is public, so it carries no device names: naming a key "Jesse's work laptop" would
publish which devices the owner uses. Rows show the creation date taken from the key id, plus
"This device" for the key selected in local storage and "Another device" for the rest.

## Revoking a key (`lib/key-admin.ts`)

Removing a key from the profile also invalidates everything it signed. Without care, revoking
the key that signed an in-force Halt would let the agent resume. So `revokeApprovalKey`:

1. Refuses when the profile is outside the shared storage, when the key is this device's own,
   when it isn't one of the owner's approval keys, or when this device has no ready key.
2. Reads `control/`, the legacy flat `archive/`, and monthly `archive/YYYY-MM/` partitions
   with verification. New Archive controls use their creation time's UTC month; reads cover
   the 365-day lifetime with one day's margin. It fails closed if any listing is incomplete, if
   any control can't be read, or if a control signed by the key couldn't be checked (its key
   lookup failed). A control that was never valid, such as a bad signature, doesn't block
   revocation.
3. Splits a binding change that both allows and limits the agent (for example connecting an
   account while turning sending off): only the limiting part is signed again, because re-signing
   the rest would carry the permission forward. A change that disconnects an account or turns an
   action off never expires on its own, so ones past their expiry are signed again too.
4. Re-signs, with this device's key, every verified, owner-attributed, in-force control that
   the revoked key signed and that can only restrict the agent: Halt, RevokeMandate, Archive,
   and a SetBindingState that disables or disconnects an account or turns actions off. Each
   copy keeps the original claims, including the creation time, so ordering is unchanged (a copy of
   an account limit gets a standing expiry). Its
   id is `<original>.resigned-<uuid>.trig`, which names the original.
5. Verifies each copy against the current profile before storing it, and stops at the first
   failure.
6. Re-signs the permission status list (`mandates/status.ttl`) when the revoked key signed it,
   keeping every revocation bit and its validity window, and checks the copy verifies. Without
   this, the list would stop verifying and no device could grant permissions again. If the
   check or the profile edit then fails because another device removed this device's key
   meanwhile (two devices revoking each other), the previous list is put back, conditionally
   and only while it is still this device's copy, so the list stays signed by a listed key.
7. Edits the profile only after all of that. Every conditional write, including a retry after
   a conflict, refuses unless this device's key is still listed in the version being edited, so
   two devices revoking each other can't leave the profile without a key.
8. Confirms the removal with a fresh read of the profile. A failed read is reported as
   unconfirmed, not as success.

Permissive controls signed by the revoked key (Resume, a reconnect, turning an action on) are
not re-signed. A key is often revoked because a device was lost, and re-signing would turn
whatever that key signed into a statement trusted under this device's key. They lapse instead,
which can only leave the agent more restricted. The confirmation dialog states how many lapse,
and whether the current mandate was signed with the key (the agent then stops until the
permissions are granted again).

A signed removal record, which would let verifiers keep honouring statements made before the
removal, is tracked as a follow-up bead rather than built here.

## Account settings (`lib/accounts.ts`)

Disconnect, Reconnect and the Read, Triage, Draft and Send switches each sign a SetBindingState
control. The screen and the agent apply the same rules (`foldBindingControls` with a time, in
agent-model): a limit stands until a later change permits it, and a permission counts for a year.
Changes apply in signing order, so a new one is dated after every change already stored. If the last
one is dated in the future, a limit still saves and a permission asks the owner to check the clocks.
There they can replace that change: what is off now is signed again with today's date, the
future-dated controls for that account are deleted, and then the permission is signed.
The card gives the date when a permission runs out and an earlier limit would apply again. In the
last 60 days it offers to renew, which signs the same permission for another year.
The card says the agent's computer has received the latest change only when its heartbeat names that
control. Until then it says the agent may still use the account as before.

## Sharing with an auditor (`lib/share-audit.ts`)

Decision (lane lead, 2026-12-16; review dec16-L2 M4; awaiting maintainer confirmation in tracker bead sst-dw2r): "Share with an auditor" grants view access to
`proposals/` and `approvals/` as well as the `audit/` and `mandates/` containers named in spec
§10.6, because the audit tool's chain walk starts from a proposal and checks the approval that
released it; without them an auditor can't verify the trail. Proposals hold the rendered message
text and its recipients, which §5 keeps out of the audit trail itself, and the grant is inherited
(`acl:default`), so it also covers proposals and approvals made later. The share dialog says so
in plain words before anyone is added. The grant is view-only on all four containers; a failed
grant rolls back by narrowing only (it never re-issues a wider role), and the owner's own access
is never changed from this dialog.

## Answers in Chat

- **Read aloud** (`lib/read-aloud.ts`) uses only voices that are on the device
  (`localService`). A browser's other voices send the words to its maker, and an answer is about
  the owner's pod. Without such a voice the button isn't there.
- **Another answer** (`lib/another-answer.ts`) sends an ordinary message in the owner's words, so
  it is kept in the conversation and any agent can answer it. It is offered on the newest answer
  only, and not on a request to approve, which is changed on its card.
- **A deleted conversation** goes at once, with Undo (`lib/restore-conversation.ts`). All of it is
  read into this tab's memory before the first message is deleted. If a part can't be read, isn't
  known or is too large to hold, the owner is asked first instead, because it can't be brought
  back. Undo writes the files, then the newest message, then the others: the newest says whether
  the agent owes an answer, so an earlier question is never answered twice.
- **Leaving while something is saved**: every signed change (`lib/while-saving.ts`), a message on
  its way and a deletion or its Undo make the browser ask before the page closes.

## What the agent remembers (`lib/memory.ts`)

- **Requests** wait in `agent/memory/pending/`. `useApprovalWork()` reads them beside the
  proposals, and `waitingForOwner()` is the one count behind the sidebar badge and the shell's
  notifications. A request appears in Approvals and in Chat under the answer to the message that
  asked for it. It is approved one at a time, never in bulk.
- **Approve** is offered only when `readOwnerMemory` accounts for everything in the stored file
  and every category has a name here. Otherwise the card says so and offers Decline.
- **The signature** covers the stored bytes that the card was made from, both addresses, the
  owner and the agent, and lasts 100 years. `packages/agent-memory/README.md` explains why.
  Declining signs a refusal and deletes the request.
- **The Memory page** (`/agent/memory`) checks each memory as the agent does before it uses one.
  Only a memory whose approval verifies is listed as remembered, with where the owner said it.
  Everything else in the folder is under "Not approved": the agent ignores it, and nothing is said
  about where it came from, because anything that can write to the pod could have put it there.
  Adding a memory there writes the memory with its signature straight away, so it works while the
  agent is offline.
- **Forget** first signs a refusal, which covers the memory's address and beats any approval of
  anything there. So putting the files back doesn't revive it, even when another app changed the
  words first. A refusal that isn't signed by the owner's key also keeps a memory out, but the page
  says that it can't be checked. One file over 1 MiB in `approvals/` is skipped. To remember the same words again, the owner tells the agent
  again. A device without a key says that it can only delete the files, and offers to be set up.
  Then Forget deletes a leftover request, the approvals in the pod that name it, the memory (only
  the version shown) and its signature. Refusals stay. Messages that mention it stay in Chat.
  A refusal is about one memory, not its words: if another app hides an approved memory and leaves a
  copy of the words elsewhere, deleting the copy doesn't refuse the original, which is listed again
  when it comes back.
- **A request at the address of something that is kept** can only come from another app. Declining it
  would end what is kept too, so the request names that memory, or says that something is there which
  couldn't be checked. When another app has removed the memory and its signature, nothing in the pod
  shows that there was one, so there is no warning.
- **Permissions** decide whether a memory may be used. When none cover it, Approvals and Memory
  say so and offer one step: choose permissions, or add that kind of memory to the current ones.
  Only approved memories count for this, the button names the kinds it adds, and nothing is added
  until the owner presses it.

The demo agent (`lib/demo-runtime.ts`) uses the same files, terms and checks.
`apps/agent-daemon/test/setup-css.test.ts` runs this module against the real agent.
