// AUTHORED-BY Claude Opus 5.5
// Runs one synthetic email corpus through every email binding's parse path (bead sst-1zu):
// Gmail and Microsoft Graph mail must project each entry to the same BridgeMessage, or
// refuse it with the same ChannelParseError, under both STRICT and LENIENT parity.
import { describe, expect, it } from "vitest";
import { parseEmail } from "../../agentic-legacy-bridge/src/email/parse.js";
import type { ChannelBinding } from "../src/binding.js";
import { createEmailRenderer } from "../src/email-mime/send.js";
import { inspectEmail } from "../src/email-mime.js";
import { ChannelParseError } from "../src/errors.js";
import { createGmailReader } from "../src/gmail.js";
import { createGraphMailReader } from "../src/graph-mail.js";
import type { BridgeMessage } from "../src/message.js";
import { RecordingTokenProvider } from "../src/testing.js";
import { type CorpusOutcome, corpusRecipient, emailCorpus } from "./fixtures/email-corpus.js";

const corpus = await emailCorpus(createEmailRenderer);
const modes = {
  strict: new Set([corpusRecipient]),
  lenient: new Set<string>(),
} as const;
function readers(ownAccounts: ReadonlySet<string>) {
  const config = { parseEmail, recipient: corpusRecipient, ownAccounts };
  return {
    config,
    gmail: createGmailReader({ ...config, tokens: new RecordingTokenProvider() }),
    graph: createGraphMailReader({ ...config, tokens: new RecordingTokenProvider() }),
  };
}
type Result = { ok: true; message: BridgeMessage } | { ok: false; error: ChannelParseError };
function parse(binding: ChannelBinding, id: string, raw: string | Uint8Array): Result {
  try {
    return { ok: true, message: binding.ingest.parse({ id, raw }) };
  } catch (error) {
    expect(error).toBeInstanceOf(ChannelParseError);
    return { ok: false, error: error as ChannelParseError };
  }
}

it("covers every corpus category once, with unique names", () => {
  expect(corpus.length).toBeGreaterThanOrEqual(20);
  expect(new Set(corpus.map((entry) => entry.name)).size).toBe(corpus.length);
  const outcomes = corpus.flatMap((entry) => [entry.strict, entry.lenient]);
  for (const parity of ["match", "unverified", "none"])
    expect(outcomes.some((o) => "parity" in o && o.parity === parity)).toBe(true);
  for (const reason of ["human-parity-mismatch", "conflicting-structured-copies", "malformed"])
    expect(outcomes.some((o) => "refuse" in o && o.refuse === reason)).toBe(true);
});

describe.each(Object.keys(modes) as Array<keyof typeof modes>)("%s parity", (mode) => {
  const { config, gmail, graph } = readers(modes[mode]);
  it.each(corpus.map((entry) => [entry.name, entry] as const))("%s", (_name, entry) => {
    const expected: CorpusOutcome = entry[mode];
    const fromGmail = parse(gmail, "gmail-item", entry.raw);
    const fromGraph = parse(graph, "graph-item", entry.raw);
    if ("refuse" in expected) {
      for (const result of [fromGmail, fromGraph]) {
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect({ reason: result.error.reason, message: result.error.message }).toEqual({
          reason: expected.refuse,
          message: expected.message,
        });
      }
      return;
    }
    if (!fromGmail.ok) throw fromGmail.error;
    if (!fromGraph.ok) throw fromGraph.error;
    expect(fromGraph.message).toEqual(fromGmail.message);
    const message = fromGraph.message;
    expect(message.channel).toBe("email");
    expect(message.warnings).toEqual(expected.warnings);
    for (const text of expected.text ?? []) expect(message.textBody).toContain(text);
    expect(message.signals["x-agentic-reply"]).toBe(expected.agenticReply);
    expect(inspectEmail(entry.raw, config).parity).toBe(expected.parity);
  });
});

it("diverges on LinkedIn notification mail by design: only Gmail triages it", () => {
  const { gmail, graph } = readers(modes.strict);
  const raw = [
    "From: messages-noreply@linkedin.com",
    `To: ${corpusRecipient}`,
    "Subject: Synthetic notification",
    "",
    "You have a new message.",
  ].join("\r\n");
  const fromGmail = gmail.ingest.parse({ id: "a", raw });
  const fromGraph = graph.ingest.parse({ id: "a", raw });
  expect(fromGraph).toMatchObject({ channel: "email", warnings: [] });
  expect(fromGmail).toEqual({
    ...fromGraph,
    channel: "linkedin-proxy",
    warnings: ["linkedin-proxy-unverified"],
  });
});
