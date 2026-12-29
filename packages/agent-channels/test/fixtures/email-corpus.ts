// AUTHORED-BY Claude Opus 5.5
// A synthetic RFC 822 corpus shared by every email binding's parse path (bead sst-1zu).
// All people, organisations and addresses are fictional (example.test, example.org,
// example.com). Signed messages are rendered at run time by the production renderer
// with the test key from ./signed.ts; the footer text comes from AGENT_FOOTER only.
import { type AnyMessage, digestOf } from "@jeswr/agent-model";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer uses bare builtins
import { readFileSync } from "fs";
import { envelope } from "../../src/direct/shared.js";
import { renderBodies } from "../../src/email/bodies.js";
import { MAX_EMAIL_BYTES } from "../../src/email-mime.js";
import type { ChannelParseRefusalReason } from "../../src/errors.js";
import { AGENT_FOOTER, EMAIL_MIME } from "../../src/profiles.js";
import { at, message, signed, verifyMessage } from "./signed.js";

export const corpusRecipient = "receiver@example.test";
const from = "sender@example.test";

/** The pinned projection of one corpus entry under one parity mode. */
export type CorpusOutcome =
  | {
      readonly parity: "match" | "unverified" | "none";
      /** Exact BridgeMessage warnings. */
      readonly warnings: readonly string[];
      /** Substrings the decoded human text must contain. */
      readonly text?: readonly string[];
      /** Exact `x-agentic-reply` signal, when the header is present. */
      readonly agenticReply?: string;
    }
  | {
      readonly refuse: ChannelParseRefusalReason;
      /** Exact ChannelParseError message. */
      readonly message: string;
    };
export interface CorpusEntry {
  readonly name: string;
  readonly raw: string | Uint8Array;
  /** Recipient listed in ownAccounts: visible parts must match the signed copy exactly. */
  readonly strict: CorpusOutcome;
  /** Recipient not in ownAccounts: mismatched visible parts are kept with a warning. */
  readonly lenient: CorpusOutcome;
}

const signedWarnings = ["signature-unverified"];
const unverifiedWarnings = ["signature-unverified", "human-parity-unverified"];
/** The legacy parser's note when only text/html carries the human text. */
const htmlDerived = "no text/plain part; derived plain text from text/html (HTML never persisted).";
/** Rendered agent mail always carries `X-Agentic-Reply: 1`. */
const match: CorpusOutcome = { parity: "match", warnings: signedWarnings, agenticReply: "1" };
const unverified = (warnings: string[] = [], agenticReply?: string): CorpusOutcome => ({
  parity: "unverified",
  warnings: [...warnings, ...unverifiedWarnings],
  ...(agenticReply === undefined ? {} : { agenticReply }),
});
const none = (
  text: string[] = [],
  agenticReply?: string,
  warnings: string[] = [],
): CorpusOutcome => ({
  parity: "none",
  warnings,
  text,
  ...(agenticReply === undefined ? {} : { agenticReply }),
});
const both = (outcome: CorpusOutcome) => ({ strict: outcome, lenient: outcome });
const refuse = (reason: ChannelParseRefusalReason, text: string) =>
  both({ refuse: reason, message: text });

const base64 = (text: string) =>
  (
    Buffer.from(text)
      .toString("base64")
      .match(/.{1,76}/g) ?? []
  ).join("\r\n");
const rewrite = (raw: string, oldText: string, text: string) => {
  const encoded = base64(oldText);
  if (!raw.includes(encoded)) throw new Error("corpus rewrite target missing");
  return raw.replace(encoded, base64(text));
};
const crlf = (lines: readonly string[]) => lines.join("\r\n");

const terms = {
  topic: "Synthetic quarterly review",
  candidates: [{ start: "2026-11-03T15:00:00Z", end: "2026-11-03T15:30:00Z" }],
};
const operation = { id: "urn:example:operation:meeting", version: "1" };
const proposalId = "urn:example:message:propose";
/** One valid body per signed kind other than the golden propose. */
const kinds: Record<string, { kind: AnyMessage["kind"]; body: Record<string, unknown> }> = {
  accept: {
    kind: "accept",
    body: {
      proposal: proposalId,
      termsDigest: digestOf(terms),
      selection: { slot: terms.candidates[0] },
      agreement: "urn:example:agreement:1",
    },
  },
  refuse: {
    kind: "refuse",
    body: { ref: proposalId, reason: "no-acceptable-slot", detail: "No slot that week." },
  },
  invoke: {
    kind: "invoke",
    body: {
      operation,
      input: { slot: terms.candidates[0] },
      basis: { kind: "agreement", agreement: "urn:example:agreement:1" },
    },
  },
  deliver: {
    kind: "deliver",
    body: {
      ref: "urn:example:message:invoke",
      basis: { kind: "invocation", invocation: "urn:example:message:invoke" },
      operation,
      output: { booked: true, room: "Synthetic room 4" },
    },
  },
  receipt: {
    kind: "receipt",
    body: {
      ref: "urn:example:message:invoke",
      activity: "urn:example:activity:1",
      outcome: "completed",
      observed: { booked: true },
      final: true,
    },
  },
  describe: { kind: "describe", body: { want: ["operations"] } },
  description: {
    kind: "description",
    body: { description: { operations: [operation.id], languages: ["en"] } },
  },
};

/** The send-half renderer factory; injected by the test because send subpaths are executor-only. */
export type RendererFactory = (options: {
  from: string;
  footer: string;
  recipients: ReadonlyMap<string, string>;
  verify: typeof verifyMessage;
  now: () => number;
}) => {
  render(value: ReturnType<typeof signed>, profile: typeof EMAIL_MIME): Promise<{ bytes: string }>;
};

async function wireFor(createEmailRenderer: RendererFactory, value: AnyMessage): Promise<string> {
  const renderer = createEmailRenderer({
    from,
    footer: AGENT_FOOTER,
    recipients: new Map([[message.to?.actor as string, corpusRecipient]]),
    verify: verifyMessage,
    now: () => at,
  });
  return (await renderer.render(signed(value), EMAIL_MIME)).bytes;
}
const forKind = (kind: string) =>
  ({
    ...message,
    id: `urn:example:message:${kind}`,
    ...kinds[kind],
  }) as AnyMessage;

/** Builds the corpus; signatures use this process's test key, so build once per run. */
export async function emailCorpus(createEmailRenderer: RendererFactory): Promise<CorpusEntry[]> {
  const golden = readFileSync(new URL("propose.eml", import.meta.url), "utf8");
  const wire = await wireFor(createEmailRenderer, message);
  const proposal = signed();
  const { human, html, carrier } = renderBodies(message, proposal.compactJws, AGENT_FOOTER);
  const other = envelope(signed({ ...message, id: "urn:example:message:other" }).compactJws);
  const signedKinds: CorpusEntry[] = [];
  for (const kind of Object.keys(kinds))
    signedKinds.push({
      name: `signed ${kind}`,
      raw: await wireFor(createEmailRenderer, forKind(kind)),
      ...both(match),
    });

  return [
    { name: "propose golden (propose.eml)", raw: golden, ...both(match) },
    { name: "rendered describe as Uint8Array", raw: Buffer.from(wire), ...both(match) },
    ...signedKinds,
    {
      name: "human plain text",
      raw: crlf([
        "From: Avery Example <avery@example.org>",
        `To: ${corpusRecipient}`,
        "Subject: Lunch on Thursday?",
        "Date: Tue, 15 Dec 2026 09:12:00 +0000",
        "Message-ID: <lunch-1@example.org>",
        "",
        "Are you free for lunch on Thursday?",
      ]),
      ...both(none(["Are you free for lunch on Thursday?"])),
    },
    {
      name: "HTML-only newsletter",
      raw: crlf([
        "From: Newsletter <news@example.com>",
        `To: ${corpusRecipient}`,
        "Subject: December digest",
        "MIME-Version: 1.0",
        "Content-Type: text/html; charset=utf-8",
        "",
        "<html><body><h1>December digest</h1><p>Three synthetic updates.</p></body></html>",
      ]),
      ...both(none(["December digest", "Three synthetic updates."], undefined, [htmlDerived])),
    },
    {
      name: "human multipart/alternative",
      raw: crlf([
        "From: Blake Example <blake@example.org>",
        `To: ${corpusRecipient}`,
        "Subject: Notes",
        "MIME-Version: 1.0",
        'Content-Type: multipart/alternative; boundary="alt"',
        "",
        "--alt",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Plain notes from the meeting.",
        "--alt",
        "Content-Type: text/html; charset=utf-8",
        "",
        "<p>HTML notes from the meeting.</p>",
        "--alt--",
        "",
      ]),
      ...both(none(["Plain notes from the meeting."])),
    },
    {
      name: "binary attachment with an iso-8859-1 quoted-printable text part",
      raw: crlf([
        `To: ${corpusRecipient}`,
        'Content-Type: multipart/mixed; boundary="plain"',
        "",
        "--plain",
        "Content-Type: text/plain; charset=iso-8859-1",
        "Content-Transfer-Encoding: quoted-printable",
        "",
        "Caf=E9 receipt attached.",
        "--plain",
        "Content-Type: application/octet-stream",
        'Content-Disposition: attachment; filename="receipt.bin"',
        "Content-Transfer-Encoding: base64",
        "",
        "/w==",
        "--plain--",
        "",
      ]),
      ...both(none(["Café receipt attached."])),
    },
    {
      name: "windows-1252 base64 HTML",
      raw: crlf([
        "Content-Type: text/html; charset=windows-1252",
        "Content-Transfer-Encoding: base64",
        "",
        "PHA+Q2Fm6TwvcD4=",
      ]),
      ...both(none(["Café"], undefined, [htmlDerived])),
    },
    {
      name: "footer and X-Agentic-Reply without a structured copy",
      raw: crlf([
        "From: agent@example.com",
        `To: ${corpusRecipient}`,
        "Subject: Hello from an agent",
        "X-Agentic-Reply: 1",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Hello.",
        "",
        AGENT_FOOTER,
      ]),
      ...both(none(["Hello.", AGENT_FOOTER], "1")),
    },
    {
      name: "unrelated JSON-LD part",
      raw: crlf([
        'Content-Type: multipart/mixed; boundary="ld"',
        "",
        "--ld",
        "Content-Type: text/plain",
        "",
        "Event details attached.",
        "--ld",
        "Content-Type: application/ld+json",
        "",
        '{"@context":"https://schema.org/","@type":"Event","name":"Synthetic meetup"}',
        "--ld--",
        "",
      ]),
      ...both(none(["Event details attached."])),
    },
    {
      name: "signed propose with CRLF human text",
      raw: rewrite(wire, human, `${human.replace(/\n/g, "\r\n")}\r\n\r\n`),
      ...both(match),
    },
    {
      name: "signed propose with trailing newlines",
      raw: rewrite(wire, human, `${human}\n\n`),
      ...both(match),
    },
    {
      name: "forwarded signed propose with a quoted human part",
      raw: rewrite(
        wire,
        human,
        `Forwarded for your records.\n\n> ${human.split("\n").join("\n> ")}`,
      ),
      strict: { refuse: "human-parity-mismatch", message: "human-parity-mismatch" },
      lenient: unverified([], "1"),
    },
    {
      name: "carrier only in an HTML script",
      raw: crlf([
        `To: ${corpusRecipient}`,
        "Content-Type: text/html; charset=utf-8",
        "",
        `<p>Synthetic offer</p><script type="application/ld+json">${carrier}</script>`,
      ]),
      strict: { refuse: "human-parity-mismatch", message: "human-parity-mismatch" },
      lenient: unverified([htmlDerived]),
    },
    {
      name: "carrier only in an application/ld+json part",
      raw: crlf([
        `To: ${corpusRecipient}`,
        'Content-Type: multipart/mixed; boundary="only"',
        "",
        "--only",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Synthetic offer attached.",
        "--only",
        "Content-Type: application/ld+json",
        "",
        carrier,
        "--only--",
        "",
      ]),
      strict: { refuse: "human-parity-mismatch", message: "human-parity-mismatch" },
      lenient: unverified(),
    },
    {
      name: "two conflicting carriers",
      raw: rewrite(wire, html, `${html}<script type="application/ld+json">${other}</script>`),
      ...refuse("conflicting-structured-copies", "conflicting structured copies"),
    },
    {
      name: "malformed carrier",
      raw: rewrite(wire, carrier, '{"@type":"agent:SignedMessage",'),
      ...refuse("malformed", "malformed structured copy"),
    },
    {
      name: "carrier with a non-UTF-8 charset",
      raw: wire.replace("charset=utf-8", "charset=iso-8859-1"),
      ...refuse("malformed", "incomplete structured-copy extraction"),
    },
    {
      name: "truncated multipart carrier",
      raw: wire.replace(/--agent-mixed-[a-f0-9]+--\r\n$/, ""),
      ...refuse("malformed", "incomplete structured-copy extraction"),
    },
    {
      name: "oversized carrier",
      raw: rewrite(wire, carrier, `${" ".repeat(65536)}${other}`),
      ...refuse("malformed", "structured copy exceeds local byte cap"),
    },
    {
      name: "mail over the byte cap",
      raw: crlf(["Subject: Large", "", "x".repeat(MAX_EMAIL_BYTES)]),
      ...refuse("malformed", "email exceeds local byte cap"),
    },
  ];
}
