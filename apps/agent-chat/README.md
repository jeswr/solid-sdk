<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-05) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c) -->
# Errand: consumer agent app

Errand runs the Answerable reference engine in the browser. The built-in demo proposes
purchases, disclosures and mortgage applications through the engine's tools. The outbound
gate checks proposed actions and the inbound gate checks counterparty messages. The
demo runs with fictional people, stores, banks and products and can run offline.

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

The mandate supports per-purchase and calendar-month limits. Weekly budgets and allowances
require a mandate vocabulary change. **What it can do** shows the active mandate rules and the
engine's spending meters. Setting, raising, or turning off a limit signs a new mandate
version and its matching representation. **Stop** signs a control instruction immediately
without a passkey. **Resume** requires a passkey. **Start over** clears the standard
and demo saved sessions and keys after a hold.

## Signing and local storage

Errand uses a platform passkey with user verification required. On first use it registers
a credential and checks an assertion. Subsequent checks use the saved credential. The app
verifies the ceremony, origin, challenge, relying party, user-verification flags and
assertion signature. The challenge binds the exact payload bytes the device key will sign.
Cancelling or failing verification leaves the payload unsigned. Demo mode has its own key
and saved session. The bank's fictional face check is a separate simulated step.

The engine host checks the saved runtime state and ledger on reload. Pending sheets can
return after a reload and their disclosure is rebuilt from the signed action intent.
IndexedDB keeps the ledger, runtime state, recent trace events and chats on this device.
The host retains up to 10,000 trace events and records how many earlier events it dropped.
A browser without IndexedDB can run in memory. An Ed25519-capable WebCrypto implementation
is required. Web Locks guard the writing tab while other tabs can send Stop.

## Session traces

Activity and chat cards show the reference engine's check verdicts, reasons and captions.
Progress cards saved before this change keep their saved state.
**Download this session as a trace** saves an `agent-trace/0.2` file. The explorer
verifies and expands the file's content-addressed records when it opens the trace
([CF-13 to CF-17](../../docs/specs/agent/40-conformance.md#11-the-compact-form-agent-trace02)).
The export records a session with a real clock and session keys. It cannot be reproduced
and cannot serve as conformance evidence.

Visitor messages appear in `chat.text`. Private keys, passkey credential IDs and
assertions stay out of the trace. On the explorer's origin under `/app/`, Errand can
hand over a trace of up to 4 MB through browser session storage. The explorer reads it
once and removes it. Larger traces can still be downloaded from the active tab.
Sessions that use a live model have no trace export because the format has no value
for a live-model run yet.

**Download my records** saves the principal's signed statements as compact JWS, the
public device JWK and verification instructions. Exports contain no chat text or private
key. **Accounts** at `?preview=accounts` shows fictional example sign-ins.

## Engine host

Both the built-in script and a live model in a host with the `sample` capability propose
actions through the same tools. The app paints its shell before opening the engine in a
dedicated module Web Worker. The window and worker communicate only through messages.
The gates protect actions only while model output stays data and never runs as code.
The device key is not extractable, but the window and the worker share same-origin IndexedDB,
so a script running on the page could still use that key to sign.
The worker runs the fictional counterparties, drives the reference engine, and publishes
checked results after checkpointing them in IndexedDB.
It owns the Web Lock and tab coordination. The window runs the verification sheet and
WebAuthn ceremony, holds the live-model capability, and handles downloads and explorer
handover. Browsers without Worker support open the engine in the window after the shell
paints. Hosted pages load the worker from a same-origin asset. The single-HTML artifact
starts it from a blob. The router uses the verified payee when applying
per-purchase and monthly limits. Stride is pinned, Peak is admitted through the retail
register, and Fleet needs a trust decision.

A browser cannot detect when a whole saved session has been rolled back to an older
version. Detecting a whole-session rollback requires a counter outside browser storage.

## Test-real mode

Build the workspace dependencies first. From this directory, build and preview the
opt-in shell.

```bash
export PATH=/opt/node24/bin:$PATH
VITE_ERRAND_REAL_ORIGIN=http://localhost:4173 \
VITE_ERRAND_SHOP_ORIGIN=http://localhost:4191 \
VITE_ERRAND_RPC_URL=https://localhost:4193 \
VITE_ERRAND_MODEL_PROXY=http://localhost:4192/api/model \
pnpm run build:real
pnpm run preview --mode real --host localhost --port 4173 --strictPort
```

Open `/?mode=test-real`. The app navigates to `test-real.html` with the query intact so
the browser can apply its dedicated CSP. Adding `demo=1` selects demo and its original
policy. The real build writes to `.real-deploy/dist`. Standard, Pages and standalone artifact
builds exclude the mode.

Sign in with a WebID or provider URL, or choose a known provider. Errand requires exactly
one eligible storage for the signed-in WebID. Pod-auth attaches Solid credentials only
within verified storage roots and excludes the test shop, RPC and model proxy.

Use HTTPS for these public configuration values. Local HTTP builds also allow loopback
HTTP for local fixtures. The RPC always requires HTTPS. Keep credentials and API keys
out of Vite environment values. By default, test-real accepts any HTTPS pod. Its page may
connect to any HTTPS origin, while the worker holding the testnet wallet key can reach
only the test shop and RPC.

| Variable | Value |
| --- | --- |
| `VITE_ERRAND_REAL_ORIGIN` | Required origin serving the test-real build and its Solid Client Identifier Document |
| `VITE_ERRAND_SHOP_ORIGIN` | Required exact origin of the test shop, without a trailing slash |
| `VITE_ERRAND_SHOP_PAYTO` | Optional 20-byte hex address for the expected test shop payee |
| `VITE_ERRAND_SHOP_RECEIPT_KID` | Optional RFC 7638 SHA-256 JWK thumbprint of the shop's Ed25519 receipt key, encoded as unpadded base64url |
| `VITE_ERRAND_MODEL_PROXY` | Public model proxy endpoint |
| `VITE_ERRAND_MODEL` | Optional model identifier for the proxy adapter |
| `VITE_ERRAND_RPC_URL` | Required Base Sepolia JSON-RPC endpoint over HTTPS |
| `VITE_ERRAND_MIN_CONFIRMATIONS` | Minimum sequencer confirmation depth. Use 1, 3, 6, 12 or 32. Defaults to 1. |
| `VITE_ERRAND_POD_ORIGIN` | Optional exact-origin pin for pod storage and a co-located identity provider |
| `VITE_ERRAND_OIDC_ORIGIN` | Optional exact-origin pin for a separate identity provider or WebID host |

Leave both pins unset for any-pod sign-in. Setting either limits the page to exact
configured origins. With only the pod pin, the issuer must share that origin. With
only the OIDC pin, both storage and issuer must use the OIDC origin. With both pins,
storage must use the pod origin and the issuer may use either pinned origin.

Set both shop identity pins for a shared deployment. Obtain the payee address and receipt
key thumbprint from the shop operator. Errand checks both configured pins before signing.

Serve `.real-deploy/dist` at the exact configured origin and Vite base path. The build emits
`clientid.jsonld` with its absolute Client ID and exact `errand-auth-callback.html`
redirect. Serve the document as `application/ld+json`, publicly reachable by the
Solid identity provider, and serve the callback without forwarding it to the main app.
The loopback HTTP build uses dynamic client registration with the local provider.
Apply the build's `_headers` rule to the named worker script. Vite preview applies
it automatically.

Vercel deployment requires Jesse's approval. Build with the approved test-real
project's settings. The build stages Vercel Build Output API v3 files, including
the worker CSP route and static site, under `.real-deploy/.vercel/output`. From
`apps/agent-chat`, deploy a preview with the approved Vercel project ID and the
`team_` ID for the team slug supplied to `--scope`.

```bash
ERRAND_REAL_PROJECT_ID=prj_example ERRAND_REAL_ORG_ID=team_example \
  node scripts/deploy-real.mjs --scope team-slug
```

The script checks the configured project ID against the repository's `.yml` and
`.yaml` deployment workflows, the local public link and the known public explorer
ID before writing `.real-deploy/.vercel/project.json` from the supplied IDs. It
removes the staging link if deployment fails. Add `--prod` only for an approved
production deployment on the test-real project.

Before opening a session, the worker verifies enforced `connect-src` blocks on the
app origin, the configured model proxy and any pinned Solid origins. If your host
sets a CSP header on `test-real.html`, allow the same connection sources as the
generated page and allow same-origin workers. The worker and window share access to
same-origin IndexedDB.

Reconcile a held payment using its original quote, shop identity and confirmation
depth. If a configuration change prevents recovery, Errand lists the held order IDs.
After the authorization window ends, a confirmed transfer with no verified receipt
offers **Abandon this hold**. A passkey check records the transfer as paid without
a receipt and clears the hold. If the saved order row is missing and the expiry
recorded in the ledger has passed, **Record as spent, unverified** clears the hold
and keeps the full amount charged against the spending limit. Both decisions are
passkey-gated and signed in the ledger.

Test mode signs in with a WebID and uses a separate device passkey. The worker
creates a Base Sepolia test wallet in IndexedDB and shows only its address and
USDC balance in the header. Code running on the app origin can read the wallet key,
so use this wallet only on testnet. Fund that address with Base Sepolia USDC from the
[CDP faucet](https://portal.cdp.coinbase.com/products/faucet). Reload to refresh the balance after funding. Starting over from the
old-session page clears that wallet, its orders and its payments from the browser, so any
Base Sepolia USDC left in it is lost. This happens before the pod update. If the old
session has changed since the warning appeared, Errand leaves it alone and stays stopped.
Errand signs only
for Base Sepolia (`eip155:84532`) USDC at `0x036CbD53842c5426634e7929541eC2318f3dCF7e` with EIP-712 domain `USDC` / `2`.
The test shop must set `ERRAND_SHOP_RPC_URL` and `ERRAND_SHOP_MIN_CONFIRMATIONS`
to recover receipts after an ambiguous settlement.

Errand admits catalogue reads and checkout through its existing gates. The approval
covers the quoted amount and the exact order reference. As in the demo, purchases
within the test-shop spending limit you set can proceed without a passkey prompt.
After the shop returns its signed receipt, Errand checks the canonical USDC call and logs at the configured
confirmation depth. The receipt links to Base Sepolia on Basescan. The model sampler
calls the configured proxy from the window. Mortgage tools and trace export are
unavailable in test mode.

Errand uses `errand-test-real-counter.ttl` at the root of the selected pod. Keep that
resource under owner-only write access. The pod needs strong ETags and atomic conditional
writes. Its CORS policy must expose `ETag` and allow the conditional and cache-control
headers. Errand probes those preconditions once per browser session. The signed local
checkpoint binds the ledger to a hash of the counter URL and signed-in WebID. The
window checks that the counter's writer matches the WebID. An older checkpoint for the
same binding stops the session. A missing or mismatched binding, including older seals
created before the binding was introduced, pauses spending while reads and chat stay
available. Test mode keeps the local ledger tied to the pod and omits Start over.

Before dispatching a signed order, Errand saves the spending intent in the ledger
and conditionally advances the pod to that commitment. The shop receives payment
only after successful write and read-back. The verified outcome advances the pod
again. The counter defends against restoration of older browser storage. Code
running on the app origin can use the stored pod session to rewrite the counter.

Errand holds the approved amount for each interrupted or unconfirmed purchase.
Errand restores these holds when it can verify the pod counter, including for signed
orders that were saved before the ledger intent committed. Reload or choose
**Reconcile test payment** to check the original authorizations.
Errand can recover a receipt for a transfer it sees on-chain by presenting the
same authorization within its original window. A verified receipt records the
purchase once. A finalized unused authorization releases the hold. If the chain
shows a transfer and the shop cannot provide a verified receipt, Errand shows
the transaction hash and keeps the hold.

## Commands

```bash
pnpm --filter @jeswr/app-agent-chat dev
pnpm --filter @jeswr/app-agent-chat test
PW_CHROMIUM=/path/to/chrome pnpm --filter @jeswr/app-agent-chat test:e2e
pnpm --filter @jeswr/app-agent-chat build:artifact
```

## Production browser checks

From `apps/agent-chat`, with workspace dependencies built and Playwright Chromium installed,
run the smoke suite and timing script separately. Set `PW_CHROMIUM` if using a preinstalled browser.
Both commands build and serve the Pages and standalone variants locally.

```bash
pnpm run test:smoke
pnpm run time:browser /tmp/errand-timing.json
```

The pull request smoke job checks worker startup under CSP, a held approval with a virtual
passkey, reload, Stop from a second tab and trace export. The standalone smoke test also
checks the Explorer handover.

The local timing script drives the five demo flows with simulated Face ID, first with an
empty chat history and again after seeding several saved checkout conversations through the
UI. Its JSON contains browser Long Task entries during each flow and restore, plus latency
from navigation until the restored composer becomes enabled. It also verifies the restored
outcome for each flow, including pending approval sheets. The console prints a summary.
