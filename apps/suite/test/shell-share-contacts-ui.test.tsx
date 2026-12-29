// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import type { PodSession, SessionState } from "../src/lib/session/types";
import { ContactPicker } from "../src/shell/share/contact-picker";
import { type KnownPerson, loadSharingContacts, readContacts } from "../src/shell/share/contacts";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { ShareDialog } from "../src/shell/share/share-dialog";
import { wacShareCapabilities } from "../src/shell/share/wac-adapter";

vi.mock("../src/shell/share/contacts", () => ({
  readContacts: vi.fn(),
  loadSharingContacts: vi.fn(),
}));
const tellShared = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/shared/tell", async (original) => ({
  ...(await original<typeof import("../src/lib/shared/tell")>()),
  tellShared,
}));
const ROOT = "https://pod.example/alice/";
const url = `${ROOT}plan/`;
const ME = `${ROOT}profile/card#me`;
const BO = "https://bo.example/profile/card#me";
const KIT = "https://kit.example/profile/card#me";
const session = { webId: ME, storageUrl: ROOT } as PodSession;
const signedIn = { status: "ready", session } as SessionState;
/** What the address book gives; a string is the failure after it. */
function book(...given: (KnownPerson | string)[]) {
  vi.mocked(readContacts).mockImplementation(async function* () {
    yield given.filter((entry) => typeof entry !== "string");
    if (given.some((entry) => typeof entry === "string")) throw new Error("Unavailable");
  });
}
function Picker() {
  const [query, setQuery] = useState("");
  const [value] = useState([]);
  return (
    <SessionContext value={signedIn}>
      <ContactPicker
        value={value}
        onChange={() => {}}
        query={query}
        onQueryChange={setQuery}
        useProfile={() => ({ loading: false })}
      />
    </SessionContext>
  );
}
const type = (value: string) => {
  const input = screen.getByRole("combobox", { name: "Add people" });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
};
beforeEach(() => {
  tellShared.mockReset().mockResolvedValue([]);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  window.HTMLElement.prototype.scrollIntoView = () => {};
});
afterEach(cleanup);

it("keeps the contacts it could read", async () => {
  book({ displayName: "Bo Lind", webId: BO }, "fails");
  render(<Picker />);
  expect(await screen.findByText(/Some contacts couldn't be loaded/)).toBeTruthy();
  type("bo");
  expect(screen.getByRole("option", { name: /Bo Lind/ })).toBeTruthy();
});
it("says when a contact has no account ID", async () => {
  book({ displayName: "Bram Hill", emails: ["bram@example.org"] });
  render(<Picker />);
  type("bram");
  expect(await screen.findByText(/no account ID in Contacts for Bram Hill/)).toBeTruthy();
});

it.each([
  [true, false],
  [false, true],
  [false, false],
])("Enter checks for missing namesakes (%s) or an incomplete book (%s)", async (namesake, broken) => {
  book(
    { displayName: "Bo Lind", webId: BO },
    ...(namesake ? [{ displayName: "Bo Hill" }] : []),
    ...(broken ? ["unavailable"] : []),
  );
  render(<Picker />);
  type("bo");
  await screen.findByRole("option", { name: /Bo Lind/ });
  if (broken) await screen.findByText(/Some contacts couldn't be loaded/);
  const input = screen.getByRole("combobox", { name: "Add people" });
  fireEvent.keyDown(input, { key: "Enter" });
  if (namesake || broken) {
    expect(screen.getByRole("alert").textContent).toContain("Choose the person");
    expect(input).toHaveProperty("value", "bo");
  } else {
    expect(input).toHaveProperty("value", "");
    expect(screen.queryByRole("alert")).toBeNull();
  }
});
function shareWithBo(caps = wacShareCapabilities, incomplete = false) {
  vi.mocked(loadSharingContacts).mockResolvedValue({
    incomplete,
    people: [
      { displayName: "Bo Lind", webId: BO },
      { displayName: "Kit Lane", webId: KIT },
    ],
    unaddressed: [],
  });
  const adapter = new MemorySharingAdapter(
    { people: [{ webId: ME, role: "owner" }], general: { mode: "restricted" }, canManage: true },
    0,
  );
  // A pod's adapter has no notices of its own.
  Object.defineProperty(adapter, "notify", { value: undefined });
  render(
    <SessionContext value={signedIn}>
      <ShareDialog
        open
        onOpenChange={() => {}}
        url={url}
        name="Plan"
        kind="folder"
        adapter={adapter}
        caps={caps}
        suiteHref="https://suite.example/sheets/w/plan"
      />
    </SessionContext>,
  );
  return {
    adapter,
    async pick(name = /Bo Lind/) {
      await screen.findByRole("combobox", { name: "Add people" });
      type(name.source.slice(0, 2));
      fireEvent.click(await screen.findByRole("option", { name }));
    },
    add: () => fireEvent.click(screen.getByRole("button", { name: "Share" })),
    shared: () =>
      vi.waitFor(async () =>
        expect(
          (await adapter.load(url, new AbortController().signal)).people.map(({ webId }) => webId),
        ).toContain(BO),
      ),
  };
}
it("asks for a choice when a second book might contain a namesake", async () => {
  shareWithBo(wacShareCapabilities, true);
  const input = await screen.findByRole("combobox", { name: "Add people" });
  type("bo");
  await screen.findByRole("option", { name: /Bo Lind/ });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(input).toHaveProperty("value", "bo");
  expect(screen.getByRole("alert").textContent).toContain("Choose the person");
  fireEvent.click(screen.getByRole("option", { name: /Bo Lind/ }));
  expect(input).toHaveProperty("value", "");
});
it("keeps the full name for the sharer to check when only one book loaded", async () => {
  const { add } = shareWithBo(wacShareCapabilities, true);
  const input = await screen.findByRole("combobox", { name: "Add people" });
  type("Bo Lind");
  await screen.findByRole("option", { name: /Bo Lind/ });
  add();
  expect(input).toHaveProperty("value", "Bo Lind");
  expect(screen.getByRole("alert").textContent).toContain("Choose the person");
});
it("shares with a contact found by name, with no contacts passed by the app", async () => {
  const dialog = shareWithBo();
  await dialog.pick();
  dialog.add();
  await dialog.shared();
  // A notice still goes out once the dialog is gone, so wait for it before the next test.
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(1));
  // The dialog shows the app the item opens in, not a folder.
  expect(document.querySelector('[data-app="sheets"]')).toBeTruthy();
});

it("tells the person, with the sharer's message", async () => {
  const dialog = shareWithBo();
  await dialog.pick();
  fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
    target: { value: "For Sunday" },
  });
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(1));
  expect(tellShared).toHaveBeenCalledWith(session, {
    url,
    name: "Plan",
    role: "viewer",
    people: [BO],
    message: "For Sunday",
  });
  expect(screen.queryByText(/couldn't be told/)).toBeNull();
});

const note = () => screen.getByRole("textbox", { name: "Message" }) as HTMLInputElement;
/** The whole of an Add is over, with whatever it sends. */
const saved = async () => {
  await screen.findByText(/^Shared with (?!\d)/);
  await new Promise((resolve) => setTimeout(resolve, 0));
};

it("keeps a message to the people it was written for", async () => {
  const dialog = shareWithBo();
  await dialog.pick();
  fireEvent.change(note(), { target: { value: "Just for you" } });
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(note().value).toBe(""));
  await dialog.pick(/Kit Lane/);
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(2));
  expect(tellShared.mock.calls[1]?.[1]).toMatchObject({ people: [KIT], message: "" });
});

it("tells those who were given access when the next person fails, who still gets the message", async () => {
  const dialog = shareWithBo();
  const write = dialog.adapter.setPerson.bind(dialog.adapter);
  const failing = vi.spyOn(dialog.adapter, "setPerson").mockImplementation((...args) => {
    if (args[1] === KIT) throw new Error("offline");
    return write(...args);
  });
  await dialog.pick();
  await dialog.pick(/Kit Lane/);
  fireEvent.change(note(), { target: { value: "Hello both" } });
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(1));
  expect(tellShared.mock.calls[0]?.[1]).toMatchObject({ people: [BO], message: "Hello both" });
  expect(note().value).toBe("Hello both");
  failing.mockRestore();
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(2));
  expect(tellShared.mock.calls[1]?.[1]).toMatchObject({ people: [KIT], message: "Hello both" });
});

it("tells them although the latest sharing couldn't be loaded afterwards", async () => {
  const dialog = shareWithBo();
  await dialog.pick();
  vi.spyOn(dialog.adapter, "load").mockRejectedValue(new Error("offline"));
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(1));
});

it("tells someone whose access was saved although the answer was lost", async () => {
  const dialog = shareWithBo();
  const write = dialog.adapter.setPerson.bind(dialog.adapter);
  vi.spyOn(dialog.adapter, "setPerson").mockImplementationOnce(async (...args) => {
    await write(...args);
    throw new Error("Connection lost");
  });
  await dialog.pick();
  fireEvent.change(note(), { target: { value: "For Sunday" } });
  dialog.add();
  await vi.waitFor(() => expect(tellShared).toHaveBeenCalledTimes(1));
  expect(tellShared.mock.calls[0]?.[1]).toMatchObject({ people: [BO], message: "For Sunday" });
  // They are on the list now, and no longer waiting to be added.
  await vi.waitFor(() =>
    expect(screen.queryByRole("button", { name: /Remove Bo Lind/ })).toBeNull(),
  );
});

it.each([
  "role",
  "expiry",
  "inherited",
  "pending",
])("doesn't send an invitation on a different or unconfirmed grant after a lost answer (%s)", async (difference) => {
  const dialog = shareWithBo();
  await dialog.pick();
  fireEvent.change(note(), { target: { value: "For Sunday" } });
  const load = vi.spyOn(dialog.adapter, "load").mockResolvedValue({
    canManage: true,
    general: { mode: "restricted" },
    people: [
      { webId: ME, role: "owner" },
      {
        webId: BO,
        role: difference === "role" ? "editor" : "viewer",
        ...(difference === "expiry" ? { expires: new Date(0) } : {}),
        ...(difference === "inherited" ? { inherited: { from: url, fromName: "Parent" } } : {}),
      },
    ],
    pendingAccess: difference === "pending",
  });
  vi.spyOn(dialog.adapter, "setPerson").mockRejectedValueOnce(new Error("Connection lost"));
  dialog.add();
  await screen.findByRole("alert");
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(tellShared).not.toHaveBeenCalled();
  expect(note().value).toBe("For Sunday");
});

it("tells nobody whose access wasn't saved", async () => {
  const dialog = shareWithBo();
  vi.spyOn(dialog.adapter, "setPerson").mockRejectedValue(new Error("offline"));
  const load = vi.spyOn(dialog.adapter, "load");
  await dialog.pick();
  load.mockClear();
  dialog.add();
  await screen.findByRole("alert");
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(tellShared).not.toHaveBeenCalled();
});

it("says who couldn't be told, so that they can be sent the link", async () => {
  tellShared.mockResolvedValue([BO]);
  const dialog = shareWithBo();
  await dialog.pick();
  dialog.add();
  expect(
    await screen.findByText(/^Bo Lind can open this, but couldn't be told\. Copy the link/),
  ).toBeTruthy();
});

it("tells nobody when the sharer says not to, or the dialog doesn't offer it", async () => {
  const quiet = shareWithBo();
  await quiet.pick();
  fireEvent.click(screen.getByRole("checkbox", { name: /Notify/ }));
  quiet.add();
  await saved();
  cleanup();
  const without = shareWithBo({ ...wacShareCapabilities, notifyAgents: false });
  await without.pick();
  expect(screen.queryByRole("checkbox", { name: /Notify/ })).toBeNull();
  without.add();
  await saved();
  expect(tellShared).not.toHaveBeenCalled();
});
