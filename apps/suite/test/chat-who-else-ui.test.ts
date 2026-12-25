// AUTHORED-BY Claude Opus 5.6
// Who else could read a conversation is said before anyone is let into it, and whoever starts it
// decides. A folder open to others never keeps people from being added for good.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { ChatModelError } from "../src/apps/chat/lib/model";
import type { Opening } from "../src/apps/chat/lib/model/room-access";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { ContactsModel } from "../src/apps/contacts/lib/model/book";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  replace: vi.fn(),
  push: vi.fn(),
  params: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => mocks,
  useSearchParams: () => mocks.params,
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
const seal = vi.hoisted(() => vi.fn(async (_folders: readonly string[]) => {}));
vi.mock("@/lib/app-folder", async (original) => {
  const actual = await original<typeof import("../src/lib/app-folder")>();
  return {
    ...actual,
    appFolder: (...args: Parameters<typeof actual.appFolder>) => ({
      ...actual.appFolder(...args),
      seal,
    }),
  };
});
const { AddPeopleDialog } = await import("../src/apps/chat/components/add-people");
const { ChatApp } = await import("../src/apps/chat/components/chat-app");
const { NewRoomPage } = await import("../src/apps/chat/components/new-room");
const { PersonMenu } = await import("../src/apps/chat/components/person-menu");
const { RoomView } = await import("../src/apps/chat/components/room");
const { AccessCheck } = await import("../src/apps/chat/components/who-else");
const { ChatLocalState } = await import("../src/apps/chat/state/local-state");
const { toast } = await import("@jeswr/suite-ui");

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const CHAT = `${ROOT}chat/`;
let pod: ReturnType<typeof createDemoPod>;
let client: ChatClient;
beforeEach(async () => {
  localStorage.clear();
  seal.mockReset().mockResolvedValue(undefined);
  mocks.replace.mockClear();
  mocks.params = new URLSearchParams();
  pod = createDemoPod({ root: ROOT });
  client = new ChatClient(pod.fetch, ROOT, ME);
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: pod.subscribe,
  };
  await pod.fetch(BOB.split("#")[0] as string, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${BOB}> <http://xmlns.com/foaf/0.1/name> "Bob Fennick".`,
  });
});
afterEach(() => vi.restoreAllMocks());
const failure = (code: "folder-shared" | "access-elsewhere", ...openings: Opening[]) => {
  const error = new ChatModelError(code);
  error.openings = openings;
  return error;
};
const everyone: Opening = { folder: CHAT, to: "anyone", people: [] };
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const submit = () => dialog().querySelector('button[type="submit"]') as HTMLButtonElement;
const named = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].find((node) => node.textContent === name) as HTMLElement;
const mark = (room: string) => new ChatLocalState(ME).accessMark(room);
async function choose(person: string) {
  const picker = dialog().querySelector('[role="combobox"]') as HTMLInputElement;
  const { act } = await import("./drive-ui-dom");
  await act(() => {
    picker.focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      picker,
      person,
    );
    picker.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(await vi.waitFor(() => named(dialog(), "Add person") ?? expect.fail("no button")));
}

it.each([
  true,
  false,
])("asks before starting a direct chat others could read, and starts it once private: %s", async (works) => {
  mocks.params = new URLSearchParams({ with: BOB });
  const start = vi
    .spyOn(ChatClient.prototype, "createDirect")
    .mockRejectedValueOnce(failure("folder-shared", everyone));
  if (!works) start.mockRejectedValueOnce(failure("folder-shared", everyone));
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(submit()?.textContent).toBe("Start direct message"));
  await click(submit());
  await vi.waitFor(() => expect(submit().textContent).toBe("Make private and start"));
  const alert = () => dialog().querySelector('[role="alert"]')?.textContent;
  expect(alert()).toContain(
    "Other people could read this conversation: anyone on the web can open your Chat folder.",
  );
  // Nothing is changed until the person says so.
  expect(seal).not.toHaveBeenCalled();
  await click(submit());
  expect(seal).toHaveBeenCalledExactlyOnceWith([CHAT]);
  if (works) await vi.waitFor(() => expect(dialog().textContent).toContain("Send them the link"));
  else await vi.waitFor(() => expect(alert()).toContain("That didn't make it private."));
  expect(start).toHaveBeenCalledTimes(2);
});

it("sends to Permissions for a folder that holds more than Chat's own things", async () => {
  mocks.params = new URLSearchParams({ with: BOB });
  vi.spyOn(ChatClient.prototype, "createDirect").mockRejectedValue(
    failure("folder-shared", { folder: ROOT, to: "people", people: [BOB] }),
  );
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(submit()?.textContent).toBe("Start direct message"));
  await click(submit());
  await vi.waitFor(() =>
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
      "Bob Fennick can open your whole pod",
    ),
  );
  expect(dialog().querySelector('[role="alert"] a')?.getAttribute("href")).toBe("/permissions");
  // Trying again is the same button, and changes no folder.
  expect(submit().textContent).toBe("Start direct message");
  await click(submit());
  expect(seal).not.toHaveBeenCalled();
});

it("asks before adding people to a room others could read, and adds them once private", async () => {
  const room = await client.createRoom({ name: "Team", members: [] });
  const add = vi
    .spyOn(ChatClient.prototype, "addMembers")
    .mockRejectedValueOnce(failure("folder-shared", everyone));
  const close = vi.fn();
  const said = vi.spyOn(toast, "success");
  await mount(h(ChatApp, { children: h(AddPeopleDialog, { room, onClose: close }) }));
  await choose(BOB);
  await click(submit());
  await vi.waitFor(() => expect(submit().textContent).toBe("Make private and add"));
  expect(close).not.toHaveBeenCalled();
  // Nothing was changed, so nothing is left to check either.
  expect(mark(room.url)).toBeUndefined();
  await click(submit());
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  expect(seal).toHaveBeenCalledExactlyOnceWith([CHAT]);
  expect(add).toHaveBeenCalledTimes(2);
  expect(said).toHaveBeenCalledWith(expect.stringContaining("Added 1 person"));
  expect((await client.room(room.url)).members).toContain(BOB);
});

it("lets people be added while someone else still gets in, and names the folder on a check", async () => {
  const room = await client.createRoom({ name: "Team", members: [] });
  new ChatLocalState(ME).setAccessMark(room.url, "elsewhere");
  const repair = vi
    .spyOn(ChatClient.prototype, "repairAccess")
    .mockRejectedValueOnce(failure("access-elsewhere", everyone));
  const close = vi.fn();
  await mount(h(ChatApp, { children: h(AddPeopleDialog, { room, onClose: close }) }));
  expect(dialog().textContent).toContain("Someone who isn't a member may still be able to open");
  await click(named(dialog(), "Check access"));
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain(
      "can still get in: anyone on the web can open your Chat folder. Change that in Permissions",
    ),
  );
  expect(repair).toHaveBeenCalledOnce();
  expect(mark(room.url)).toBe("elsewhere");
  await choose(BOB);
  await click(submit());
  await vi.waitFor(() => expect(close).toHaveBeenCalled());
  expect((await client.room(room.url)).members).toContain(BOB);
  // Adding someone says nothing about the folder: the mark stays until a check finds it closed.
  expect(mark(room.url)).toBe("elsewhere");
});

it("keeps asking for a check until one finds that only members get in", async () => {
  const room = await client.createRoom({ name: "Team", members: [] });
  const repair = vi.spyOn(ChatClient.prototype, "repairAccess");
  const { host } = await mount(h(ChatApp, { children: h(AccessCheck, { url: room.url }) }));
  const box = () => host.querySelector(".chat-access-check");
  expect(box()).toBeNull();
  localStorage.clear();
  new ChatLocalState(ME).setAccessMark(room.url, "unchecked");
  const { host: marked } = await mount(h(ChatApp, { children: h(AccessCheck, { url: room.url }) }));
  const shown = () => marked.querySelector(".chat-access-check") as HTMLElement;
  expect(shown().textContent).toContain("Couldn't confirm who has access to this room.");
  repair.mockRejectedValueOnce(new TypeError("offline"));
  await click(named(shown(), "Check access"));
  await vi.waitFor(() => expect(named(shown(), "Check access")).toBeDefined());
  expect(mark(room.url)).toBe("unchecked");
  repair.mockRejectedValueOnce(failure("access-elsewhere", everyone));
  await click(named(shown(), "Check access"));
  await vi.waitFor(() =>
    expect(shown().textContent).toContain("anyone on the web can open your Chat folder"),
  );
  expect(mark(room.url)).toBe("elsewhere");
  // One that never got as far as the folder doesn't take back what is known.
  repair.mockRejectedValueOnce(new TypeError("offline"));
  await click(named(shown(), "Check access"));
  await vi.waitFor(() => expect(named(shown(), "Check access")).toBeDefined());
  expect(mark(room.url)).toBe("elsewhere");
  await click(named(shown(), "Check access"));
  await vi.waitFor(() => expect(shown()).toBeNull());
  expect(mark(room.url)).toBeUndefined();
});

it("asks about people on the member list whom the owner didn't add, and does as told", async () => {
  const room = await client.createRoom({ name: "Team", members: [] });
  const changed = (...people: string[]) =>
    Object.assign(new ChatModelError("list-changed"), { people });
  const repair = vi.spyOn(ChatClient.prototype, "repairAccess");
  const remove = vi.spyOn(ChatClient.prototype, "removeMembers");
  new ChatLocalState(ME).setAccessMark(room.url, "elsewhere");
  const { host } = await mount(h(ChatApp, { children: h(AccessCheck, { url: room.url }) }));
  const shown = () => host.querySelector(".chat-access-check") as HTMLElement;
  const eve = "https://eve.example/#me";
  repair.mockRejectedValueOnce(changed(BOB, eve));
  await click(named(shown(), "Check access"));
  await vi.waitFor(() => expect(shown().textContent).toContain("but you didn't add them"));
  expect(shown().textContent).toContain(`${eve} are on the member list`);
  // Not confirmed, so no longer only a matter of a folder.
  expect(mark(room.url)).toBe("unchecked");
  remove.mockRejectedValueOnce(changed(eve));
  await click(named(shown(), "Take off the list"));
  await vi.waitFor(() => expect(shown().textContent).toContain(`${eve} is on the member list`));
  expect(remove).toHaveBeenLastCalledWith(room.url, [BOB, eve]);
  repair.mockResolvedValueOnce(room);
  await click(named(shown(), "Let in"));
  await vi.waitFor(() => expect(shown()).toBeNull());
  expect(repair).toHaveBeenLastCalledWith(room.url, [eve]);
  expect(mark(room.url)).toBeUndefined();
});

// Taking somebody off left the question about them on screen, with "Let in" still offered.
it("checks the room once somebody is off the list, and then asks nothing more", async () => {
  const room = await client.createRoom({ name: "Team", members: [] });
  const repair = vi.spyOn(ChatClient.prototype, "repairAccess");
  const remove = vi.spyOn(ChatClient.prototype, "removeMembers");
  new ChatLocalState(ME).setAccessMark(room.url, "unchecked");
  const { host } = await mount(h(ChatApp, { children: h(AccessCheck, { url: room.url }) }));
  const shown = () => host.querySelector(".chat-access-check") as HTMLElement;
  repair.mockRejectedValueOnce(
    Object.assign(new ChatModelError("list-changed"), { people: [BOB] }),
  );
  await click(named(shown(), "Check access"));
  await vi.waitFor(() => expect(shown().textContent).toContain("but you didn't add them"));
  remove.mockResolvedValueOnce({ room, removed: [BOB] } as never);
  repair.mockRejectedValueOnce(new TypeError("offline"));
  await click(named(shown(), "Take off the list"));
  await vi.waitFor(() => expect(named(shown(), "Check access")).toBeDefined());
  expect(shown().textContent).not.toContain("didn't add them");
  expect(mark(room.url)).toBe("unchecked");
  repair.mockResolvedValueOnce(room);
  await click(named(shown(), "Check access"));
  await vi.waitFor(() => expect(shown()).toBeNull());
  expect(mark(room.url)).toBeUndefined();
});

it("shows the check in the room itself, and not beside the form that adds people", async () => {
  const room = await client.createRoom({ name: "Team", members: [] });
  const other = await client.createRoom({ name: "Garden", members: [] });
  for (const { url } of [room, other]) new ChatLocalState(ME).setAccessMark(url, "elsewhere");
  vi.spyOn(ChatClient.prototype, "repairAccess").mockRejectedValue(
    failure("access-elsewhere", everyone),
  );
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: room.url }) }));
  const banner = () => view.host.querySelector("main .chat-access-check") as HTMLElement;
  const says = "Someone who isn't a member may still be able to open this room.";
  await vi.waitFor(() => expect(banner()?.textContent).toContain(says));
  await click(named(banner(), "Check access"));
  await vi.waitFor(() =>
    expect(banner().textContent).toContain("anyone on the web can open your Chat folder"),
  );
  // The dialog has its own, and one question at a time is enough.
  await click(view.host.querySelector('button[aria-label="Add people"]') as HTMLElement);
  expect(dialog().textContent).toContain(says);
  expect(banner()).toBeNull();
  await click(named(dialog(), "Cancel"));
  // What was found in one room says nothing about the next.
  await view.render(h(ChatApp, { children: h(RoomView, { url: other.url }) }));
  await vi.waitFor(() => expect(view.host.querySelector("main h1")?.textContent).toBe("Garden"));
  await vi.waitFor(() => expect(banner()?.textContent).toContain(says));
});

it("offers a person's own contact, never another's with the same name", async () => {
  const contacts = new ContactsModel(pod.fetch, ROOT);
  await contacts.createAddressBook({ title: "Contacts" });
  const add = async (webId: string) =>
    contacts.createContact(await contacts.loadAddressBook(), { name: "Bob Fennick", webId });
  await add("https://other.example/#bob");
  const items = async () => {
    const view = await mount(
      h(ChatApp, {
        children: h(PersonMenu, {
          webId: BOB,
          name: "Bob Fennick",
          children: h("button", {}, "x"),
        }),
      }),
    );
    await key(named(view.host, "x"), "Enter");
    await vi.waitFor(() =>
      expect(document.querySelector('[role="menu"]')?.textContent).toMatch(/contacts/i),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("Looking"),
    );
    const found = document.querySelector('[role="menu"]')?.textContent;
    await key(document.querySelector('[role="menu"]') as Element, "Escape");
    return found;
  };
  expect(await items()).toContain("Add to contacts");
  await add(BOB);
  mocks.session = { ...(mocks.session as ChatSession), fetch: (...args) => pod.fetch(...args) };
  expect(await items()).toContain("Open in Contacts");
});
