// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { Toaster } from "@jeswr/suite-ui";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { ownUnsaved, reportUnsaved, type Unsaved } from "../src/shell/lib/unsaved";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { UnsavedNotices } from "../src/shell/unsaved/unsaved-notices";
import { clearMessages, messages, shown, tryAgain } from "./unsaved-toasts";

vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light" }) }));
beforeAll(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, addEventListener() {} }));
});
const alice = { webId: "https://pod.example/alice#me", storageUrl: "https://pod.example/alice/" };
const bob = { webId: "https://pod.example/bob#me", storageUrl: "https://pod.example/bob/" };
const lisbon = (retry?: Unsaved["retry"]): Unsaved => ({
  app: "Trips",
  what: "trip Lisbon",
  ...(retry && { retry }),
});
let release = () => {};
afterEach(() => {
  release();
  release = () => {};
  cleanup();
  clearMessages();
});

it("names what was not saved and stays through a move to another app until it is saved", async () => {
  const answers: (Unsaved | undefined)[] = [lisbon(() => retry()), undefined];
  const retry = vi.fn(async () => answers.shift());
  // The shell's own region is always there; an app may bring one, which ends with it.
  const regions = (app: boolean) => (
    <>
      <Toaster fallback="shell" />
      {app && <Toaster />}
    </>
  );
  const page = render(regions(true));
  reportUnsaved(alice, lisbon(retry));
  await screen.findByText("We couldn't save your trip Lisbon.");
  page.rerender(regions(false));
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await waitFor(() => expect(retry).toHaveBeenCalledTimes(1));
  // A message that is dismissed goes a frame later, and must not take its successor along.
  await new Promise((done) => setTimeout(done, 400));
  screen.getByText("We couldn't save your trip Lisbon.");
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByText("Saved your trip Lisbon");
  expect(screen.queryByText("We couldn't save your trip Lisbon.")).toBeNull();
});

it("retries every lost change to one thing in order, once, from one message", async () => {
  const done: string[] = [];
  const held = Promise.withResolvers<void>();
  reportUnsaved(
    alice,
    lisbon(async () => {
      await held.promise;
      done.push("first");
      return undefined;
    }),
  );
  reportUnsaved(
    alice,
    lisbon(async () => {
      done.push("second");
      throw new Error("offline");
    }),
  );
  expect(messages()).toEqual(["We couldn't save your trip Lisbon."]);
  const old = shown("couldn't save")?.action;
  expect(tryAgain("couldn't save").preventDefault).toHaveBeenCalled();
  expect(messages()).toEqual(["Trying again to save your trip Lisbon"]);
  old?.onClick({ preventDefault() {} });
  // A change lost meanwhile has a message of its own, which the end of this try leaves alone.
  reportUnsaved(
    alice,
    lisbon(async () => undefined),
  );
  held.resolve();
  await vi.waitFor(() => expect(done).toEqual(["first", "second"]));
  await vi.waitFor(() => expect(messages()).toEqual(["We couldn't save your trip Lisbon."]));
  tryAgain("couldn't save");
  await vi.waitFor(() => expect(done).toEqual(["first", "second", "second"]));
});

it("says that newer data won, and never offers to replace it", async () => {
  reportUnsaved(
    alice,
    lisbon(async () => ({ ...lisbon(), changed: true })),
  );
  tryAgain("couldn't save");
  await vi.waitFor(() =>
    expect(messages()).toEqual([
      "We couldn't save your trip Lisbon because it was changed somewhere else.",
    ]),
  );
  expect(shown("changed")?.description).toBe("Open Trips to see it as it is now.");
  expect(shown("changed")?.action).toBeUndefined();
});

it("says what else was being done, and what can be done about it", async () => {
  reportUnsaved(alice, {
    ...lisbon(async () => undefined),
    act: "delete",
    detail: "Look at its sharing in Drive.",
  });
  expect(shown("couldn't delete")?.description).toBe("Look at its sharing in Drive.");
  tryAgain("We couldn't delete your trip Lisbon.");
  await vi.waitFor(() => expect(messages()).toEqual(["Deleted your trip Lisbon"]));
});

it("drops a retry once the session that made the change has ended", async () => {
  const retry = vi.fn(async () => undefined);
  const resume = vi.fn(() => false);
  reportUnsaved({ ...alice, resume }, lisbon(retry));
  tryAgain("couldn't save");
  await vi.waitFor(() =>
    expect(shown("couldn't save")?.description).toBe("Open Trips and make the change again."),
  );
  expect(retry).not.toHaveBeenCalled();
  expect(shown("couldn't save")?.action).toBeUndefined();
});

it("never shows one account's change while another is in use", async () => {
  let current: typeof alice | undefined = alice;
  release = ownUnsaved(() => current);
  const held = Promise.withResolvers<undefined>();
  reportUnsaved(
    alice,
    lisbon(() => held.promise),
  );
  tryAgain("couldn't save");
  current = bob;
  held.resolve(undefined);
  await vi.waitFor(() => expect(messages()).toEqual([]));
  reportUnsaved(alice, lisbon());
  reportUnsaved({ ...bob, storageUrl: alice.storageUrl }, lisbon());
  current = undefined;
  reportUnsaved(alice, lisbon());
  expect(messages()).toEqual([]);
  // Another owner took over first, so the old one ending does not free the messages for all.
  const old = release;
  release = ownUnsaved(() => bob);
  old();
  reportUnsaved(alice, lisbon());
  expect(messages()).toEqual([]);
  reportUnsaved(bob, lisbon());
  expect(messages()).toHaveLength(1);
  release();
  expect(messages()).toEqual([]);
});

it("forgets a change whose message was closed", async () => {
  const retry = vi.fn(async () => undefined);
  render(<Toaster />);
  reportUnsaved(alice, lisbon(retry));
  await screen.findByText("We couldn't save your trip Lisbon.");
  const old = shown("couldn't save")?.action;
  const closing = shown("couldn't save") as unknown as { onDismiss(entry: object): void };
  fireEvent.click(screen.getByRole("button", { name: /close/i }));
  await waitFor(() => expect(screen.queryByText("We couldn't save your trip Lisbon.")).toBeNull());
  old?.onClick({ preventDefault() {} });
  expect(retry).not.toHaveBeenCalled();
  const again = vi.fn(async () => undefined);
  reportUnsaved(alice, lisbon(again));
  // The first message's own end says nothing about the new one.
  closing.onDismiss({ id: "other" });
  tryAgain("couldn't save");
  await waitFor(() => expect(again).toHaveBeenCalledOnce());
  expect(retry).not.toHaveBeenCalled();
});

it("follows the rendered account of a provider that has no live one", () => {
  const as = (active: typeof alice | null) => (
    <AccountsContext value={{ active } as unknown as AccountsContextValue}>
      <UnsavedNotices />
    </AccountsContext>
  );
  const page = render(as(alice));
  reportUnsaved(bob, lisbon());
  expect(messages()).toEqual([]);
  reportUnsaved(alice, lisbon());
  expect(messages()).toHaveLength(1);
  page.rerender(as(null));
  expect(messages()).toEqual([]);
});

it("tries each change again as the visit that made it", async () => {
  const over = { ...alice, resume: vi.fn(() => false) };
  const now = { ...alice, resume: vi.fn(() => true) };
  const lost = vi.fn(async () => undefined);
  const saved = vi.fn(async () => undefined);
  reportUnsaved(over, lisbon(lost));
  reportUnsaved(now, lisbon(saved));
  tryAgain("couldn't save");
  await vi.waitFor(() =>
    expect(shown("couldn't save")?.description).toBe("Open Trips and make the change again."),
  );
  expect(lost).not.toHaveBeenCalled();
  expect(saved).toHaveBeenCalledOnce();
});

it("closes the message of a try that is still going when the account ends", async () => {
  release = ownUnsaved(() => alice);
  reportUnsaved(
    alice,
    lisbon(() => new Promise(() => {})),
  );
  tryAgain("couldn't save");
  expect(messages()).toEqual(["Trying again to save your trip Lisbon"]);
  release();
  expect(messages()).toEqual([]);
});

it("takes a change back once the app has saved it by itself", async () => {
  const first = reportUnsaved(alice, lisbon());
  const second = reportUnsaved(alice, lisbon());
  first();
  first();
  expect(messages()).toHaveLength(1);
  second();
  expect(messages()).toEqual([]);
  // Saved while it was being tried again: its failure is no news.
  const answer = Promise.withResolvers<Unsaved>();
  const third = reportUnsaved(
    alice,
    lisbon(() => answer.promise),
  );
  tryAgain("couldn't save");
  third();
  answer.resolve(lisbon());
  await vi.waitFor(() => expect(messages()).toEqual([]));
});
