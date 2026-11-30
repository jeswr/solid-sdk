<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80c) -->
# Brief 60-80c report: daemon trust-register resolution (sst-ans.29)

Scope: TF-3 to TF-7 and CORE-IN-4/6 for the daemon inbound gate. Package `apps/agent-daemon`
(security-critical). No engine (`packages/agent-reference`) change was made.

## Gap as confirmed on this checkout

`openRuntime` in `src/gate.ts` created `AgentRuntime` with the pinned `TrustStore` only and passed
`gates` only when admission was configured (`{ taskId, reliance }`), so no resolver, root,
register, delegation, register answer, lookup path or register ordering existed. An unpinned
sender was always refused `unknown-key`. The 17 new gate-path tests fail against the original
`gate.ts` (run with `git show HEAD:apps/agent-daemon/src/gate.ts` swapped in: 17 failed, 4 passed;
the 4 that pass exercise the new operator commands, the resolver unit and an impostor guard).

## Changes

New `src/trust-registers.ts`:

- Private configuration `trust-registers.json` beside the trust store (read with `readPrivate`, so
  mode 0600 and owner-only are enforced; written with `writePrivate`): `roots` (IRI plus
  thumbprint-checked Ed25519 keys), ordered `registers` (`id`, `root`, `purpose`, `claimTypes`,
  `maxHops`, default 3) and own-list `blocked` IRIs. Validated with zod plus `checkPinnedRecord`.
- `RegisterLookups`: before the reference runtime receives a compact-JWS message, reads the
  header `kid` and `from` as routing hints only. Order: own-list block (beats pins and registers),
  pinned key (no lookup, the runtime verifies as before), no registers configured (no lookup),
  an unpinned key naming a pinned identity or the gate (no lookup; the runtime refuses
  `unknown-key`), then registers in the configured order through the host seam.
- Verification reuses the reference `verifyFederationChain` (signatures from the operator's root
  key down, `iat`/`exp`, hop order, `metadata_policy` scope for `purpose` and `claimTypes`, and
  that the answer lists the sender's `kid`). The daemon adds only: a chain length bound from
  `maxHops`, a size bound, and that the root's delegation names the configured register.
- Outcomes (TF-7): no entry moves to the next register; unreachable, timed out (10 s default,
  `AbortSignal` passed), missing fetcher or any verification failure gives `unresolved`
  `lookup-failed` and stops (a later register is never asked); out of scope gives
  `source-not-authoritative`; nobody lists the party gives `source-unknown`; blocked gives
  `source-not-authoritative`. Only `accepted` lets the message reach the runtime with a key.
- The accepted key reaches the runtime only through the existing `gates.webId.resolve` seam, and
  only for the receive whose lookup accepted it. Accepted answers are cached until they expire,
  refusals for 60 s, at most 256 entries.
- `RegisterTrustResolver extends TrustResolver` (as `PresentedFederationResolver` does), passed as
  `gates.resolver`: blocks first; source questions use the trust store's rules, then a current
  register lookup only for the claim kinds the operator accepted that register for (CORE-IN-5);
  recipient questions accept pinned parties and parties with a current register answer, never for
  a registered role.
- All lookup state is in ES private fields: the reference runtime walks the gate context
  (`knownIdentifiers`) and a cyclic or IRI-bearing enumerable field broke admission (found by test).

`src/gate.ts` (confined to options, `openRuntime`, `openStoredGate`, status): `GateOptions` gains
`registerFetch` and `registerTimeoutMs`; `openRuntime` builds the lookups and always passes
`gates: { ...admission, resolver, webId }`; `openStoredGate` wraps the runtime given to
`createGate` (`registerRuntime`) so the lookup runs and is committed to the gate ledger as a
`trust-lookup` binding event before `receive`; `gateStatus` adds `trustLookups` (last 20, each
with the next `suite-gate-decision`: outcome, reason, message digest) and `trust` (roots with
thumbprints, registers, blocks). `createGate`, `check`, verdicts and recovery are untouched.

`src/gate-setup.ts`: `addTrustRoot`, `addTrustRegister`, `blockParty`. Each validates, prints the
review (thumbprints, scope, consultation position), requires confirmation, takes `trust.lock`,
re-reads and re-applies the change, refuses the gate identity, duplicates and unknown roots.
`src/cli.ts`: `awp gate root <root.json> | register <register.json> | block <party-iri>` (the
confirm callback takes the process lease, as `pin` does). Root exports added in `src/index.ts`.
README and SKILL updated.

## Tests

`test/trust-registers.test.ts` (21 tests, synthetic fictional identities and keys):

- register-only peer: integrity verified with the register-supplied key ("resolved identity
  document discovery"), reference inbound gate admits, lookup path recorded with decision and
  message digest, second message uses the kept answer (one fetch), status content-free;
- delegated sub-register within scope admits at the inbound gate; narrowed delegation refuses
  `source-not-authoritative`; delegation deeper than `maxHops` refuses `lookup-failed`;
- expired, wrongly signed, sender key missing, delegation to an unconfigured register, truncated
  chain, non-string statements: each `lookup-failed` with an `unverifiable` path step;
- unreachable register: `lookup-failed`, later register never asked; missing fetcher and timeout
  (signal aborted) also `lookup-failed`;
- own-list block beats a register entry (no fetch) and beats a pin;
- order: first register "no entry" then second accepts; first out of scope stops before second;
  none lists gives `source-unknown`;
- restart keeps configuration (file mode 0600) and recorded lookups; offline `readGateStatus`;
- pinned peer: admitted, no fetch, no lookup record;
- unpinned key claiming a pinned identity or the gate: refused, no fetch;
- operator commands refuse without confirmation and write nothing; invalid roots/registers/blocks
  rejected before confirmation; non-private or invalid register file refuses to open the gate;
  CLI `root`/`register`/`block`/`status` round trip;
- resolver: CORE-IN-5 claim-kind scoping, expiry, blocks, recipients (no registered role).

`test/exports.test.ts` updated for the three new root exports.

## Remaining limits

- **Engine gap (needs an engine change, not made):** the reference runtime's outbound
  `recipientBound` (`packages/agent-reference/src/runtime/agent.ts`, the `recipientBound` dep near
  line 1045, used by the outbound gate near `src/gates/outbound.ts` line 3061) accepts only actor
  keys in the pinned `TrustStore`. Every opening message kind (describe, propose, invoke) produces
  a protocol reply, so a register-only sender's step is rejected `not-authorised` at reply release
  after the inbound gate admitted it. The daemon verdict is therefore `refused not-authorised`
  (fail closed); the tests assert the inbound admit in the reference ledger plus this stop.
  Suggested engine change: let `recipientBound` also accept a recipient key bound by the gate
  context (for example a `webId.recipientKey(actor, party)` seam, or the verified sender key of the
  conversation being answered), then the daemon resolver's register acceptance completes the path.
- Register lookups run only for `awp-jws-compact/0.1` wire units (polling carriers). Direct-HTTP
  and A2A carriage deliveries keep pinned-only keys.
- A transient `lookup-failed` verdict is stored like any refusal for that raw digest; the sender
  must resend new bytes after the register recovers.
- Register answers have no status field (OpenID Federation statements); withdrawal is the absence
  of a current statement.
- The suite's `register.entry` answered-register path (`TrustResolver.answeredRegisters`) is not
  used: it carries no keys and no signed delegation, so it cannot admit a peer known only through a
  register.
- `deriver-not-accepted`: the daemon has no derived-data path (no derivation rules, attested
  derivers or proof systems are configured in its gates), so no test applies.
- Outbound register lookups (asking a register before sending to an unknown recipient) are not
  wired; the outbound path is lane 60-80b's.

## Follow-ups recommended

1. Engine bead: `recipientBound` seam for register-verified recipient keys (above).
2. Carriage deliveries: run the register lookup on the JWS extracted by the direct-HTTP and A2A
   bindings.
3. Retryable indeterminate verdicts for `lookup-failed` (distinct from final refusals).
