<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag) -->
# sst-erl.1 · Errand test-real mode

## Implemented

- `pnpm run build:real` opts in to the test-real shell and writes `dist-real`.
  `?mode=test-real` keeps the query while navigating to a dedicated document.
  `?demo=1` takes priority. Default, Pages and artifact output use the public policy.
- The test-real document and its worker allow connections to the configured shop,
  model proxy, Base Sepolia RPC and pod origins. The browser applies the dedicated
  policy to the worker through its blob entry. The build rejects credentialed URLs,
  query strings, fragments and non-loopback HTTP. The real page shows the testnet
  banner and disables trace export in both the UI and the worker command.
- Test-real uses the `errand-test-real` IndexedDB database for device keys, engine
  checkpoints, ledgers and chat. It has its own Web Lock, BroadcastChannel and
  `errand-test-real.passkey.v1` credential record. Resetting that session leaves
  the standard and demo sessions intact.
- The host uses a small `World` interface for catalogue, buying and optional
  mortgage tools. The fictional world continues using its existing checked flows.
  The test-real mandate only permits catalogue reads. The host checks that operation
  before making the test-shop request. The shared runtime still initializes its
  local fixtures for checkpoint compatibility.
- The test-real core offers shopping and rule tools to the live model and tells it
  that mortgage tools are unavailable. The worker also rejects direct mortgage
  calls. Test-real requires a working live sample for model turns.

## API and configuration

- `Session({ mode: "test-real" })` passes the mode to the worker in real builds.
- `networkedWorld({ origin, fetch })` supports `searchProducts(query)`,
  `productPage(id)` and `buyProduct(id)`. The purchase method always throws
  `payment rail not wired yet` before making a request. Shop reads omit credentials
  and refuse redirects to keep requests within the configured origin. The catalogue
  assumes `{ items: [product, ...] }`. The detail endpoint assumes one product.
  See the [README](README.md) for the product shape and price units.
- `createRealModelSample()` returns undefined with no proxy URL. With a configured
  URL it loads `createModelProxyAdapter({ endpoint, model, fetch })`, which currently
  reports that the adapter is unwired. It stays in the window. The model lane can
  replace that function's body with its proxy adapter.

Run these commands from `apps/agent-chat` after building the workspace dependencies.

```bash
export PATH=/opt/node24/bin:$PATH
VITE_ERRAND_SHOP_ORIGIN=https://shop.example pnpm run build:real
pnpm run preview --mode real
```

Open `/?mode=test-real`. The other supported build settings are
`VITE_ERRAND_MODEL_PROXY`, `VITE_ERRAND_MODEL`, `VITE_ERRAND_RPC_URL` and
`VITE_ERRAND_POD_ORIGIN`. Any hosting-level CSP for `test-real.html` must permit
the same connections and blob worker as the document policy.

## Verification

- `pnpm run lint:root` passed, including the SDK layer, codegen, RDF discipline
  and duplication guards. App lint and typecheck passed. The normal and real
  Vite builds succeeded.
- The final app unit run passed all 383 tests in 28 files with coverage enabled.
  Coverage was 95.76% lines, 87.83% branches, 96.97% functions and 92.43%
  statements. The original bundle size, trace and demo worker timing checks passed.
- The ten new tests passed. They exercised the real worker RPC boundary, saved
  chat and device-key isolation, refusal of copied pending demo purchases, passkey
  record isolation, transport checks, public and artifact build exclusion, and
  both modes through the real bundle's worker.
- The requested dependency-inclusive Turbo gate failed in `@jeswr/rdf-engine`.
  Its bundle test reproduced `spawnSync … EPERM` in isolation. A continuation
  run also encountered dependency-test timeouts and was stopped after recording
  the failures. Turbo needed the worktree as an explicit `--cwd` and a writable
  `--cache-dir` under `/tmp`.
- The e2e and production smoke commands could not start their web servers. The
  sandbox returned `EPERM` when binding localhost ports 5191 and 5192. An
  in-memory browser check also stopped during Chromium startup with a sandbox
  `shutdown` error. No existing test expectations were edited.

## Integration still open

The model adapter, test payment rail, WebID sign-in and pod counter are later
lanes. Confirm the provisional product-detail response with the test-shop lane,
and set the proxy model identifier when connecting the sample adapter.
