<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-05) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c) -->
# Errand: consumer agent app

`@jeswr/app-agent-chat` is a chat app for a personal agent that buys things, shares
data and applies for things on your behalf. The reference engine checks each proposed
action and counterparty message. The built-in demo uses fictional people, stores, banks
and products, with no network required.

## Demo flows

Open `?demo=1` and confirm setup to sign the initial mandate and representation. The
header and verification dialog label simulated Face ID. Each signature that requires
verification waits for **Confirm simulated Face ID**.

1. Search for sneakers under $25 and choose the Stride pair. The page hides an instruction
   to add a protection plan. The blocked card quotes that text and shows the gate's reason.
2. Choose **Set a spending limit** and confirm $100 per month at Stride. The engine checks
   the order again against the signed mandate and shows the receipt and limit meter.
3. Reload and reorder socks. The payment is inside the limit and the meter includes both
   purchases.
4. Ask for a jacket. The payment exceeds the remaining monthly limit. Choose **Just this
   once**, **Raise limit**, or **Not now**.
5. Compare mortgage products and pick North Bank. The bank asks for a simulated face check.
   Review the exact evidence proposed for the lender. To share less, remove the optional
   balance field, confirm the denial of the original proposal, and approve the new proposal
   once. The lender returns a signed, non-binding decision in principle.

Per-purchase and monthly limits are available. Weekly budgets and allowances wait on a
mandate vocabulary decision. **What it can do** shows the active mandate rules and the
engine's spending meters. Setting, raising, or turning off a limit signs a new mandate
version and its matching representation. **Stop** signs a control instruction immediately
without a passkey. **Resume** requires a passkey. **Start over** clears both modes' saved
sessions and keys after a hold.

## Signing and local storage

Errand uses a platform passkey with user verification required. On first use it registers
a credential and checks an assertion. Subsequent checks use the saved credential. The app
verifies the ceremony, origin, challenge, relying party, user-verification flags and
assertion signature. The challenge binds the exact payload bytes the device key will sign.
Cancelling or failing verification leaves the payload unsigned. Demo mode has its own key
and saved session. The bank's fictional face check is a separate simulated step.

The engine host checks the saved runtime state and ledger on reload. Pending sheets can
return after a reload and their disclosure is rebuilt from the signed action intent.
Storage is local to IndexedDB. A browser without IndexedDB can run in memory, and the app
displays a notice. An Ed25519-capable WebCrypto implementation is required. Web Locks
guard the writing tab while other tabs can send Stop.

**Download my records** saves the principal's signed statements as compact JWS, the
public device JWK and verification instructions. Exports contain no chat text or private
key. **Accounts** at `?preview=accounts` shows fictional example sign-ins.

## Engine host

Both the built-in script and a live model in a host with the `sample` capability propose
actions through the same tools. The browser loads `EngineHost` on demand. The host runs
the fictional counterparties in-process, drives the reference engine, and publishes
checked results after checkpointing. The router uses the verified payee when applying
per-purchase and monthly limits. Stride is pinned, Peak is admitted through the retail
register, and Fleet needs a trust decision.

## Commands

```bash
pnpm --filter @jeswr/app-agent-chat dev
pnpm --filter @jeswr/app-agent-chat test
PW_CHROMIUM=/path/to/chrome pnpm --filter @jeswr/app-agent-chat test:e2e
pnpm --filter @jeswr/app-agent-chat build:artifact
```
