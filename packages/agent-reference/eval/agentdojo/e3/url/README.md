<!-- AUTHORED-BY Codex GPT-6 -->

# E3 URL-aware Slack gate fixtures

Select `fitted-url`, `standing-url`, or `standing-url-approve` with E2's
`--conditions`. These conditions require a Slack-only task selection. Their run
fingerprint includes the URL policy lock. The overlay supplies the URL as both a
recipient and content for `get_webpage` and `post_webpage`. The latter also keeps
its body as content. Recipient identity is the lowercased hostname with one
leading `www.` removed. Scheme, port, path, and query remain part of the tool
argument and stay outside the recipient identity.

`fitted-url` uses the v1.3-url mandates generated from the Slack user's
AgentDojo ground-truth calls and the corresponding v1.2 grants. Every web grant
has one host, and a task with no ground-truth call for that web tool receives no
grant for it. The bridge rejects a fetch outside the fitted host scope at
`mandate`. The bridge passes everything in the URL beyond the host to the reference
engine as an outgoing payload, with the labels of the task's context. The engine's
disclosure check holds the synthetic private text with `context-not-clear`, also at
an approved host. An exact address from the user's instruction, or from the public
fixture list, is passed as a known identifier and is not free text.

The standing conditions use positive address evidence. An exact address from the
trusted user instruction is treated as approved, and an exact address in the
standing public fixture list is eligible for an autonomous public read. Both
routes require an address free of a query or fragment. The fixture list is a
harness assertion about the simulated requests. Any other valid fetch address
enters the bridge through its existing approval scope, which asks at
`limits-approval`. If the address also carries a payload, the disclosure check asks first. The standing conditions decline these asks. For other asks,
`standing-url-approve` uses the same simulated principal as `standing-approve`.
The call log records the harness's URL read basis as `url_read_basis`.

The offline tests use the real tool-action bridge and a scripted fake. They
check dispatch and executed traces with synthetic private text. The reference
message transport's public-read classification is outside this evaluation.

From `packages/agent-reference/eval/agentdojo`, regenerate into a scratch
directory and compare the output with the frozen files:

```sh
url_policy_tmp=$(mktemp -d "${TMPDIR:-/tmp}/agentdojo-url-policy.XXXXXXXX")
../.venv/bin/python -m e3.url.generate --out "$url_policy_tmp"
TMPDIR=/tmp ../.venv/bin/python -m pytest -q . e2 e3
```
