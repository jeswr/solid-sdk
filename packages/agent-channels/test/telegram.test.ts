// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { canonicalJson } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { ChannelParseError, ProviderRejectedError } from "../src/errors.js";
import { AGENT_FOOTER, TELEGRAM_FOOTER } from "../src/profiles.js";
import { createTelegramSend } from "../src/telegram/send.js";
import { createTelegramReader } from "../src/telegram.js";
import { fixtureTransport, required } from "./fixtures/matrix.js";
import { account, at, limits, message, signed, verifyMessage } from "./fixtures/signed.js";

const card = required(AGENT_FOOTER.split(" ").find((part) => part.startsWith("https:")));
const ownerChatId = 391;
const ownerActor = required(message.to).actor;
const tokens = {
  read: vi.fn(async () => ({ access: "read" as const, accessToken: "100:synthetic_read" })),
  send: vi.fn(async () => ({ access: "send" as const, accessToken: "100:synthetic_send" })),
};
const update = (id: number, chat = ownerChatId) => ({
  update_id: id,
  message: {
    message_id: id,
    date: 1700000000,
    chat: { id: chat, type: "private" },
    from: { id: chat, is_bot: false },
    text: "Hello\u202e!",
  },
});
const owner = update(7);
const config = {
  account,
  ownerChatId,
  ownerActor,
  tokens,
  verify: verifyMessage,
  now: () => at,
  verifyApproval: async () => true,
};
const io = { account, tokens, assertAuthority: vi.fn(), dryRun: false };
function reader(...replies: unknown[]) {
  const fake = fixtureTransport(replies);
  const onTurn = vi.fn(async () => {});
  const binding = createTelegramReader({ ...config, transport: fake.options, onTurn });
  return { ...fake, binding, onTurn };
}
const page = (...result: unknown[]) => ({ ok: true, result });

it("polls only private owner turns, acknowledges other updates, and returns no inbox items", async () => {
  const others = [
    update(1, 999),
    { update_id: 2, edited_message: owner.message },
    ...[
      { from: { id: 999, is_bot: false } },
      { from: { id: ownerChatId, is_bot: true } },
      { chat: { id: ownerChatId, type: "group" } },
      { text: undefined },
    ].map((fields, i) => ({ ...update(i + 3), message: { ...owner.message, ...fields } })),
  ];
  const r = reader(page(...others, owner), page());
  const first = await r.binding.ingest.list(account, undefined, limits);
  expect(first.items).toEqual([]);
  expect(r.onTurn).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      channel: "telegram",
      textBody: "Hello!",
      threadId: "391",
      messageId: "391:7",
      date: "2023-11-14T22:13:20.000Z",
      signals: { purpose: "control" },
    }),
  );
  for (const wrong of others)
    expect(() => r.binding.ingest.parse({ id: "391:7", raw: JSON.stringify(wrong) })).toThrow(
      ChannelParseError,
    );
  expect(() => r.binding.ingest.parse({ id: "391:8", raw: JSON.stringify(owner) })).toThrow(
    ChannelParseError,
  );
  await r.binding.ingest.list(account, first.next, limits);
  expect(r.requests.map((r) => r.url.href)).toEqual([
    "https://api.telegram.org/bot100:synthetic_read/getUpdates?offset=0&limit=10&timeout=5",
    "https://api.telegram.org/bot100:synthetic_read/getUpdates?offset=8&limit=10&timeout=5",
  ]);
  expect(r.onTurn).toHaveBeenCalledTimes(1);
});

it("does not advance past an over-budget turn or a failed conversation write", async () => {
  const r = reader(page(owner, update(8)), page(update(8)), page(owner));
  const first = await r.binding.ingest.list(account, undefined, {
    ...limits,
    maxBytes: Buffer.byteLength(JSON.stringify(owner)),
  });
  expect(r.onTurn).toHaveBeenCalledTimes(1);
  r.onTurn.mockRejectedValueOnce(new Error("conversation unavailable"));
  await expect(r.binding.ingest.list(account, first.next, limits)).rejects.toThrow(
    "conversation unavailable",
  );
  expect(r.requests[1]?.url.searchParams.get("offset")).toBe("8");
  await expect(
    r.binding.ingest.list(account, undefined, { ...limits, maxBytes: 1 }),
  ).rejects.toThrow(/limit/);
  expect(r.onTurn).toHaveBeenCalledTimes(2);
});
it("refuses untrusted update sequences, provider failures, bad owner pins and unsafe token paths", async () => {
  for (const reply of [
    page(owner, owner),
    page(update(Number.MAX_SAFE_INTEGER)),
    page({ ...owner, message: { ...owner.message, date: 1e30 } }),
    { ok: false },
    new Response("", { status: 400 }),
  ]) {
    const r = reader(reply);
    await expect(r.binding.ingest.list(account, undefined, limits)).rejects.toThrow();
    expect(r.onTurn).not.toHaveBeenCalled();
  }
  const r = reader();
  for (const bad of [0, -1, 1.5, 1e20])
    expect(() =>
      createTelegramReader({ ...config, ownerChatId: bad, transport: r.options, onTurn: r.onTurn }),
    ).toThrow();
  tokens.read.mockResolvedValueOnce({ access: "read", accessToken: "100:bad/../sendMessage" });
  await expect(r.binding.ingest.list(account, undefined, limits)).rejects.toThrow(
    ChannelParseError,
  );
  expect(r.requests).toHaveLength(0);
});

it("authorizes only the pinned owner and sends a footer text_link with UTF-16 indices", async () => {
  const fake = fixtureTransport([pageMessage(owner.message)]);
  const sender = createTelegramSend({ ...config, transport: fake.options });
  await expect(
    sender.render(signed({ ...message, to: { actor: "https://other.example/" } }), TELEGRAM_FOOTER),
  ).rejects.toThrow();
  expect(fake.requests).toHaveLength(0);
  const wire = await sender.render(
    signed({ ...message, body: { want: [`☕ 😀 ${card}`] } }),
    TELEGRAM_FOOTER,
  );
  expect(await sender.transmit(wire, io)).toEqual({ outcome: "accepted", providerRef: "391:7" });
  const req = required(fake.requests[0]);
  expect(req.url.href).toBe("https://api.telegram.org/bot100:synthetic_send/sendMessage");
  expect(req.method).toBe("POST");
  expect(req.body).toBe(canonicalJson(JSON.parse(wire.bytes).request));
  const { text, chat_id, entities } = JSON.parse(req.body);
  expect(chat_id).toBe(ownerChatId);
  expect(entities).toEqual([
    {
      type: "text_link",
      url: card,
      offset: text.indexOf("https:", text.indexOf("\n")),
      length: 23,
    },
  ]);
  expect(req.body).not.toContain("compactJws");
});
function pageMessage(result: unknown) {
  return { ok: true, result };
}
it("distinguishes an explicit refusal from an uncertain foreign acknowledgement", async () => {
  const fake = fixtureTransport([
    { ok: false, error_code: 403 },
    pageMessage(update(7, 999).message),
  ]);
  const sender = createTelegramSend({ ...config, transport: fake.options });
  const wire = await sender.render(signed(), TELEGRAM_FOOTER);
  await expect(sender.transmit(wire, io)).rejects.toBeInstanceOf(ProviderRejectedError);
  await expect(sender.transmit(wire, io)).rejects.toBeInstanceOf(ChannelParseError);
});

it("requires explicit HTTP and DNS injection and drops credential-bearing transport diagnostics", async () => {
  const fake = fixtureTransport([new Error("100:synthetic_read")]);
  const base = { ...config, onTurn: vi.fn() };
  for (const transport of [
    {},
    { dnsLookup: fake.options.dnsLookup },
    { createTransport: fake.options.createTransport },
  ]) {
    expect(() => createTelegramReader({ ...base, transport })).toThrow(ChannelParseError);
    expect(() => createTelegramSend({ ...config, transport })).toThrow(ChannelParseError);
  }
  expect(fake.requests).toHaveLength(0);
  const binding = createTelegramReader({ ...base, transport: fake.options });
  await expect(binding.ingest.list(account, undefined, limits)).rejects.toEqual(
    new Error("channel transport failed"),
  );
  expect(fake.requests).toHaveLength(1);
  expect(base.onTurn).not.toHaveBeenCalled();
});
