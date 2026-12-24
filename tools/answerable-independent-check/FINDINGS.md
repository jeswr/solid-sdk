<!-- AUTHORED-BY Claude Opus 5.6 -->
# Findings, 24 December 2026

336 recorded runs, 3,199 received messages (3,056 distinct).

## Results

**Shapes.** All 3,056 distinct messages conform to the published shapes under pySHACL.

**Integrity.** The two programs give the same verdict and reason for 3,023 of the 3,199
messages: 3,013 are intact, and 10 are refused, for seven different reasons. The other 176:

| Messages | This checker | Reference implementation | Why |
|---|---|---|---|
| 117 | `unsigned-public-request` | `intact` | Both admit. The specification asks for the first code (CORE-E-1a) and records that `public-read/0.1` does not use it yet |
| 30 | receiver or key not known | `intact` | Parties that a configuration adds in code and the scenario files do not describe |
| 18 | `unsupported-configuration` | `intact` | The list of configurations a receiver accepts is not in the recorded inputs |
| 3 | retry, no verdict | `intact` once, none twice | CORE-IN-2a. The one verdict is the engine looking again at a message it had held |
| 2 | `intact` | `human-parity-mismatch` | The readable copy of an email, which this checker does not see |
| 2 | `intact` | `lifetime-too-long`, `bounds-exceeded` | Finding 2 |
| 2 | another refusal code | `unsupported-configuration`, `configuration-mismatch` | Both refuse. Finding 3 |
| 2 | `intact` | `sender-key-mismatch`, `bad-signature` | A fetched profile and a selective disclosure, which this checker does not cover |

No message is refused by one program and admitted by the other when both had the same inputs
and the check is one this program makes, apart from the two limits in finding 2.

**Representation.** 1,217 messages whose statement of representation is in the baseline form
pass in both. 96 more verify here, and the reference implementation then asks for a stronger
approval, which this checker does not assess. Five differ because they need the status of a
mandate, a registry, or the time of receipt.

**Claims.** 1,207 signed claims verify. Four do not: two forged ones, which the reference
implementation also refuses, and two signed by a party the scenario files do not describe.
Two messages carry a stale claim, and both programs call it `stale-data`.

## What the specifications leave out

1. **A detached proof.** 148 messages, those with larger content, carry a JWS with an empty
   payload (RFC 7515, appendix F). The specifications do not say that a proof may be detached. A reader
   built from the text refuses them. All 148 verify once the payload is taken to be the
   canonical form of the document.
2. **Numbers for the limits.** CORE-E-12 and MW-13 require limits on size, depth and number of
   nodes, and the baseline names a maximum lifetime and a clock allowance. Only the limit of
   64 unnamed nodes has a number, so two implementations can disagree on `bounds-exceeded`
   and `lifetime-too-long`.
3. **Two refusal codes.** The text does not say which code to give when a peer steps down to a
   weaker configuration, or uses an identity method that is not accepted.
4. **The layout on the wire.** The documents do not say how a message holds its parts
   (`@included`, the graph that holds a statement's proof), nor give the `typ` values of the
   signed statements. An implementer has to read them from the context and from examples.
5. **Inputs of a recorded run.** A trace does not state the time of receipt, the
   configurations a receiver accepts, or parties a configuration adds, so a third party cannot
   repeat every verdict from the trace and the scenario alone.
