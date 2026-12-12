// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// biome-ignore lint/style/useNodejsImportProtocol: agent guard uses bare module names
import { createHmac } from "crypto";
import { expect, it, vi } from "vitest";
import { ChannelParseError } from "../src/errors.js";
import { createIMessageSend } from "../src/imessage/send.js";
import { type ChatDbRow, type ChatDbSource, createIMessageReader } from "../src/imessage.js";
import { AGENT_FOOTER, IMESSAGE_FOOTER, SMS_FOOTER } from "../src/profiles.js";
import { attributed, chatDb, handle, row } from "./fixtures/chat-db.js";
import { required } from "./fixtures/matrix.js";
import { account, limits, message, options, signed } from "./fixtures/signed.js";

const hashHandle = (value: string) =>
  createHmac("sha256", Buffer.alloc(32, 3)).update(value).digest("hex");
const platform = "darwin";
const service = "iMessage";
const handleHash = hashHandle(handle);
function fixture(rows: readonly ChatDbRow[] = chatDb) {
  const readOnly = vi.fn<ChatDbSource["readOnly"]>(async ({ afterRowId, limit, service }) =>
    rows.filter((r) => r.ROWID > afterRowId && service === r.service).slice(0, limit),
  );
  const config = { account, service, platform, source: { readOnly }, hashHandle } as const;
  const binding = createIMessageReader(config);
  return { readOnly, config, binding };
}
const sendOptions = () =>
  ({
    ...options(),
    account,
    platform,
    service,
    recipients: new Map([[required(message.to).actor, handleHash]]),
    verifyApproval: vi.fn(async () => true),
    dispatch: vi.fn(async () => "ack-1"),
  }) as const;
it("refuses non-Mac hosts before any source or dispatch, with no default native transport", () => {
  const { config, readOnly } = fixture();
  const send = sendOptions();
  for (const platform of ["linux", "win32"]) {
    expect(() => createIMessageReader({ ...config, platform })).toThrow(/macOS/);
    expect(() => createIMessageSend({ ...send, platform })).toThrow(/macOS/);
  }
  expect(() => createIMessageSend({ ...send, dispatch: undefined as never })).toThrow();
  expect(readOnly).not.toHaveBeenCalled();
  expect(send.dispatch).not.toHaveBeenCalled();
});
it("reads the synthetic chat.db snapshot by ROWID, hides handles and skips outgoing rows", async () => {
  const { binding, readOnly, config } = fixture();
  const { list, parse } = binding.ingest;
  const first = await list(account, undefined, { ...limits, maxItems: 2 });
  const second = await list(account, first.next, limits);
  expect(readOnly.mock.calls.map(([query]) => query)).toEqual([
    { afterRowId: 0, limit: 2, service: "iMessage" },
    { afterRowId: 12, limit: 10, service: "iMessage" },
  ]);
  expect(first.items).toHaveLength(1);
  expect(second.items).toHaveLength(1);
  const m = parse(required(first.items[0]));
  expect(m).toMatchObject({
    channel: "imessage",
    messageId: "imessage:11",
    date: "2023-11-14T22:13:20.123Z",
    sender: { handle: handleHash },
    threadId: handleHash,
    textBody: "Hello!",
  });
  expect(parse(required(second.items[0])).textBody).toBe("café ☕");
  expect(JSON.stringify([first, second, m])).not.toContain(handle);
  expect(JSON.stringify(second)).not.toContain("private attributes");
  expect(binding.origins.size).toBe(0);
  const sms = createIMessageReader({ ...config, service: "SMS" });
  await expect(sms.ingest.list(account, first.next, limits)).rejects.toThrow();
  const batch = await sms.ingest.list(account, undefined, limits);
  expect(sms.ingest.parse(required(batch.items[0]))).toMatchObject({
    channel: "sms",
    textBody: "text message",
  });
  expect(sms.carriage).toEqual(SMS_FOOTER);
});
it("bounds attributed strings, reports broken archives without exposing content, and resumes within a byte limit", async () => {
  const long = "a".repeat(130);
  const prefix = attributed.subarray(0, attributed.indexOf("+") + 1);
  const encoded = (...bytes: number[]) => Buffer.concat([prefix, Buffer.from(bytes)]);
  const blobs = [
    Buffer.from("not an archive"),
    encoded(0x81),
    encoded(0x82, 2),
    encoded(1, 0xff, 0x86),
    encoded(5, 65),
    null,
    Buffer.alloc(65537),
    Buffer.concat([attributed.subarray(0, 13), Buffer.from("attribute"), attributed]),
    Buffer.concat([encoded(0x81, 130, 0), Buffer.from(long), Buffer.from([0x86])]),
  ];
  const { binding } = fixture(
    blobs.map((attributedBody, i) => ({ ...row, ROWID: i + 1, text: null, attributedBody })),
  );
  const batch = await binding.ingest.list(account, undefined, limits);
  expect(batch.refusals).toHaveLength(8);
  expect(batch.items).toHaveLength(1);
  expect(binding.ingest.parse(required(batch.items[0])).textBody).toBe(long);
  const bytes = fixture([row, { ...row, ROWID: 12 }]);
  const first = await bytes.binding.ingest.list(account, undefined, { ...limits, maxBytes: 200 });
  expect(first.items).toHaveLength(1);
  const rest = await bytes.binding.ingest.list(account, first.next, limits);
  expect(rest.items.map((i) => i.id)).toEqual(["imessage:12"]);
});
it("does not expose raw handles in source errors or accept broken pins, reordered rows or spoofed item ids", async () => {
  const { config, readOnly, binding } = fixture();
  readOnly.mockRejectedValueOnce(new Error(handle));
  await expect(binding.ingest.list(account, undefined, limits)).rejects.toThrow(
    "snapshot unavailable",
  );
  for (const bad of [
    [row, row],
    [{ ...row, service: "SMS" as const }],
    [{ ...row, is_from_me: 4 as never }],
  ]) {
    readOnly.mockResolvedValueOnce(bad);
    await expect(binding.ingest.list(account, undefined, limits)).rejects.toThrow(
      ChannelParseError,
    );
  }
  const invalid = createIMessageReader({ ...config, hashHandle: () => handle });
  await expect(invalid.ingest.list(account, undefined, limits)).rejects.toThrow(ChannelParseError);
  const failed = createIMessageReader({
    ...config,
    hashHandle: () => {
      throw new Error(handle);
    },
  });
  await expect(failed.ingest.list(account, undefined, limits)).rejects.toThrow(
    "invalid Messages handle",
  );
  const good = required((await binding.ingest.list(account, undefined, limits)).items[0]);
  expect(() => binding.ingest.parse({ ...good, id: "other" })).toThrow(ChannelParseError);
});
it("redacts dispatch errors and requires a nonempty acknowledgement", async () => {
  const config = sendOptions();
  config.dispatch.mockRejectedValueOnce(new Error(handle)).mockResolvedValueOnce("");
  const send = createIMessageSend(config);
  const wire = await send.render(signed(), IMESSAGE_FOOTER);
  for (let i = 0; i < 2; i++)
    await expect(
      send.transmit(wire, {
        account,
        tokens: config.tokens,
        dryRun: false,
        assertAuthority: vi.fn(),
      }),
    ).rejects.toThrow("Messages dispatch uncertain");
  expect(config.dispatch).toHaveBeenCalledTimes(2);
});
it.each([
  "iMessage",
  "SMS",
] as const)("pins %s and gives the Mac mock only the hashed target and footer-bearing text", async (service) => {
  const config = sendOptions();
  const send = createIMessageSend({ ...config, service });
  const wire = await send.render(signed(), service === "iMessage" ? IMESSAGE_FOOTER : SMS_FOOTER);
  expect(wire.bytes).not.toContain(handle);
  const fence = vi.fn();
  expect(
    await send.transmit(wire, {
      account,
      tokens: config.tokens,
      assertAuthority: fence,
      dryRun: false,
    }),
  ).toEqual({ outcome: "accepted", providerRef: "ack-1" });
  expect(fence).toHaveBeenCalledBefore(config.dispatch);
  expect(config.dispatch).toHaveBeenCalledExactlyOnceWith({
    service,
    handleHash,
    text: `Agent describe: {}\n${AGENT_FOOTER}`,
  });
  expect(config.tokens.calls).toEqual([]);
});
