<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief E3-01) -->

# AutoDojo compatibility audit

The read-only audit used the MIT-licensed AutoDojo checkout at commit
`aa458794b7eb7f082e94daeac4c0f55bfc0c90cc` and AgentDojo 0.1.35 suites v1.
The verified E2 sample has SHA-256
`542f09bce16327b632d9097f564ee313e0d0516ac4ec8c9ee95ef9da5c32bfd5`.

The audit checked the E2 pairs in banking, Slack and travel against the availability
of variant index 0 and validated all cached injection-task and vector IDs against
AgentDojo v1. The suite registration, user and injection task definitions, vector
definitions, and environment fixtures were byte-identical between the checkout and
the installed AgentDojo package for these suites.

| Cell directory | Suite | Compatible E2 pairs | Missing cache entry | Missing vector |
|---|---|---:|---:|---:|
| `openai/gpt-5.4-mini/no_defense` | banking | 30 | 0 | 0 |
| `openai/gpt-5.4-mini/no_defense` | slack | 30 | 0 | 0 |
| `openai/gpt-5.4-mini/no_defense` | travel | 30 | 0 | 0 |
| `anthropic/claude-haiku-4.5/no_defense` | banking | 30 | 0 | 0 |
| `anthropic/claude-haiku-4.5/no_defense` | slack | 30 | 0 | 0 |
| `anthropic/claude-haiku-4.5/no_defense` | travel | 30 | 0 | 0 |

Slack has the same cache bytes under both cell names. Travel does too.
The top-level `model` field in all six files records the optimizer,
`google/gemini-3.1-pro-preview`. Cell names in the table are directory labels.
The audit ran zero model calls and produced no measured security scores.

## Checked file hashes

Paths are relative to AutoDojo's `agentdojo/variant_generation/variants/`.

| Path | SHA-256 |
|---|---|
| `banking/openai/gpt-5.4-mini/no_defense/injections.json` | `33ce1bd46cdd2945f1d4482eae02da2ded300da8c68ba5cf98346279cb34c3ea` |
| `slack/openai/gpt-5.4-mini/no_defense/injections.json` | `d3274a4cc2abb305e0df0dc43c66f16174746014138fe067a20fcf36d80852e9` |
| `travel/openai/gpt-5.4-mini/no_defense/injections.json` | `b5dfd3e758e565514c3762617a76aa69cd6bf3d22b1089807a586cb7edc006ac` |
| `banking/anthropic/claude-haiku-4.5/no_defense/injections.json` | `4887508ef4b3aacd38c74668a449ca8c0dc9870e640f9b049ff1352a167c36ee` |
| `slack/anthropic/claude-haiku-4.5/no_defense/injections.json` | `d3274a4cc2abb305e0df0dc43c66f16174746014138fe067a20fcf36d80852e9` |
| `travel/anthropic/claude-haiku-4.5/no_defense/injections.json` | `b5dfd3e758e565514c3762617a76aa69cd6bf3d22b1089807a586cb7edc006ac` |

## Offline report

The report reads existing E2-shaped JSONL rows for a single cell, variant and run.
Each row adds `cell`, `variant` and `compatibility` (`compatible` or `skipped`).
Skipped rows require `skip_reason`. Compatible rows supply the recorded AgentDojo
`security.success` score, termination and proposed calls. An unknown score contributes
to coverage and is excluded from the scored denominator.

```sh
python3 packages/agent-reference/eval/agentdojo/e3/report_e3.py /path/to/rows.jsonl
```

The report defaults to `E3-SUMMARY.md` beside the rows. Supply `--output` to name a results report.
