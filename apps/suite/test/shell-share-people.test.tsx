// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
// The share dialog finds contacts by name, lists people by name, and adds people and groups
// through one box, one role and one button.
import type { SharingPerson } from "@jeswr/suite-ui";
import { type Ref, useEffect, useImperativeHandle } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { ABSENT } from "../src/lib/session/extension-session";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import type { GroupsSession } from "../src/shell/groups/client";
import type { GroupSharingHandle } from "../src/shell/groups/group-sharing";
import { inheritedFrom } from "../src/shell/share/inherited";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { ShareDialog, type ShareDialogProps } from "../src/shell/share/share-dialog";
import type { SharingState } from "../src/shell/share/types";

const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const DANA = "https://dana.example/profile/card#me";
const NAMELESS = "https://nameless.example/profile/card#me";
const TEAM = `${ROOT}groups/team.ttl#this`;
const { order, share, books } = vi.hoisted(() => ({
  order: [] as string[],
  share: vi.fn(),
  books: { opened: 0, broken: false },
}));

vi.mock("../src/shell/groups/group-sharing", () => ({
  GroupSharing: function GroupSharing({
    onChoices,
    ref,
  }: {
    onChoices(groups: SharingPerson[]): void;
    ref: Ref<GroupSharingHandle>;
  }) {
    useEffect(
      () => onChoices([{ webId: TEAM, displayName: "Garden team · 3 members" }]),
      [onChoices],
    );
    useImperativeHandle(ref, () => ({ share }));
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
const add = () => fireEvent.click(screen.getByRole("button", { name: "Add" }));
async function chooseRole(name: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "New person's role" }), {
    key: "ArrowDown",
  });
  fireEvent.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  order.length = 0;
  books.opened = 0;
  books.broken = false;
  share.mockReset().mockImplementation(async (ids: string[]) => {
    order.push(...ids);
    return true;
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

it("never grants a wider role than the one shown once a group is picked", async () => {
  const { open, setPerson } = show();
  open();
  await box();
  await chooseRole("Manager");
  await pick("dana", /Dana Finch/);
  await pick("garden", /Garden team/);
  expect(screen.getByRole("combobox", { name: "New person's role" }).textContent).toBe("Viewer");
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
