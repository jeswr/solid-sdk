// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// The share dialog finds contacts by name, lists people by name, and adds people and groups
// through one box, one role and one button.
import { readFileSync } from "node:fs";
import type { SharingPerson } from "@jeswr/suite-ui";
import { type Ref, useEffect, useImperativeHandle } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import userEvent from "../../../packages/suite-ui/node_modules/@testing-library/user-event";
import { ABSENT } from "../src/lib/session/extension-session";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import type { GroupsSession } from "../src/shell/groups/client";
import type { GroupSharingHandle } from "../src/shell/groups/group-sharing";
import { inheritedFrom } from "../src/shell/share/inherited";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import {
  READ_ADDRESS_MS,
  ShareDialog,
  type ShareDialogProps,
} from "../src/shell/share/share-dialog";
import type { SharingState } from "../src/shell/share/types";

const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const DANA = "https://dana.example/profile/card#me";
const NAMELESS = "https://nameless.example/profile/card#me";
const TEAM = `${ROOT}groups/team.ttl#this`;
const { order, share, books, groupChoices, tellShared } = vi.hoisted(() => ({
  groupChoices: {
    report: (_choices: SharingPerson[], _shared: SharingPerson[]) => {},
    unsupported: () => {},
    removed: () => {},
  },
  tellShared: vi.fn(),
  order: [] as string[],
  share: vi.fn(),
  books: { opened: 0, broken: false },
}));

vi.mock("../src/lib/shared/tell", async (original) => ({
  ...(await original<typeof import("../src/lib/shared/tell")>()),
  tellShared,
}));
vi.mock("../src/shell/groups/group-sharing", () => ({
  GroupSharing: function GroupSharing({
    onChoices,
    onUnsupported,
    onSaved,
    onRemoved,
    ref,
  }: {
    onUnsupported(): void;
    onSaved(): void;
    onRemoved(group: { id: string; name: string }): void;
    onChoices(groups: SharingPerson[], shared: SharingPerson[]): void;
    ref: Ref<GroupSharingHandle>;
  }) {
    useEffect(() => {
      groupChoices.report = onChoices;
      onChoices([{ webId: TEAM, displayName: "Garden team · 3 members" }], []);
    }, [onChoices]);
    useEffect(() => {
      groupChoices.unsupported = onUnsupported;
      groupChoices.removed = () => onRemoved({ id: TEAM, name: "Garden team" });
    }, [onUnsupported, onRemoved]);
    useImperativeHandle(ref, () => ({
      share: async (...args: Parameters<GroupSharingHandle["share"]>) => {
        const result = await share(...args);
        // As the real one: a saved share has the dialog load who has access again.
        if (result.complete) onSaved();
        return result;
      },
    }));
    return null;
  },
}));
vi.mock("../src/apps/contacts/lib/model/discovery", () => ({
  discoverContacts: async () => {
    throw new Error("No type index");
  },
}));
vi.mock("../src/apps/contacts/lib/model/book", () => {
  const cards: Record<string, { name: string; webId?: string }> = {
    dana: { name: "Dana Finch", webId: "https://dana.example/profile/card#me" },
    noah: { name: "Noah Lane" },
  };
  return {
    ContactsModel: class {
      bookUrl = "https://alice.example/contacts/book.ttl";
      loadAddressBook = async () => {
        books.opened += 1;
        if (books.broken) throw new Error("Unavailable");
        return {};
      };
      loadPeople = async () => ({ data: [{ id: "gone" }, { id: "dana" }, { id: "noah" }] });
      loadContact = async (id: string) => {
        if (!cards[id]) throw new Error("Not found");
        return { data: cards[id] };
      };
    },
  };
});

const profiles: Record<string, string> = {
  [ALICE.replace("#me", "")]: "Alice Hartley",
  [BOB.replace("#me", "")]: "Bob Meadow",
  [DANA.replace("#me", "")]: "Dana Finch",
};
const read: typeof fetch = async (input) => {
  const url = String(input instanceof Request ? input.url : input);
  const name = profiles[url];
  return name
    ? new Response(`<${url}#me> <http://xmlns.com/foaf/0.1/name> "${name}".`, {
        headers: { "content-type": "text/turtle" },
      })
    : new Response(null, { status: 404 });
};
const signedIn = () =>
  ({
    status: "ready",
    session: { mode: "solid", webId: ALICE, storageUrl: ROOT, fetch: read, publicFetch: read },
    extension: ABSENT,
  }) as never;
const state: SharingState = {
  people: [
    { webId: ALICE, role: "owner", inherited: { from: `${ROOT}.acl`, fromName: `${ROOT}.acl` } },
    { webId: BOB, role: "viewer" },
    { webId: NAMELESS, role: "viewer" },
  ],
  general: { mode: "restricted" },
  canManage: true,
};
const caps = {
  publicLinks: true,
  authenticatedAgentGrants: true,
  grantExpiry: false,
  grantPurpose: false,
  notifyAgents: false,
  accessRequests: false,
  managerRole: true,
};
function show(props: Partial<ShareDialogProps> = {}) {
  const adapter = new MemorySharingAdapter(state, 0);
  const setPerson = vi.spyOn(adapter, "setPerson");
  setPerson.mockImplementation(async (_url, webId) => void order.push(webId));
  const value = signedIn();
  const tree = (open: boolean) => (
    <SessionContext.Provider value={value}>
      <ShareDialog
        open={open}
        onOpenChange={() => {}}
        url={`${ROOT}notes.md`}
        name="notes.md"
        kind="file"
        adapter={adapter}
        caps={caps}
        suiteHref="https://suite.example/"
        groupSession={{ webId: ALICE, storageUrl: ROOT, fetch: read } as GroupsSession}
        {...props}
      />
    </SessionContext.Provider>
  );
  const view = render(tree(false));
  return { setPerson, open: () => view.rerender(tree(true)) };
}
const box = () => screen.findByRole("combobox", { name: "Add people" });
async function pick(typed: string, option: RegExp) {
  const input = await box();
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: typed } });
  fireEvent.click(await screen.findByRole("option", { name: option }));
}
const add = () => fireEvent.click(screen.getByRole("button", { name: "Share" }));
async function chooseRole(name: string) {
  fireEvent.click(await screen.findByRole("radio", { name }));
}

beforeEach(() => {
  order.length = 0;
  books.opened = 0;
  books.broken = false;
  tellShared.mockReset().mockResolvedValue([]);
  share.mockReset().mockImplementation(async (ids: string[]) => {
    order.push(...ids);
    return { complete: true, members: [] };
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("reads contacts once, when the dialog opens, and offers them by name", async () => {
  const { open, setPerson } = show();
  await Promise.resolve();
  expect(books.opened).toBe(0);
  open();
  await pick("dana", /Dana Finch.*https:\/\/dana\.example/);
  add();
  await waitFor(() =>
    expect(setPerson).toHaveBeenCalledWith(
      `${ROOT}notes.md`,
      DANA,
      "viewer",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ),
  );
  expect(books.opened).toBe(1);
});

it("says why a contact without an account can't be picked", async () => {
  show().open();
  const input = await box();
  fireEvent.change(input, { target: { value: "noah" } });
  expect(await screen.findByText(/Noah Lane has no account ID in Contacts yet/)).toBeTruthy();
});

it("still shares by address when contacts can't be read", async () => {
  books.broken = true;
  const { open, setPerson } = show();
  open();
  const input = await box();
  await waitFor(() => expect(books.opened).toBe(1));
  // Straight from typing to Add: no separate step to turn the address into a person.
  fireEvent.change(input, { target: { value: DANA } });
  add();
  await waitFor(() => expect(setPerson).toHaveBeenCalledTimes(1));
  expect(setPerson.mock.calls[0]?.[1]).toBe(DANA);
});

it("explains text that is neither a contact nor an address", async () => {
  const { open, setPerson } = show();
  open();
  fireEvent.change(await box(), { target: { value: "someone" } });
  add();
  expect((await screen.findByRole("alert")).textContent).toMatch(/account ID/);
  expect(setPerson).not.toHaveBeenCalled();
});

const EVIL = "https://bob-meadow.evil.example/#me";
async function type(value: string) {
  const input = await box();
  fireEvent.change(input, { target: { value } });
  add();
}
const chips = () => screen.getByRole("list", { name: /selected/i }).textContent;

it("never shares with a namesake of someone who has access", async () => {
  const { open, setPerson } = show({ contacts: [{ webId: EVIL, displayName: "Bob Meadow" }] });
  open();
  await screen.findByRole("listitem", { name: "Bob Meadow" });
  const input = await box();
  fireEvent.change(input, { target: { value: "Bob" } });
  expect(screen.getAllByRole("option")).toHaveLength(1);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.queryByRole("list", { name: /selected/i })).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("Choose the person");
  add();
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(screen.getByRole("alert").textContent).toContain("Choose the person");
  expect(setPerson).not.toHaveBeenCalled();
  await type("bob  meadow");
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /More than one person matches .*Pick one from the list/,
  );
  expect(setPerson).not.toHaveBeenCalled();
  // Picking shows the address, and then Add shares with exactly that one.
  await pick("bob", /evil\.example/);
  expect(screen.queryByRole("alert")).toBeNull();
  add();
  await waitFor(() => expect(order).toEqual([EVIL]));
});

it("asks for a choice on a partial name and drops the warning once the person is chosen", async () => {
  const { open, setPerson } = show({ contacts: [{ webId: DANA, displayName: "Dana Finch" }] });
  open();
  await type("dana");
  expect((await screen.findByRole("alert")).textContent).toContain("Choose the person");
  expect(setPerson).not.toHaveBeenCalled();
  await pick("dan", /Dana Finch/);
  expect(chips()).toContain(DANA);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(setPerson).not.toHaveBeenCalled();
});

it("shows the address a typed name leads to, and shares only at the next press", async () => {
  const { open, setPerson } = show({
    contacts: [{ webId: DANA, displayName: "Dana Finch", emails: ["dana@example.org"] }],
  });
  open();
  for (const typed of ["dana finch", "Dana@example.org"]) {
    await type(typed);
    expect(await screen.findByText(/Check that this is the right Dana Finch/)).toBeTruthy();
    expect(chips()).toContain(DANA);
    // The second half of a double-click changes nothing.
    add();
    expect(setPerson).not.toHaveBeenCalled();
  }
  await new Promise((resolve) => setTimeout(resolve, READ_ADDRESS_MS));
  add();
  await waitFor(() => expect(order).toEqual([DANA]));
  expect(screen.queryByText(/Check that this is the right/)).toBeNull();
});

it.each([
  "queued",
  "double",
  "role",
])("a %s press delivered late cannot confirm a newly resolved name", async (kind) => {
  const { open, setPerson } = show({
    contacts: [{ webId: DANA, displayName: "Dana Finch" }],
  });
  open();
  await type("Dana Finch");
  expect(await screen.findByText(/Check that this is the right Dana Finch/)).toBeTruthy();
  const button =
    kind === "role"
      ? screen.getByRole("radio", { name: "Viewer" })
      : screen.getByRole("button", { name: "Share" });
  const press =
    kind === "role"
      ? new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
      : new MouseEvent("click", { bubbles: true, detail: kind === "double" ? 2 : 1 });
  // Emulate a press that waited on the main thread while the address was appearing.
  if (kind !== "double") Object.defineProperty(press, "timeStamp", { value: performance.now() });
  await new Promise((resolve) => setTimeout(resolve, READ_ADDRESS_MS));
  await act(async () => {
    fireEvent(button, press);
  });
  expect(setPerson).not.toHaveBeenCalled();
  expect(chips()).toContain(DANA);
  expect(screen.getByText(/Check that this is the right Dana Finch/)).toBeTruthy();
  add();
  await waitFor(() => expect(order).toEqual([DANA]));
});

it("says that someone typed by name or address has access already", async () => {
  const { open, setPerson } = show({ contacts: [{ webId: BOB, displayName: "Bob Meadow" }] });
  open();
  for (const typed of ["Bob Meadow", BOB, BOB.replace("bob.example", "BOB.example")]) {
    await type(typed);
    expect((await screen.findByRole("alert")).textContent).toBe("Bob Meadow already has access.");
    fireEvent.change(await box(), { target: { value: "" } });
  }
  expect(setPerson).not.toHaveBeenCalled();
});

it("keeps a picked group a group through every retry, and drops it once it has access", async () => {
  const { open, setPerson } = show();
  open();
  await pick("garden", /Garden team/);
  share.mockImplementation(async () => {
    // As after any save: the list empties while it loads again.
    act(() => groupChoices.report([], []));
    return false;
  });
  add();
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  add();
  await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  expect(share).toHaveBeenLastCalledWith([TEAM], "viewer");
  expect(chips()).toContain("Garden team");
  act(() => groupChoices.report([], [{ webId: TEAM, displayName: "Garden team · 3 members" }]));
  expect(screen.queryByRole("list", { name: /selected/i })).toBeNull();
  // Its address, typed, is still a group's.
  await type(TEAM);
  expect((await screen.findByRole("alert")).textContent).toContain("already has access");
  expect(setPerson).not.toHaveBeenCalled();
});

it("lists everyone by name, you included, and names where access comes from", async () => {
  show().open();
  const you = await screen.findByRole("listitem", { name: "Alice Hartley (you)" });
  expect(within(you).getByText("Inherited from your storage")).toBeTruthy();
  expect(await screen.findByRole("listitem", { name: "Bob Meadow" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Role for Bob Meadow" })).toBeTruthy();
  // No name is known: the address, not a guess from its host.
  expect(screen.getByRole("listitem", { name: NAMELESS })).toBeTruthy();
  expect(document.body.textContent).not.toContain(".acl");
});

it("adds people and groups with one role and one button", async () => {
  const { open, setPerson } = show();
  open();
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  expect(screen.getAllByRole("button", { name: /^(Add|Share)/ })).toHaveLength(1);
  await chooseRole("Editor");
  add();
  await waitFor(() => expect(order).toEqual([DANA, TEAM]));
  expect(setPerson.mock.calls[0]?.[2]).toBe("editor");
  expect(share).toHaveBeenCalledExactlyOnceWith([TEAM], "editor");
});

const telling = { ...caps, notifyAgents: true };
/** A pod's adapter has no notices of its own, so the dialog sends them. */
const podAdapter = () =>
  Object.defineProperty(new MemorySharingAdapter(state, 0), "notify", { value: undefined });
const messageBox = () => screen.getByLabelText<HTMLInputElement>("Message");
const write = (value: string) => fireEvent.change(messageBox(), { target: { value } });
const told = () => tellShared.mock.calls.map(([, { people, message }]) => ({ people, message }));

// The dialog used to say that people in a group aren't told, while each of them was, also with
// "Notify people" unticked, and without the item's name or what the sharer wrote.
it("tells a group's members what the sharer wrote, once each, and nobody when told not to", async () => {
  share.mockResolvedValue({ complete: true, members: [DANA, BOB] });
  const { open } = show({ caps: telling, adapter: podAdapter() });
  open();
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  write("For Sunday");
  add();
  await waitFor(() =>
    expect(told()).toEqual([
      { people: [DANA], message: "For Sunday" },
      { people: [BOB], message: "For Sunday" },
    ]),
  );
  expect(tellShared.mock.calls[0]?.[1]).toMatchObject({ name: "notes.md", role: "viewer" });
  // Written for them: whoever is added next doesn't get it.
  await waitFor(() => expect(messageBox().value).toBe(""));
  cleanup();
  tellShared.mockClear();
  share.mockClear();
  show({ caps: telling, adapter: podAdapter() }).open();
  await pick("garden", /Garden team/);
  fireEvent.click(screen.getByRole("checkbox", { name: "Notify people" }));
  add();
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(tellShared).not.toHaveBeenCalled();
});

it("keeps the message for a group whose access couldn't be saved", async () => {
  share.mockResolvedValueOnce({ complete: false, members: [] });
  const { open } = show({ caps: telling, adapter: podAdapter() });
  open();
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  write("For Sunday");
  add();
  await waitFor(() => expect(told()).toEqual([{ people: [DANA], message: "For Sunday" }]));
  expect(messageBox().value).toBe("For Sunday");
  share.mockResolvedValueOnce({ complete: true, members: [BOB] });
  add();
  await waitFor(() => expect(told()[1]).toEqual({ people: [BOB], message: "For Sunday" }));
});

it("names the members who couldn't be told", async () => {
  share.mockResolvedValue({ complete: true, members: [DANA] });
  // Slower than the list loading again after the save.
  tellShared.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    return [DANA];
  });
  show({ caps: telling }).open();
  await pick("garden", /Garden team/);
  add();
  expect(await screen.findByText(/^Dana Finch can open this, but couldn't be told\./)).toBeTruthy();
  act(() => groupChoices.removed());
  expect(screen.queryByText(/can open this, but/)).toBeNull();
});

it("leaves the people it lists to an app with notices of its own, and tells the group's members", async () => {
  share.mockResolvedValue({ complete: true, members: [BOB] });
  const own = vi.spyOn(MemorySharingAdapter.prototype, "notify").mockResolvedValue();
  show({ caps: telling }).open();
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  add();
  await waitFor(() => expect(told()).toEqual([{ people: [BOB], message: "" }]));
  expect(own).toHaveBeenCalledExactlyOnceWith(`${ROOT}notes.md`, [DANA], undefined);
  own.mockRestore();
});

it("keeps saying that an app's own notices failed after the list has loaded again", async () => {
  let saved = (_: unknown) => {};
  share.mockReturnValue(new Promise((resolve) => (saved = resolve)));
  const own = vi
    .spyOn(MemorySharingAdapter.prototype, "notify")
    .mockRejectedValue(new Error("offline"));
  show({ caps: telling }).open();
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  add();
  await screen.findByText(/people couldn't be notified/);
  const load = vi.spyOn(MemorySharingAdapter.prototype, "load");
  saved({ complete: true, members: [] });
  await waitFor(() => expect(load).toHaveBeenCalled());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.getByText(/people couldn't be notified/)).toBeTruthy();
  load.mockRestore();
  own.mockRestore();
});

it("doesn't offer groups on a pod that can't share with them", async () => {
  show().open();
  expect((await box()).getAttribute("placeholder")).toBe("Name, group or account ID");
  act(() => groupChoices.unsupported());
  expect((await box()).getAttribute("placeholder")).toBe("Name or account ID");
});

it("never grants a wider role than the one shown once a group is picked", async () => {
  const { open, setPerson } = show();
  open();
  await box();
  await chooseRole("Manager");
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  expect(screen.getByRole<HTMLInputElement>("radio", { name: "Viewer" }).checked).toBe(true);
  add();
  await waitFor(() => expect(share).toHaveBeenCalledWith([TEAM], "viewer"));
  expect(setPerson.mock.calls[0]?.[2]).toBe("viewer");
});

it("leaves groups alone when adding the people failed", async () => {
  const { open, setPerson } = show();
  setPerson.mockRejectedValue(new Error("Denied"));
  open();
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  add();
  await screen.findByRole("alert");
  expect(share).not.toHaveBeenCalled();
});

it("refuses an end date for a group instead of dropping it", async () => {
  const { open } = show({ caps: { ...caps, grantExpiry: true } });
  open();
  await pick("garden", /Garden team/);
  fireEvent.click(screen.getByRole("radio", { name: "1 day" }));
  add();
  expect((await screen.findByRole("alert")).textContent).toContain("can't have an end date");
  expect(share).not.toHaveBeenCalled();
});

it.each([
  [`${ROOT}.acl`, "your storage"],
  [`${ROOT}Holiday%20plans/.acl`, "the folder Holiday plans"],
  [`${ROOT}drive/notes.md.acl`, "notes.md"],
  ["https://other.example/.acr", "other.example"],
  ["not an address.acl", "a folder above"],
])("names the source of inherited access from %s", (from, label) => {
  const source = inheritedFrom({ from, fromName: from }, ROOT);
  expect(source.label).toBe(label);
  expect(source.href ?? "").not.toContain(".acl");
});
it("links an inherited folder to Drive and keeps a name the app gave", () => {
  expect(inheritedFrom({ from: `${ROOT}a/.acl`, fromName: `${ROOT}a/.acl` }, ROOT).href).toMatch(
    /^\/drive\/f\//,
  );
  expect(inheritedFrom({ from: ROOT, fromName: "My storage" }, ROOT)).toEqual({
    label: "My storage",
    href: ROOT,
  });
});

it("never saves a group's address as a person while groups are still loading", async () => {
  const late = `${ROOT}groups/book.ttl#this`;
  const { open, setPerson } = show();
  open();
  await box();
  await type(late);
  expect((await screen.findByRole("alert")).textContent).toContain("one of your groups");
  expect(setPerson).not.toHaveBeenCalled();
  // Nor when Enter in the box made it a chip first.
  fireEvent.click(screen.getByRole("button", { name: /^Remove/ }));
  const input = await box();
  fireEvent.change(input, { target: { value: late } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(chips()).toContain(late);
  add();
  expect((await screen.findByRole("alert")).textContent).toContain("one of your groups");
  expect(setPerson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: /^Remove/ }));
  act(() => groupChoices.report([{ webId: late, displayName: "Book team · 3 members" }], []));
  await type(late);
  add();
  await waitFor(() => expect(share).toHaveBeenCalledWith([late], "viewer"));
  expect(setPerson).not.toHaveBeenCalled();
});

it("keeps the box focused while Add is pressed, and takes a held Enter as one press", async () => {
  show().open();
  fireEvent.change(await box(), { target: { value: "dana" } });
  const button = screen.getByRole("button", { name: "Share" });
  expect(fireEvent.mouseDown(button)).toBe(false);
  expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
  expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
});

it("shares when Enter is pressed on the chosen role, once for a held key", async () => {
  const { open, setPerson } = show();
  open();
  const editor = await screen.findByRole("radio", { name: "Editor" });
  fireEvent.click(editor);
  fireEvent.keyDown(editor, { key: "Enter" });
  expect(setPerson).not.toHaveBeenCalled();
  await pick("dana", /Dana Finch/);
  fireEvent.keyDown(editor, { key: "ArrowRight" });
  fireEvent.keyDown(editor, { key: "Enter", repeat: true });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(setPerson).not.toHaveBeenCalled();
  fireEvent.keyDown(editor, { key: "Enter" });
  await waitFor(() => expect(setPerson).toHaveBeenCalledOnce());
  expect(setPerson.mock.calls[0]?.slice(1, 3)).toEqual([DANA, "editor"]);
});

it("reaches Share in a few Tabs, before everyone who has access, and shows it last", async () => {
  show({ caps: telling }).open();
  await pick("dana", /Dana Finch/);
  const user = userEvent.setup();
  (await box()).focus();
  const button = screen.getByRole("button", { name: "Share" });
  let tabs = 0;
  while (document.activeElement !== button && tabs < 10) {
    await user.tab();
    tabs += 1;
  }
  // The role, whether to tell them, the message, Copy link, then Share.
  expect(tabs).toBe(5);
  expect(
    button.compareDocumentPosition(screen.getByRole("region", { name: "People with access" })),
  ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  const css = readFileSync("src/shell/share/share.module.css", "utf8");
  expect(css).toMatch(/\.footer \{[^}]*\border: 1;/);
});
