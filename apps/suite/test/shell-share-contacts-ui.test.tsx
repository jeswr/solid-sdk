// AUTHORED-BY Claude Opus 5.6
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
const ROOT = "https://pod.example/alice/";
const url = `${ROOT}plan/`;
const ME = `${ROOT}profile/card#me`;
const BO = "https://bo.example/profile/card#me";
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
it("shares with a contact found by name, with no contacts passed by the app", async () => {
  vi.mocked(loadSharingContacts).mockResolvedValue({
    people: [{ displayName: "Bo Lind", webId: BO }],
    unaddressed: [],
  });
  const adapter = new MemorySharingAdapter(
    { people: [{ webId: ME, role: "owner" }], general: { mode: "restricted" }, canManage: true },
    0,
  );
  render(
    <SessionContext value={signedIn}>
      <ShareDialog
        open
        onOpenChange={() => {}}
        url={url}
        name="Plan"
        kind="folder"
        adapter={adapter}
        caps={wacShareCapabilities}
        suiteHref="https://suite.example/sheets/w/plan"
      />
    </SessionContext>,
  );
  await screen.findByRole("combobox", { name: "Add people" });
  type("bo");
  fireEvent.click(await screen.findByRole("option", { name: /Bo Lind/ }));
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  await vi.waitFor(async () =>
    expect(
      (await adapter.load(url, new AbortController().signal)).people.map(({ webId }) => webId),
    ).toContain(BO),
  );
  // The dialog shows the app the item opens in, not a folder.
  expect(document.querySelector('[data-app="sheets"]')).toBeTruthy();
});
