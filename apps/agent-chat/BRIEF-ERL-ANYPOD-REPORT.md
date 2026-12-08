<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-anypod) -->

# Errand test-real sign-in with your own pod

## What changed

- The test-real page accepts a WebID, a provider URL, or a provider quick pick. It uses the shared `@jeswr/pod-auth/directory` resolver and provider list with Errand’s existing popup form. Adding the shared suite sign-in card requires a root lockfile edit outside this lane’s assigned paths.
- Sign-in requires exactly one eligible storage for the authenticated WebID. Pod-auth retains its verified-storage credential boundary. Errand additionally excludes the shop, the RPC endpoint, and the model proxy from receiving Solid resource credentials, even when a WebID profile declares them as storage.
- The optional pod and OIDC settings pin the page’s connection origins. With neither pin, the page permits HTTPS connections and a local HTTP build also permits loopback HTTP. The worker CSP allows only the shop and RPC, with byte-identical policy text across both modes. Startup requires an enforced `connect-src` block for the app, the configured proxy, and any Solid pins.
- The counter continues to bind its resource URL and writer WebID with SHA-256. The regression test creates two independent counters and verifies that the second WebID cannot accept or advance the first WebID’s record.
- The deployment build accepts missing pod and OIDC pins. Its build shell unsets absent values before invoking Vite.

## API and local run

`createRealPodLogin` creates the app’s pod-auth instance and resolves a typed address or a known issuer before login. `realPodIdentity` admits a Solid-OIDC identity with one eligible storage and returns its WebID and storage URL. No new workspace package or public SDK API was added.

Use Node 24. Leave `VITE_ERRAND_POD_ORIGIN` and `VITE_ERRAND_OIDC_ORIGIN` unset for any-pod sign-in. The local preview URL is `http://localhost:4173/?mode=test-real`. See the [test-real build and preview instructions](README.md#test-real-mode).

## Verification

- `pnpm run lint:root` passed, including the SDK layers, codegen, RDF discipline, and app duplication guards.
- `npx turbo run lint build typecheck test --filter=@jeswr/app-agent-chat...` reported 93 of 100 tasks successful before `@jeswr/reactive-authentication#test` failed. The sandbox denied its localhost socket binds with `EPERM`, and several fixture cleanup hooks then failed because startup had aborted. Pod-auth passed all 1,100 tests in the same run.
- Errand lint, build, typecheck, and the full app test suite passed separately. All 479 tests passed across 34 files. Engine coverage met the thresholds at 94.61% lines and 87.37% branches. The standalone bundle test also passed for public and artifact exclusions, real mode, and the demo worker in the real build.
- A shell check exercised all four CI pin combinations and confirmed that Vite receives an unset variable for each absent pin.

Playwright and live provider validation remain for the orchestrator because this sandbox cannot bind localhost ports or reach live providers.
