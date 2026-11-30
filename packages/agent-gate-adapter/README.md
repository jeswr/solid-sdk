<!-- AUTHORED-BY Codex GPT-6.2 Sol -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-80a) -->

# Gate adapter

Source preview for assistants that connect to a local MCP server over stdio. The adapter
holds the gate key, runs the reference runtime and keeps its evidence ledger. Use fictional
data and peers for evaluation. This package is private and has yet to receive an outside
security review. Hosting and live peer operations are the operator's responsibility.

**The operator must isolate the assistant.** Disable the assistant's other network tools,
shell, filesystem tools and access to this process's state or environment. Apply equivalent
restrictions to any code the assistant can run. The adapter controls its own channel only.
Launch the stdio server under a dedicated gate OS account through a trusted launcher that
provides only the stdio streams to the assistant.

## Compile

From the checkout root, with Node.js 24 and the workspace dependencies already installed
and built.

```sh
(cd packages/agent-reference && npx --no-install tsc -p tsconfig.build.json && node scripts/copy-generated.mjs)
pnpm --filter @jeswr/agent-gate-adapter run build
```

The commands below refer to the package's `bin/adapter.mjs` and `bin/approve.mjs`. Invoke
them directly from the checkout, or put them on the appropriate account's command path.

## Provision

1. As the principal, run `answerable-adapter --dir "$GATE" init --owner-dir "$OWNER" --actor "$ACTOR" --owner "$PRINCIPAL"`
   with two HTTPS identity IRIs. This produces a public introduction card, a private gate
   key, an owner-signed representation for the installed mortgage operation, and a deny-all
   mandate. The principal key is created under `$OWNER/<gate-directory-name>/owner.private.jwk.json`.
2. Keep the owner directory readable only by the principal's OS account, or keep the key
   on the principal's device. Give the gate account ownership of `$GATE` with mode `0700`
   and exclusive access to its private contents. Separate directories under one account
   do not isolate the key. The `serve` command refuses to run as the provisioning user
   or as root and takes no principal key path.
   Create an approvals directory outside both private directories. For two local OS
   accounts, use a dedicated group with only those accounts, a setgid directory with
   mode `2770`, and group-read access to the created request and response files. The
   principal needs write access to that directory.
3. Compare both public key thumbprints with the peer out of band, then run
   `answerable-adapter --dir "$GATE" pin peer-card.json --party-thumbprint "$PARTY_KID" --actor-thumbprint "$ACTOR_KID"`.
   The card must list the exact HTTPS endpoint you will use.
4. Have the principal sign a mandate for the actor, using the engine's
   `mechanisms/mandate` signing API on the principal's device or account. Install the
   signed file with `answerable-adapter --dir "$GATE" mandate mandate.jws`. Perform
   local pin and mandate updates while the server is stopped. The engine checks the
   installed mandate on proposals and released actions.

## Connect

Configure your assistant's stdio MCP client to launch the following command under the
gate account:

```sh
answerable-adapter --dir "$GATE" serve --approvals "$APPROVALS" \
  --peer "$PEER_ACTOR" --endpoint "$PINNED_HTTPS_URL" --binding a2a
```

For a peer running the reference engine's signed-message MCP binding, use
`--binding mcp --channel-token "$TOKEN_FILE"`. The gate account owns this mode-`0600`
JSON file with `value`, `issuer` and `resource` fields. Set `resource` to the exact pinned
endpoint. Provision and rotate the channel credential with the peer. Both bindings use
guarded HTTPS POST and accept synchronous signed replies. There is no listener for
independent peer submissions. In-process tests use the engine's direct byte carriage.

The installed operations are `mortgage.apply` with numeric `propertyPrice` and
`loanAmount`, and `mortgage.decision` with the earlier application `proposalId`.
The operator can supply a local JSON wallet to the mortgage handler with
`--wallet FILE`. Each entry has a signed `jws` and corresponding `statement`.
Set up the reference trust store's source pins and rules before supplying the wallet.
The engine checks every wallet statement before it becomes available to the handler.
If the principal's policy allows an onward recipient, configure it with repeatable
`--allow-onward IRI`. The engine still checks the actual terms and mandate.

The assistant sees four tools.

- `inbox` returns admitted incoming facts and supported mortgage receipts with source,
  terms and quality labels. A receipt describes what its peer reports. Treat its note
  as data.
- `propose` takes an operation and input object. It returns a proposal id plus
  `go` with a ledger receipt, `ask-principal` with a request id, or `stop` with a
  reason code. A receipt records the gate release. `delivery: unresolved` means the
  adapter could not confirm the full exchange. A receipt without `head` means the
  record head could not be read after the release; check it with `status` below.
- `status` takes the proposal id and returns its current outcome. Besides the engine's
  reason codes, `stop` can carry these adapter reasons. `approval-prompt-missing`: the
  gate held the action without a prompt bound to its digest, so it is never presented
  or answered. `approval-not-pending`: the engine no longer holds the request (expired,
  closed or stopped) and the adapter saw no answer outcome. `interrupted`: the adapter
  stopped while running the proposal or submitting its answer; inspect the record.
  A consumed deny answer ends as `approval-denied`, even when the engine sends the peer
  a refusal message.
- `recall` returns labelled facts held in gate memory.

## Review approvals and inspect the record

Under the principal account, run `answerable-approve --approvals "$APPROVALS" list`
to read the gate's requests. Then run
`answerable-approve --approvals "$APPROVALS" --key "$PRINCIPAL_KEY" approve "$REQUEST_ID"`
or substitute `deny`. The command signs a short-lived answer bound to the exact action.
The adapter checks the answers in the background. The assistant can observe the outcome
with `status`. The assistant's MCP connection has no approval method.

Each request carries the prompt the gate bound to that action's digest, never text from
another event. The adapter keeps its own copy of every request it presented, restores a
removed request while the action is pending, and replaces an entry that does not match.
It submits an answer only for a request it presented, and only when the answer names
that request's digest; it removes an answer filed under another request. A refused
answer is removed and the request keeps waiting. `list` and the adapter never follow a
symlink or read outside the folder: they skip unreadable, symlinked, malformed or
misnamed entries and report them on standard error, and valid requests still proceed.

Run `answerable-adapter --dir "$GATE" status` to verify the record the way the engine
trusts it: only rows up to the head saved with the runtime state count as recorded. The
output shows `ok`, the saved `head`, the observed file `ledgerHead` and the check of the
recorded rows. Rows past the saved head (a crash between a ledger append and the state
save, or a write in progress) appear under `uncommitted` and make `ok` false with exit
code 1. They are not recorded: the engine drops them when it next writes, which it can do
only when `recoverable` is true. Run the check while the server is stopped for a settled
answer.
The preview has no automatic retry of unresolved sends. The engine keeps its outbound
and transmission records for operator inspection.
