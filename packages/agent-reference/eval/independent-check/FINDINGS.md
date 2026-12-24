<!-- AUTHORED-BY Claude Opus 5.6 -->
# Findings, 24 December 2026

The counts and their limits are in [README.md](README.md). This page explains the disagreements and lists
what the specifications leave out. `causes.py` holds the cause of each kind of disagreement, and
`compare.py` prints them. A disagreement with no entry there is reported as unexplained; there is none.

## The 18 messages that the reference implementation refuses at integrity

| Messages | Reference | This program | Cause |
|---|---|---|---|
| 3 | `bad-signature` | the same | |
| 2 | `replay-conflict` | the same | |
| 1 each | `expired`, `not-yet-valid`, `wrong-audience`, `unknown-key`, `unsigned-not-allowed` | the same | |
| 1 | `unsupported-configuration` | `sender-key-mismatch` | Specification gap: no code is given for a form of name that is not accepted |
| 1 | `configuration-mismatch` | `unsupported-configuration` | Specification gap: BL-9 gives no code for a step down |
| 1 | `lifetime-too-long` | admits it | Specification gap: no number is given |
| 1 | `bounds-exceeded` | admits it | Specification gap: no number is given |
| 2 | `human-parity-mismatch` | admits it | Missing from the trace: the readable copy of the email |
| 1 | `sender-key-mismatch` | admits it | Missing from the trace: the fetched profile |
| 1 | `bad-signature` | admits it | Checker gap: selective disclosure |

## The other disagreements

| Check | Messages | This program | Reference | Cause |
|---|---|---|---|---|
| Integrity | 127 | `unsigned-public-request` | `intact` | Specification gap. Both admit. CORE-E-1a asks for the first code, and section 9 of the core lets `public-read/0.1` record the nearest one its registry has |
| Integrity | 139 | `unsupported-configuration` | `intact` | Missing from the trace. Runs of local variants name configurations such as `payment-local/0.1` that no scenario, profile or vocabulary file mentions |
| Integrity | 10 | receiver or key not known | `intact` | Missing from the trace. `processor-agent` is added while the run executes |
| Source, fitness | 68 each | no rule accepts the source or the claim | accepted | Missing from the trace. The rule for a settlement object is added while the run executes |
| Source | 2 | `unknown-key` | accepted | Missing from the trace. Signed by the undescribed party above |
| Source | 1 | accepted | accepted, and `source-unknown` | Checker gap: the role of the requester in a register |
| Representation | 97 | `authority-valid` | `assurance-insufficient` (95), `mandate-withdrawn` (2) | Checker gap: approval levels and the status of a mandate |
| Representation | 1 | `authority-valid` | `representation-expired` | Missing from the trace: the time of receipt |
| Representation | 3 | `authority-valid` | `no-action` (2), `no-agreement` (1) | Checker gap: whether a message asks for anything, and commitments |
| Fitness | 5 | `fit-for-use` | also `no-claims` (3), `evidence-missing`, `unsupported-term` | Checker gap: claims delivered by reference, required claims, mappings |

The two programs therefore never judged a refused representation the same way: the recorded refusals of
authority rest on parts that this program does not check, or on a time that is not recorded.

## What the specifications leave out

1. **A proof without its payload.** 148 messages, those with larger content, carry a JWS with an empty payload
   (RFC 7515, appendix F). The specifications do not say that a proof may omit it. A reader built from the text
   refuses them. All 148 verify once the payload is taken to be the canonical form of the document.
2. **Numbers for the limits.** CORE-E-12 and MW-13 require limits on size, depth and number of nodes, and the
   baseline names a maximum lifetime and a clock allowance. Only the limit of 64 unnamed nodes has a number,
   so two implementations can disagree on `bounds-exceeded` and `lifetime-too-long`.
3. **Two refusal codes.** The text does not say which code to give when a peer steps down to a weaker configuration,
   or uses a form of name that is not accepted.
4. **The order for a public request.** CORE-IN-1 puts the expiry before the audience. CORE-E-1a and CORE-IN-2a put the
   audience first.
5. **The layout on the wire.** The documents do not say how a message holds its parts (`@included`, the graph that
   holds a statement's proof), how a statement is shown beside its signed form, the form of a key's name in a Data
   Integrity proof, or the `typ` values of signed statements.
6. **Inputs of a recorded run.** A trace does not state the time of receipt, the configurations that a receiver accepts, or
   the parties, keys and rules added while the run executes. The files do not say how a configuration or a branch changes
   its scenario. A third party cannot repeat every verdict from the trace and the scenario alone.
