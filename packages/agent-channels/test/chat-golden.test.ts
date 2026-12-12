// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { canonicalJson, digestBytes, recordFromTurtle } from "@jeswr/agent-model";
// biome-ignore lint/style/useNodejsImportProtocol: the agent guard requires bare imports
import { readFileSync } from "fs";
import { expect, it, vi } from "vitest";
import type { ChannelBinding } from "../src/binding.js";
import { createBlueskySend } from "../src/bluesky/send.js";
import { createBlueskyReader } from "../src/bluesky.js";
import { capabilityToTurtle } from "../src/capability.js";
import { ChannelParseError, SendNotDispatchedError } from "../src/errors.js";
import { createIMessageSend } from "../src/imessage/send.js";
import { createIMessageReader } from "../src/imessage.js";
import { AGENT_FOOTER } from "../src/profiles.js";
import { createSlackSend } from "../src/slack/send.js";
import { createSlackReader } from "../src/slack.js";
import { createTelegramSend } from "../src/telegram/send.js";
import { createTelegramReader } from "../src/telegram.js";
import type { Wire } from "../src/types.js";
import { fixtureTransport, required } from "./fixtures/matrix.js";
import { account, message, options, signed, verifyMessage } from "./fixtures/signed.js";

const channels = ["slack", "bluesky", "telegram", "imessage", "sms"] as const;
type Channel = (typeof channels)[number];
const hash = "a".repeat(64);
const actor = required(message.to).actor;
const body = `Agent describe: {}\n${AGENT_FOOTER}`;
const destinations = {
  slack:
    "Slack workspace: T01\nSlack user: U01\nSlack channel: C01\nSlack client message ID: <uuid>",
  bluesky: "Bluesky PDS: https://pds.example\nBluesky conversation: conv-1",
  telegram: "Telegram owner chat: 391",
  imessage: `Messages service: iMessage\nRecipient handle hash: ${hash}`,
  sms: `Messages service: SMS\nRecipient handle hash: ${hash}`,
};

function fixture(channel: Channel) {
  const fake = fixtureTransport([]);
  const verify = vi.fn(verifyMessage);
  const verifyApproval = vi.fn(async () => true);
  const common = { ...options(), account, transport: fake.options, verify, verifyApproval };
  const never = () => {
    throw new Error("unexpected I/O");
  };
  const dispatch = vi.fn(async () => "delivery");
  const handlers = { ...fake, verify, verifyApproval, dispatch, tokens: common.tokens };
  let reader: ChannelBinding, send: NonNullable<ChannelBinding["send"]>;
  if (channel === "slack") {
    const config = { ...common, teamId: "T01", userId: "U01", sleep: never };
    reader = createSlackReader({
      ...config,
      tokens: { read: never, socket: never },
      socket: { read: never },
      parseSlack: never,
      channels: ["C01"],
    });
    send = createSlackSend({ ...config, recipients: new Map([[actor, "C01"]]) });
  } else if (channel === "bluesky") {
    const config = { ...common, pds: "https://pds.example" };
    reader = createBlueskyReader({
      ...config,
      ownerDid: "did:plc:owner",
      conversations: ["conv-1"],
    });
    send = createBlueskySend({ ...config, recipients: new Map([[actor, "conv-1"]]) });
  } else if (channel === "telegram") {
    const config = { ...common, ownerChatId: 391, ownerActor: actor };
    reader = createTelegramReader({ ...config, onTurn: never });
    send = createTelegramSend(config);
  } else {
    const config = {
      ...common,
      platform: "darwin",
      service: channel === "sms" ? "SMS" : "iMessage",
    } as const;
    reader = createIMessageReader({ ...config, source: { readOnly: never }, hashHandle: never });
    send = createIMessageSend({ ...config, dispatch, recipients: new Map([[actor, hash]]) });
  }
  return { ...handlers, reader, send, profile: reader.carriage };
}
function rewrite(wire: Wire, change: (value: ReturnType<typeof JSON.parse>) => void) {
  const value = JSON.parse(wire.bytes);
  change(value);
  const bytes = canonicalJson(value);
  return { ...wire, bytes, digest: digestBytes(bytes) };
}
it.each(
  channels,
)("pins %s capability RDF, destination and wire-only approval text", async (channel) => {
  const r = fixture(channel);
  const descriptor = r.reader.describe("connected");
  const turtle = await capabilityToTurtle(descriptor);
  const golden = readFileSync(
    new URL(`./fixtures/${channel}-capability.ttl`, import.meta.url),
    "utf8",
  );
  expect(`# AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)\n${turtle}`).toBe(golden);
  expect(await recordFromTurtle(turtle, descriptor.id)).toEqual(descriptor);
  expect(r.reader.describe("disabled").credentialState).toBe("disabled");
  expect(r.reader.send).toBeUndefined();
  const proposal = signed();
  const wire = await r.send.render(proposal, r.profile);
  r.verify.mockClear();
  const preview = await r.send.preview(wire);
  const prefix = `Where it is sent:\nAccount: test-account\n${destinations[channel]}\n\n`;
  const signedContent = `Signed message sent to the recipient's agent:\n${canonicalJson(message)}\n\nWhat the recipient sees:\n`;
  if (channel === "slack") {
    const uuid = JSON.parse(wire.bytes).request.client_msg_id;
    expect(uuid).toMatch(/^[a-f0-9-]{36}$/);
    expect(preview.replace(uuid, "<uuid>")).toBe(prefix + signedContent + body);
  } else expect(preview).toBe(prefix + body);
  expect(r.verify).not.toHaveBeenCalled();
  expect(r.tokens.calls).toEqual([]);
  expect(r.verifyApproval).not.toHaveBeenCalled();
  expect(r.transport).not.toHaveBeenCalled();
  expect(r.dispatch).not.toHaveBeenCalled();
  expect(await r.send.validate(wire, proposal)).toEqual({ ok: true });
  expect(r.send.finalAbsence).toBeUndefined();
  if (channel !== "slack") expect(r.send.lookup).toBeUndefined();
});
it.each(
  channels,
)("refuses redirected or hidden %s deliveries before obtaining a grant", async (channel) => {
  const r = fixture(channel);
  const proposal = signed();
  const wire = await r.send.render(proposal, r.profile);
  const attack = rewrite(wire, ({ request }) => {
    if (channel === "telegram") request.chat_id = 999;
    else if (channel === "bluesky") request.convoId = "other";
    else if (channel === "slack") request.channel = "C99";
    else request.handleHash = "b".repeat(64);
  });
  expect(await r.send.preview(attack)).not.toEqual(await r.send.preview(wire));
  expect(await r.send.validate(attack, proposal)).toEqual({
    ok: false,
    reason: "terms-digest-mismatch",
  });
  const hidden = rewrite(wire, ({ request }) => {
    request.forward_to = "other";
  });
  const altered = rewrite(wire, ({ request }) => {
    if (channel === "telegram") request.entities[0].url = "https://wrong.example";
    else if (channel === "bluesky") request.message.facets[0].index.byteStart = 1;
    else if (channel === "slack") request.blocks[1].elements[0].text = "other";
    else request.service = "unknown";
  });
  const options = { tokens: r.tokens, account, assertAuthority: vi.fn(), dryRun: false };
  for (const bad of [
    altered,
    hidden,
    rewrite(wire, (v) => {
      v.route[""] = "hidden";
    }),
    { ...wire, digest: "wrong" },
  ]) {
    await expect(r.send.preview(bad)).rejects.toThrow(ChannelParseError);
    await expect(r.send.transmit(bad, options)).rejects.toThrow(SendNotDispatchedError);
  }
  await expect(r.send.transmit(attack, options)).rejects.toThrow(SendNotDispatchedError);
  expect(await r.send.validate({ ...wire, bytes: "{}" }, proposal)).toEqual({
    ok: false,
    reason: "malformed",
  });
  expect(r.tokens.calls).toEqual([]);
  expect(r.verifyApproval).not.toHaveBeenCalled();
  expect(r.transport).not.toHaveBeenCalled();
  expect(r.dispatch).not.toHaveBeenCalled();
});
it("refuses unsigned substitution, misleading text, wrong scope and oversized messages", async () => {
  const r = fixture("bluesky");
  const proposal = signed();
  const wire = await r.send.render(proposal, r.profile);
  await expect(r.send.render(proposal, { ...r.profile, maxBytes: 257 })).rejects.toThrow(
    ChannelParseError,
  );
  await expect(
    r.send.render({ ...proposal, message: { ...message, id: "urn:forged" } }, r.profile),
  ).rejects.toThrow(ChannelParseError);
  r.verify.mockResolvedValueOnce({}).mockResolvedValueOnce({ ...message, id: "urn:other" });
  for (let i = 0; i < 2; i++)
    await expect(r.send.render(proposal, r.profile)).rejects.toThrow(ChannelParseError);
  for (const want of ["Where it is sent:", "😀".repeat(80), "invisible\u202e"]) {
    await expect(
      r.send.render(signed({ ...message, body: { want: [want] } }), r.profile),
    ).rejects.toThrow(ChannelParseError);
  }
  await expect(
    r.send.transmit(wire, {
      account,
      tokens: { send: r.tokens.read.bind(r.tokens) as never },
      assertAuthority: vi.fn(),
      dryRun: false,
    }),
  ).rejects.toThrow(SendNotDispatchedError);
  expect(r.transport).not.toHaveBeenCalled();
  r.queue.push(new Response("", { status: 503 }));
  await expect(
    r.send.transmit(wire, { account, tokens: r.tokens, assertAuthority: vi.fn(), dryRun: false }),
  ).rejects.toThrow("uncertain");
  expect(r.transport).toHaveBeenCalledOnce();
});
