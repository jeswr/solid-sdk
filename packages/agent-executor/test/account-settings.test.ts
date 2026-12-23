// AUTHORED-BY Claude Opus 5.6
import type { Account, ControlStatement } from "@jeswr/agent-model";
import { expect, it, vi } from "vitest";
import { createExecutor } from "../src/index.js";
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
const sends = (h: ReturnType<typeof harness>) => vi.mocked(h.binding.send.transmit).mock.calls;

it.each([
  ["a disconnect", { bindingState: "disabled" as const }],
  ["Send turned off", { restrictions: { send: false } }],
])("sends nothing from an account after %s, also once the statement has expired", async (_, fields) => {
  for (const times of [{}, lapsed]) {
    const h = harness();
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
  expect(accountRecord).toHaveBeenCalledWith({ id: "work" });
  current = { ...record, restrictions: { ...record.restrictions, send: false } };
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ reason: "account-send-off" });
  // Without a record the host can't tell the two accounts apart, so the limit applies.
  current = undefined;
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
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ reason: "account-send-off" });
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow();
  accountRecord.mockResolvedValue({ type: "approval" } as never);
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow("Invalid account");
  accountRecord.mockResolvedValue(record);
  h.options.controls.listVerified = async () => {
    throw new Error("fixture");
  };
  await expect(executor.accountAccess({ id: "work" }, "gmail")).rejects.toThrow();
  await expect(executor.appliedControls()).rejects.toThrow();
  expect(await executor.transmit(entry.proposal.id)).toMatchObject({ reason: "halted" });
  expect(sends(h)).toHaveLength(0);
});

it("checks the account again after credentials are fetched, just before dispatch", async () => {
  const h = harness();
  const entry = await h.enqueue();
  vi.mocked(h.options.tokens.send).mockImplementation(async () => {
    h.statements.push(setting(0, { bindingState: "disabled" }));
    return { access: "send", accessToken: "synthetic" };
  });
  expect(await h.executor.transmit(entry.proposal.id)).toMatchObject({ status: "not-sent" });
});

it("reports the newest owner setting read for each account", async () => {
  const h = harness();
  h.statements.push(
    setting(0, { bindingState: "disabled", ...lapsed }),
    setting(1, { bindingState: "connected" }),
    setting(2, { bindingState: "connected", attributedTo: "https://other.example/#me" }),
    control("Halt", 3),
  );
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
