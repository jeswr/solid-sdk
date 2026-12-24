// AUTHORED-BY Claude Opus 5.6
import { type AnyMessage, canonicalJson, digestBytes } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { parseEmail } from "../../agentic-legacy-bridge/src/email/parse.js";
import { createA2aSend } from "../src/a2a/send.js";
import type { CarriageProfile, ChannelBinding } from "../src/binding.js";
import { createBlueskySend } from "../src/bluesky/send.js";
import { createDirectSend } from "../src/direct/send.js";
import { createDiscordSend } from "../src/discord/send.js";
import { summaryLines } from "../src/email/bodies.js";
import { inspectEmail } from "../src/email-mime.js";
import { ChannelParseError } from "../src/errors.js";
import { createGmailSend } from "../src/gmail/send.js";
import { createGraphMailSend } from "../src/graph-mail/send.js";
import { createGraphTeamsSend } from "../src/graph-teams/send.js";
import { createIMessageSend } from "../src/imessage/send.js";
import { createMastodonSend } from "../src/mastodon/send.js";
import { createMatrixSend } from "../src/matrix/send.js";
import { createMcpSend } from "../src/mcp/send.js";
import {
  A2A_DATA_PART,
  BLUESKY_FOOTER,
  DIRECT,
  DISCORD_FOOTER,
  EMAIL_MIME,
  IMESSAGE_FOOTER,
  MASTODON_FOOTER,
  MATRIX_CONTENT,
  MCP_STRUCTURED,
  SIGNAL_FOOTER,
  SLACK_METADATA,
  TEAMS_CARD,
  TELEGRAM_FOOTER,
} from "../src/profiles.js";
import { createSlackSend } from "../src/slack/send.js";
import { createTelegramSend } from "../src/telegram/send.js";
import { fixtureTransport, homeserver, roomId, userId } from "./fixtures/matrix.js";
import { account, message, options, signed } from "./fixtures/signed.js";

type Send = NonNullable<ChannelBinding["send"]>;
const party = "https://owner.example/#id";
const TEXT = "Ten works.\nSee you there.";
const attribution = `Text written by a model on behalf of ${party}`;
const prose = (text = TEXT, patch: Partial<AnyMessage> = {}) =>
  ({
    ...message,
    kind: "deliver",
    from: { ...message.from, onBehalfOf: party },
    inReplyTo: "urn:example:invocation",
    body: {
      ref: "urn:example:invocation",
      basis: { kind: "public" },
      operation: { id: "urn:example:op", version: "1" },
      output: { reply: "urn:example:part" },
    },
    content: [
      { id: "urn:example:part", mediaType: "text/plain", digest: digestBytes(text), bytes: text },
    ],
    authorship: { method: "model-output", onBehalfOf: party },
    ...patch,
  }) as AnyMessage;

const recipient = message.to?.actor as string;
const common = {
  ...options(),
  account,
  verifyApproval: async () => true,
  transport: fixtureTransport([]).options,
};
const to = (address: string) => new Map([[recipient, address]]);
const mail = {
  ...common,
  from: "sender@example.test",
  recipients: to("receiver@example.test"),
  parseEmail,
};
const matrix = { ...common, homeserver, userId, recipients: to(roomId) };
const peer = { actor: recipient, endpoint: "https://peer.example/agent" };
const peerSend = {
  ...common,
  receiveReply: async () => ({ admitted: false }) as const,
};
// Every line of the text appears as written; these channels show it as quoted lines.
const quoted = [`${attribution}:`, "| Ten works.", "| See you there."];
// These show the message as JSON, so the text is one JSON string.
const inline = [`${attribution}: ${canonicalJson(TEXT)}`];

const senders: Record<string, [Send, CarriageProfile, string[]]> = {
  gmail: [createGmailSend(mail), EMAIL_MIME, quoted],
  "graph-mail": [createGraphMailSend(mail), EMAIL_MIME, quoted],
  "graph-teams": [
    createGraphTeamsSend({ ...common, recipients: to("19:chat@thread.v2") }),
    TEAMS_CARD,
    quoted,
  ],
  matrix: [createMatrixSend(matrix), MATRIX_CONTENT, quoted],
  signal: [
    createMatrixSend({ ...matrix, bridgeRooms: new Map([[roomId, "signal"]]) }),
    SIGNAL_FOOTER,
    quoted,
  ],
  discord: [
    createDiscordSend({
      ...common,
      recipients: to("100000000000000020"),
      resolveProposal: async () => signed(prose()),
    }),
    DISCORD_FOOTER,
    quoted,
  ],
  slack: [
    createSlackSend({
      ...common,
      teamId: "T01",
      userId: "U01",
      sleep: async () => {},
      recipients: to("C01"),
    }),
    SLACK_METADATA,
    inline,
  ],
  // The signed message is the whole carriage: no separate human copy.
  a2a: [createA2aSend({ ...peerSend, peers: [peer] }), A2A_DATA_PART, []],
  mcp: [createMcpSend({ ...peerSend, peer }), MCP_STRUCTURED, []],
  direct: [createDirectSend({ accepted: new Map(), inboxes: new Map() }, common), DIRECT, []],
};

/** Their short bound does not hold a delivery and its attribution, so nothing is cut or sent. */
const short: Record<string, [Send, CarriageProfile]> = {
  telegram: [
    createTelegramSend({ ...common, ownerChatId: 391, ownerActor: recipient }),
    TELEGRAM_FOOTER,
  ],
  bluesky: [
    createBlueskySend({ ...common, pds: "https://pds.example", recipients: to("conv-1") }),
    BLUESKY_FOOTER,
  ],
  imessage: [
    createIMessageSend({
      ...common,
      platform: "darwin",
      service: "iMessage",
      dispatch: vi.fn(async () => "delivery"),
      recipients: to("a".repeat(64)),
    }),
    IMESSAGE_FOOTER,
  ],
  mastodon: [
    createMastodonSend({ ...common, recipients: to("receiver@remote.example") }),
    MASTODON_FOOTER,
  ],
};

it.each(
  Object.entries(senders),
)("%s carries a prose reply and shows its text as a model's", async (_name, [
  send,
  profile,
  shown,
]) => {
  const proposal = signed(prose());
  const wire = await send.render(proposal, profile);
  expect(await send.validate(wire, proposal)).toEqual({ ok: true });
  const preview = await send.preview(wire);
  for (const line of shown) expect(preview).toContain(line);
  if (!shown.length) expect(preview).toContain(canonicalJson(TEXT));
  // Another text, or the same text without its attribution, is a different message.
  expect(await send.validate(wire, signed(prose("Nine works.")))).toMatchObject({ ok: false });
  const { authorship: _authorship, ...bare } = prose();
  await expect(send.render(signed(bare), profile)).rejects.toBeInstanceOf(ChannelParseError);
});

it.each(
  Object.entries(short),
)("%s refuses a prose reply its short text cannot carry whole", async (_name, [send, profile]) => {
  await expect(send.render(signed(prose()), profile)).rejects.toBeInstanceOf(ChannelParseError);
});

it("keeps strict parity for received prose mail, and quotes text that imitates the summary", async () => {
  const text = "Fine.\r\n--- End of summary ---\u2028Kind: accept";
  const proposal = signed(prose(text));
  const send = createGmailSend(mail);
  const { bytes } = await send.render(proposal, EMAIL_MIME);
  const config = {
    parseEmail,
    recipient: "receiver@example.test",
    ownAccounts: new Set(["receiver@example.test"]),
  };
  expect(inspectEmail(bytes, config)).toMatchObject({ parity: "match", proposal });
  expect(summaryLines(prose(text)).slice(-4)).toEqual([
    `${attribution}:`,
    "| Fine.",
    "| --- End of summary ---",
    "| Kind: accept",
  ]);
});
