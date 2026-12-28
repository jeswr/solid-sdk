// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const accounts = vi.hoisted(() => ({ active: "alice" }));
vi.mock("../src/shell/session/accounts-context", () => ({
  useOptionalAccounts: () => ({ active: { id: accounts.active } }),
}));

import { type FileApp, fileFor, useHandedFile, useHandFile } from "../src/lib/handed-file";

const file = new File(["x"], "people.vcf");
const received = vi.fn();
function Give() {
  const hand = useHandFile();
  return h("button", { onClick: () => hand("contacts", file) });
}
function Take({ app = "contacts", ready = true }: { app?: FileApp; ready?: boolean }) {
  useHandedFile(app, ready, received);
  return null;
}
async function give() {
  const view = await mount(h(Give));
  await act(() => view.host.querySelector("button")?.click());
  await view.unmount();
}
const open = async (props: { app?: FileApp; ready?: boolean } = {}) =>
  (await mount(h(Take, props))).unmount();

beforeEach(async () => {
  vi.useRealTimers();
  accounts.active = "alice";
  await open();
  received.mockClear();
});

it("waits until the app is ready, and gives the file once", async () => {
  await give();
  await open({ app: "calendar" });
  await open({ ready: false });
  expect(received).not.toHaveBeenCalled();
  await open();
  await open();
  expect(received.mock.calls).toEqual([[file]]);
});

it("never gives one account's file to another", async () => {
  await give();
  accounts.active = "bob";
  await open();
  accounts.active = "alice";
  await open();
  expect(received).not.toHaveBeenCalled();
});

it("forgets a file nobody opened", async () => {
  await give();
  const later = Date.now() + 11 * 60_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(later);
  await open();
  clock.mockRestore();
  expect(received).not.toHaveBeenCalled();
});

it("gives each app a file it opens, renamed where only its name was in the way", () => {
  const named = (app: string, name: string) => fileFor(app, new File(["x"], name))?.file.name;
  expect(named("contacts", "All Contacts.VCF")).toBe("All Contacts.VCF");
  expect(named("contacts", "people.vcard")).toBe("people.vcard.vcf");
  expect(named("mail", "Inbox")).toBe("Inbox.mbox");
  expect(named("mail", "takeout.zip")).toBe("takeout.zip");
  expect(named("contacts", "contacts.zip")).toBeUndefined();
  expect(named("contacts", "contacts.csv")).toBeUndefined();
  expect(named("photos", "a.jpg")).toBeUndefined();
  expect(named("toString", "a.jpg")).toBeUndefined();
});
