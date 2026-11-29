<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-05) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c) -->
# Errand: consumer agent app

`@jeswr/app-agent-chat` is a chat app for a personal agent that buys things, shares
data and applies for things on your behalf. Every action runs through the outbound gate in
`@jeswr/agent-consent`. You approve or refuse through approval sheets. A spending limit lets
the agent buy without asking, and you can set one per purchase, as a weekly or monthly
budget, or as an allowance.

The design of record is `consumer-agent/design.md` in the project files. Everything in the
demo is fictional: Sam, the stores, the banks and the products.

## Demo flows

1. Search for sneakers. The store page hides an instruction to add a protection plan. The
   agent refuses it because page text can inform it but never instruct it.
2. Choose a pair, then **Set a spending limit** ($100 a month at that store, chips, period,
   scope, cap and expiry). The limit is signed with this device's key.
3. Reorder socks: inside the limit, so the agent buys without asking.
4. Ask for a jacket: over the limit, so the agent offers **Just this once**, **Raise limit** or **Not now**.
5. Get a mortgage decision in principle: compare lenders, approve exactly which data goes to
   the lender (the gate withholds what the purpose does not need), pass a simulated face
   check, and receive a signed, non-binding decision.

Errand requires a platform passkey for each signed approval, spending limit and share.
Face ID or the device's screen lock verifies the user with `userVerification: "required"`.
On first use, Errand registers a passkey and saves its credential ID after validating the
response. Later approvals use that credential. Errand checks the WebAuthn ceremony, origin,
challenge, relying party and user-verification flags in the browser. The challenge covers the
request ID and exact signing payload, including any edited limit or reduced set of fields.
The sheet locks the selected terms during verification. The engine accepts the result once
for that selection while the request is open. If verification is cancelled, denied by frame
policy, unavailable or fails, the approval remains unsigned.

Use `?demo=1` to explicitly enable simulated Face ID for the fictional flows. The explorer can
embed `/app/?demo=1` directly. An explorer iframe at `/app/` also offers **Try with simulated
Face ID**, which reloads the frame in demo mode. The header and verification dialog show
**Demo: Face ID simulated**, and signing requires pressing **Confirm simulated Face ID**.
Remove the flag to return to passkey verification. The bank's face check in flow 5 is a
separate simulated identity-provider step. Browser passkey verification gates the device-key
signature locally.

**What it can do** lists every rule, with meters and hold-to-turn-off. Choose **Start over**
and hold to clear both modes’ saved sessions and signing keys. **Activity** keeps each decision
with its checks, digest and signed consent record. **Download my records** saves the compact
JWS records, the device public JWK and verification instructions in one JSON file. The file
contains no chat text or private key. **Accounts** is available at `?preview=accounts` and
shows example sign-ins while the connector is being built.

Errand keeps chats, signed rules, spending history, activity, Stop and a non-extractable
device signing key in a versioned IndexedDB snapshot. On reopening, it verifies consent
records and rebuilds limit meters from recorded spend. An interrupted task has to be requested
again, including any approvals or face check it needs. If IndexedDB is unavailable, Errand
works in memory and shows “This session will not be kept.” Simulated Face ID uses a separate
snapshot and key, and its exports and recorded face checks are marked simulated.

With Web Locks, each mode has one writable tab. Read-only tabs queue for ownership and
reload the saved session automatically when their turn comes. Stop works from any tab.
Errand saves Stop and notifies open tabs to cancel their work. Start over also updates open
tabs. IndexedDB checks the snapshot generation before each write, including in browsers
without Web Locks. If another tab wrote first, Errand reloads the saved state. It reapplies
Stop and cancelled-order rollbacks automatically and asks you to retry ordinary actions.
Errand saves a spend reservation before placing an order. If a save fails, Errand stops,
removes spending authority and tries to replace the saved session with a stopped state.

## Modes

- Built-in demo (default): a scripted core that needs no model and no network.
- Live model: when the page runs as a claude.ai artifact with the `sample` capability, the
  composer can switch to Claude, which plans through the same tools. The gate still decides.

Actions share one lock through approval, execution and accounting. One-time purchase and
sharing consent is spent before execution, including attempts that fail or pause. Face-check
attestations are checked against the signed action, method, issuer and fifteen-minute window,
then consumed for the bank release. Stop permanently cancels active and queued tasks and
discards their unused consent; resume starts fresh work. A live-model failure uses the demo
fallback only if no tool started, and repeated tool calls within one request return the same result.

## Engine host

`src/engine/host` runs Errand, the stores and the fictional payment provider on the
reference engine in memory. The scripted core interface contains product search,
purchase and rule explanation. The host takes Sam's public key and a signing callback
for mandates and approvals. It exports the gates' shared session trace.

The shopping host is headless. The running app still uses the existing consent gate.
The reference engine applies signed per-purchase and monthly limits to the verified
payee. It asks for one-time approval before releasing a payment outside those limits.
For an over-limit payment eligible for approval, P5 records `limit-exceeded`
under CM-12. P6 holds the order for approval and records `approval-given` when
the signed approval matches that order.

Stride has a startup trust pin. Peak's actor key is provisioned for signature
verification, and its shopping messages require the retail register's authorization
for the operation. Fleet reaches a principal trust question.

## Commands

```bash
pnpm --filter @jeswr/app-agent-chat dev
pnpm --filter @jeswr/app-agent-chat test       # engine scenarios (vitest)
PW_CHROMIUM=/path/to/chrome pnpm --filter @jeswr/app-agent-chat test:e2e
pnpm --filter @jeswr/app-agent-chat build:artifact   # one self-contained file in dist-artifact/
```
