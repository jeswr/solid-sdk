<!-- AUTHORED-BY Claude Opus 5.6 -->
# Independent check of Answerable messages

A second reader for Answerable messages, written in Python from `docs/specs/agent` without
reading the reference implementation's checking code. It replays every message received in the
recorded runs (`packages/agent-reference/traces`) and compares its verdicts with the ones the
reference implementation recorded.

It uses `cryptography`, PyLD, rdflib and pySHACL, and shares no code or library with the
reference implementation. It reads the published context and shapes from
`packages/agent-reference/vocab`.

```sh
pip install -r requirements.txt
python3 -m unittest                              # its own tests
python3 compare.py --json rows.json              # about 30 seconds on 4 cores
python3 compare.py --shapes                      # also the SHACL shapes
```

## What it checks

- **Reading and integrity:** strict parsing, pinned contexts, undefined names, the proof (`jws`
  and `eddsa-rdfc-2022`), the sender's key, the configuration, the audience, the time window
  and replay.
- **Statements of representation** in the baseline form: who signed, for which agent, for
  which operations, until when.
- **Signed claims** in the baseline form: the signature, that the issuer holds the key, and
  the accepted methods and maximum age of the domain profile.

It does not check terms, agreements, mandates, approvals, records, transports, or the
credential formats of the other profiles.

Results and what they say about the specifications are in [FINDINGS.md](FINDINGS.md).

## How independent it is

It is a separate program, in another language, with other libraries. It is not the work of an
independent party. Read these limits with any result:

- A model of the same family wrote the specifications, the reference implementation and this
  program.
- The specifications do not describe the full wire layout. Where each part of a message sits
  was read from the published context and the recorded messages.
- The way the public test keys are derived was read from the reference implementation, and the
  names, keys and source rules each receiver holds come from the scenario files.
- Two rules were added after the first comparison: a proof may be detached, and an identical
  retry gets no second verdict. The first version is commit `a07908510`.
- The traces do not record when a message was received or which configurations a receiver
  accepts. `compare.py` infers both.
- It only reads. It has never sent a message to the reference implementation.
