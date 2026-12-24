// AUTHORED-BY Claude Opus 5.6
import type { Account, ControlStatement } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { AccountRecordError, createExecutor } from "../src/index.js";
import { control, harness, NOW } from "./helpers.js";

const TARGET = "https://pod.example/agent/accounts/work.ttl";
const record: Account = {
  type: "account",
  id: TARGET,
  channel: "email",
  provider: "google",
  channelHandleHash: "salted",
  bindingState: "connected",
  restrictions: { read: true, triage: true, draft: true, send: true },
};
const setting = (offset: number, overrides: Partial<ControlStatement>) =>
  control("SetBindingState", offset, {
    id: `urn:setting:${offset}`,
    target: TARGET,
    binding: "gmail",
    ...overrides,
  });
const day = 86_400_000;
const lapsed = { expires: new Date(Date.parse(NOW) - 1).toISOString() };
const mapped = () => {
  const h = harness();
  Object.assign(h.options, { accountRecord: async () => record });
  return h;
};
const sends = (h: ReturnType<typeof harness>) => vi.mocked(h.binding.send.transmit).mock.calls;

it.each([
  ["a disconnect", { bindingState: "disabled" as const }],
  ["Send turned off", { restrictions: { send: false } }],
])("sends nothing from an account after %s, also once the statement has expired", async (_, fields) => {
  for (const times of [{}, lapsed]) {
    const h = mapped();
    const entry = await h.enqueue();
    h.statements.push(setting(-day, { ...fields, ...times }));
    expect(await h.executor.transmit(entry.proposal.id)).toEqual({
      status: "refused",
      reason: "account-send-off",
    });
    expect(sends(h)).toHaveLength(0);
    expect(h.options.tokens.send).not.toHaveBeenCalled();
    // A later reconnect, while it is current, lets the same proposal go.
    h.statements.push(setting(0, { bindingState: "connected", restrictions: { send: true } }));
    expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
  }
});

it("maps the host account to the owner's record, its starting settings and its own controls", async () => {
  const h = harness();
  const entry = await h.enqueue();
  let current: Account | undefined = record;
  const accountRecord = vi.fn(async () => current);
  const executor = createExecutor({ ...h.options, accountRecord });
  h.statements.push(setting(0, { target: `${TARGET}-other`, bindingState: "disabled" }));
  expect(await executor.accountAccess({ id: "work" }, "gmail")).toEqual(record.restrictions);
  expect(accountRecord).toHaveBeenCalledWith({ id: "work" }, "gmail");
  current = { ...record, restrictions: { ...record.restrictions, send: false } };
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ reason: "account-send-off" });
  current = record;
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ status: "sent" });
});

it("sends nothing while the account record or the controls can't be read", async () => {
  const h = harness();
  const entry = await h.enqueue();
  const accountRecord = vi.fn(async (): Promise<Account | undefined> => {
    throw new Error("fixture");
  });
  const executor = createExecutor({ ...h.options, accountRecord });
  expect(await executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "account-record-unavailable",
  });
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow();
  accountRecord.mockResolvedValue(record);
  h.options.controls.listVerified = async () => {
    throw new Error("fixture");
  };
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow();
  await expect(executor.appliedControls()).rejects.toThrow();
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ reason: "halted" });
  expect(sends(h)).toHaveLength(0);
});

it.each([
  ["there is no record", undefined, 'No account record for gmail account "work"'],
  ["the record is not an account", { type: "approval" }, "Invalid account record"],
  [
    "the record is for another kind of account",
    { ...record, channel: "telegram", provider: "telegram_bot" },
    'The record for gmail account "work" is for a telegram account',
  ],
  ["the kind is unknown", { ...record, provider: "other_mail" }, "is for a other_mail account"],
])("does not use an account when %s, and says so", async (_name, found, message) => {
  const h = harness();
  const entry = await h.enqueue();
  h.statements.push(setting(0, { restrictions: { send: true } }));
  const executor = createExecutor({ ...h.options, accountRecord: async () => found as Account });
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow(message);
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow(AccountRecordError);
  expect(await executor.transmit(entry.proposal.id)).toEqual({
    status: "refused",
    reason: "account-record-unavailable",
  });
  expect(sends(h)).toHaveLength(0);
  expect(await executor.appliedControls([{ id: "work", binding: "gmail" }])).toEqual([]);
});

it("needs an account lookup", () => {
  const { accountRecord: _none, ...options } = harness().options;
  expect(() => createExecutor(options as never)).toThrow("needs an accountRecord lookup");
});

it("applies a setting to an account the registry stores under a provider name", async () => {
  const h = harness();
  const telegram = { ...record, channel: "telegram", provider: "telegram_bot" };
  Object.assign(h.options, { accountRecord: async () => telegram });
  h.statements.push(setting(0, { binding: "telegram", bindingState: "disabled" }));
  expect(await h.executor.accountAccess({ id: "t" }, "telegram")).toEqual({
    read: false,
    triage: false,
    draft: false,
    send: false,
  });
});

it("checks the account again after credentials are fetched, just before dispatch", async () => {
  const h = mapped();
  const entry = await h.enqueue();
  vi.mocked(h.options.tokens.send).mockImplementation(async () => {
    h.statements.push(setting(0, { bindingState: "disabled" }));
    return { access: "send", accessToken: "synthetic" };
  });
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "not-sent" });
});

it("reports the newest owner setting read for each account it applies settings to", async () => {
  const h = mapped();
  h.statements.push(
    setting(0, { bindingState: "disabled", ...lapsed }),
    setting(1, { bindingState: "connected" }),
    setting(2, { bindingState: "connected", attributedTo: "https://other.example/#me" }),
    setting(3, { target: `${TARGET}-other`, bindingState: "disabled" }),
    control("Halt", 4),
  );
  // Nothing has been applied to an account the host hasn't named or used.
  expect(await h.executor.appliedControls()).toEqual([]);
  expect(await h.executor.appliedControls([{ id: "work", binding: "gmail" }])).toEqual([
    "urn:setting:1",
  ]);
  expect(await h.executor.appliedControls()).toEqual(["urn:setting:1"]);
});

it("reports an account turned off while a decision was being written", async () => {
  const h = harness();
  const entry = await h.enqueue();
  const accountRecord = vi
    .fn(async (): Promise<Account> => ({ ...record, bindingState: "disabled" }))
    .mockResolvedValueOnce(record);
  const executor = createExecutor({ ...h.options, accountRecord, dryRun: true });
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ reason: "account-send-off" });
  expect(accountRecord).toHaveBeenCalledTimes(2);
});
