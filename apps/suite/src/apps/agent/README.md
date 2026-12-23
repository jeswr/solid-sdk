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
