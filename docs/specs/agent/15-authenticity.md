<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-46) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
# Authenticity

Draft 0.5, 13 November 2026. Layer 3 of the paper's seven gaps.

Revised 14 December 2026: AY-8 says how an authenticity profile treats a message with no
proof, which a configuration may allow as a public request (CORE-M-13, CORE-E-1a). The draft
number is unchanged because the configurations and the layer versions published in the
registry name it.

Revised 28 December 2026: `jws` points to the rule for a proof that leaves its payload out
(MW-15a) and to the values of `typ` (MW-25). Both are version 0.2 of that profile.

**Question: is this statement really from its source?**

## What this layer decides

An authenticity profile says how a statement is tied to the party that made it, so that a
receiver can check the tie without asking that party. It covers the proof over a whole
message and the proofs on the statements a message carries as evidence, such as a bank's
signed balance.

It establishes two things: the statement has not been changed, and a known key made it. It
establishes nothing more (CORE-D-2). Whether the key's owner is accepted is the trust
framework's question. How much weight the statement gets is the reliance layer's question.

## What an authenticity profile must define

- **AY-1. What is protected.** The exact bytes or the exact graph the proof covers, and the
  canonical form used to get them.
- **AY-2. Algorithms.** The signature or proof algorithms allowed, by name. A verifier MUST
  check that the algorithm used is the one the configuration names, and MUST refuse a proof
  whose header asks for another.
- **AY-3. Binding the parts.** How the proof covers every signed part of a message (CORE-M-1)
  and how a statement carried as evidence is tied to the content item it supports
  (CORE-M-5).
- **AY-4. Result.** What a verifier reports: the object checked by digest, the property
  tested, the mechanism, the key, the time, the outcome, and the limits. The property tested
  is never "true" or "authorized".
- **AY-5. Partial disclosure.** Whether a holder can show part of a signed statement, what
  the verifier can then conclude, and whether two showings can be linked.
- **AY-6. Derived statements.** Whether a proof can establish a statement the issuer never
  signed as such, like "above a threshold", for which rules, and exactly what is then
  proved. Such a proof is the `proved` assurance of a derivation and MUST meet DER-13.
- **AY-7. Failure.** The verdict and reason code for each way verification can fail. A profile
  that cannot verify MUST fail; it MUST NOT pass a statement through unverified.
- **AY-8. Messages without a proof.** A profile applies to every message that carries a
  proof. A configuration MAY list kinds of request that may travel without one, as public
  requests (CORE-M-13). The list is part of the configuration, not of the profile. Under
  such a configuration a message of a listed kind with no proof is checked under
  CORE-E-1a. Record the integrity result under Answerable Core §9. No object was verified
  and no key was used. A message with no proof that is of any other kind, or that
  names or carries what CORE-M-13 forbids, is refused with `unsigned-not-allowed`. One
  that is eligible and fails another part of CORE-E-1a is refused with the code that
  clause's order of precedence gives, such as `expired` or `replay-conflict`. A message of a listed kind that
  carries a proof is verified in full under the profile. The answer to a public request
  always carries a proof.

## Which checks draw on it

Inbound integrity, for the message proof. Inbound trust framework and reliance, for evidence. Outbound
disclosure, which chooses how little to show. Outbound accountability, which attaches the proofs.

## Profiles

<!-- generated:profiles-15 from docs/specs/agent/formal by tools/answerable-spec. Do not edit here. -->
| Profile | Name | Status | Builds on | Maturity of what it builds on | IRI |
|---|---|---|---|---|---|
| `jws` | Signed statement (JWS) | Baseline | JWS (RFC 7515), EdDSA or ES256, JCS (RFC 8785) | Standard | `https://answerableagents.org/ns/profile/authenticity/jws` |
| `data-integrity` | Data Integrity proof | Defined | W3C Data Integrity 1.0, EdDSA and ECDSA cryptosuites | Standard | `https://answerableagents.org/ns/profile/authenticity/data-integrity` |
| `origin-hosted` | Served from the source's domain | Defined | HTTPS, a register that anchors sources to addresses | Standard | `https://answerableagents.org/ns/profile/authenticity/origin-hosted` |
| `selective-disclosure` | Selective disclosure | Sketch | SD-JWT VC, `ecdsa-sd-2023`; BBS | Standard; BBS is a candidate | `https://answerableagents.org/ns/profile/authenticity/selective-disclosure` |
| `zk-query-proof` | Zero-knowledge proof of a query | Sketch | Proofs of query results over signed credentials | Research | `https://answerableagents.org/ns/profile/authenticity/zk-query-proof` |
<!-- /generated:profiles-15 -->

### `jws`

*Versions.* The proof without its payload and the values of `typ`, added on 28 December 2026,
are version 0.2 of `jws`. Version 0.1 is the text its registry entry pins (`ans:definedAt`),
and it is unchanged (CORE-L-15): a configuration that selects version 0.1 is not bound by them.
Version 0.2 has no description in the registry on 28 December 2026, so it cannot yet be
selected.

A message is a JSON object. Its signed parts are put in canonical form (JCS), and the proof is
a compact JWS over them with EdDSA (Ed25519) or ES256, as the configuration says. The key is
named by its thumbprint. Header fields that would let the message supply its own key are
refused. The proof of a message may leave its payload out (MW-15a), and the `typ` of a proof
says what was signed (MW-25). Digests are SHA-256 over the canonical form. A statement carried
as evidence is itself a JWS, and the content item it supports names it by digest.

In the words of the Verifiable Credentials specifications this is an enveloping proof, and a
verifiable message under this profile can be read as a verifiable presentation made by the
sending agent as holder.

The whole statement is shown or none of it. The same signature is seen by every receiver, so
receivers can link showings.

### `data-integrity`

The message and the statements it carries are RDF graphs. The proof is a Data Integrity proof
over the canonical graph, using a registered cryptosuite. This is an embedded proof. It suits
exchanges where the content is already linked data, and it lets a graph carry proofs from
several parties, which the agreement credential profile uses. Canonicalizing a graph costs
more than canonicalizing JSON and has its own failure modes, which is why it is not the
baseline.

### `origin-hosted`

A statement is accepted as coming from a source because it was fetched from an address that
a register ties to that source. There is no signature on the statement. This is how most
public product data is published today, and the register that maps a lender to its product
address is what anchors it.

- The verifier MUST take the address from the register, not from the message that pointed
  to it.
- The statement cannot be shown to a third party later, because nothing in it proves where
  it came from. The verifier's record of having fetched it is the only evidence.
- An index MUST NOT be used as the source under this profile. The verifier fetches from the
  source itself.

### `selective-disclosure`

The issuer signs a statement in a form that lets the holder show some claims and withhold
others. The agent's disclosure check picks the claims the purpose needs. The verifier learns
those claims and that the issuer signed a statement containing them. With signature schemes
that support it, two showings cannot be linked; with the others they can, and the profile
parameter says which is in use. In the terms of the derived data document this is a
derivation whose rule is a projection, assured `proved`. Sketch only.

### `zk-query-proof`

The holder proves that a query over statements signed by named issuers has a stated result,
without showing the statements: "the sum of the last twelve months of net pay, from payslips
signed by this employer, is above this amount". AY-6 applies in full. The proof states the
query, the issuers whose signatures were checked inside it, the period, the units and the
assumptions, as a derivation record (DER-7) with the assurance `proved`. The query is a
rule in the language of DER-5. A verifier MUST NOT conclude anything the proof does not state. In particular,
a proof about signed data says nothing about whether the issuer is accepted; the source
check still runs on the issuers named (DER-18), and a proof over the statements a holder
chose to supply says nothing about statements it left out (DER-24). Sketch only; the existing zero-knowledge
specifications will be brought in as this profile.

## Open questions

- Post-quantum signature algorithms, and how a configuration moves from one algorithm to
  another without a gap.
- A common result format for AY-4 across profiles, so that records from different profiles can
  be compared.
