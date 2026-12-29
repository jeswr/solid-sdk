// AUTHORED-BY Claude Opus 5.6
// Starting a conversation as somebody who has only a name, an email or a pasted address.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { ContactsModel } from "../src/apps/contacts/lib/model/book";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  replace: vi.fn(),
  push: vi.fn(),
  params: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat/new",
  useRouter: () => mocks,
  useSearchParams: () => mocks.params,
  useParams: () => ({}),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
const { ChatApp } = await import("../src/apps/chat/components/chat-app");
const { NewRoomPage } = await import("../src/apps/chat/components/new-room");
const { AddPeopleDialog } = await import("../src/apps/chat/components/add-people");

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const CAROL = `${ROOT}people/carol#me`;
const NOBODY = `${ROOT}people/nobody#me`;
let pod: ReturnType<typeof createDemoPod>;
let mine: ChatClient;
beforeEach(async () => {
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  mocks.replace.mockClear();
  pod = createDemoPod({ root: ROOT });
  mine = new ChatClient(pod.fetch, ROOT, ME);
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    subscribe: pod.subscribe,
  };
  for (const [name, id] of [
    ["Bob Fennick", BOB],
    ["Carol Wilder", CAROL],
  ] as const)
    await pod.fetch(id.split("#")[0] as string, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `<${id}> <http://xmlns.com/foaf/0.1/name> "${name}".`,
    });
});
afterEach(() => vi.restoreAllMocks());
const addContact = async (contact: { name: string; webId?: string; emails?: string[] }) => {
  const contacts = new ContactsModel(pod.fetch, ROOT);
  await contacts.createAddressBook({ title: "Contacts" }).catch(() => {});
  await contacts.createContact(await contacts.loadAddressBook(), contact);
};
const open = () => mount(h(ChatApp, { children: h(NewRoomPage) }));
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const field = () => dialog().querySelector('[role="combobox"]') as HTMLInputElement;
const type = (text: string) =>
  act(() => {
    field().focus();
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field(),
      text,
    );
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
const options = () =>
  [...document.querySelectorAll('[role="option"]')].map((node) => node.textContent);
const chosen = () => dialog().querySelector('[aria-label="Selected people"]')?.textContent ?? "";
const start = () => dialog().querySelector('button[type="submit"]') as HTMLButtonElement;
const alert = () => dialog().querySelector('form > [role="alert"]')?.textContent;

it("says what can be typed, and finds people met in one's rooms beside contacts", async () => {
  await addContact({ name: "Bobbie Brown", webId: "https://bobbie.example/#me" });
  await addContact({ name: "Carol W", webId: CAROL });
  const room = await mine.createRoom({ name: "Garden", members: [BOB, CAROL] });
  await new ChatClient(pod.fetch, ROOT, BOB).send(room.url, "Hello");
  const { host } = await open();
  // Their names are read for the room behind the form; the form asks for none itself.
  await vi.waitFor(() => expect(host.textContent).toContain("Bob Fennick"));
  expect(dialog().textContent).toContain("Type a name from your contacts");
  expect(dialog().textContent).toContain("https://");
  await type("bob");
  await vi.waitFor(() => expect(options()).toHaveLength(2));
  expect(options()[0]).toContain("Bobbie Brown");
  expect(options()[1]).toContain("Bob Fennick");
  // Somebody in both is offered once.
  await type("carol");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
});

it("leaves people who are blocked out of what it offers, and says so of one chosen", async () => {
  const room = await mine.createRoom({ name: "Garden", members: [BOB, CAROL] });
  await new ChatClient(pod.fetch, ROOT, BOB).send(room.url, "Hello");
  await new ChatClient(pod.fetch, ROOT, CAROL).send(room.url, "Hello");
  await mine.saveBlocked(BOB, true);
  const { host } = await open();
  await vi.waitFor(() => expect(host.textContent).toContain("Carol Wilder"));
  await type("b");
  expect(options().join()).not.toContain("Bob");
  await type(BOB);
  await click(start());
  // Chosen, but not started: they see first that the answers would stay hidden.
  await vi.waitFor(() => expect(dialog().textContent).toContain("You've blocked"));
  expect(start().textContent).toBe("Start direct message");
  const unblock = [...dialog().querySelectorAll("button")].find((node) =>
    node.textContent?.startsWith("Unblock"),
  ) as HTMLElement;
  await click(unblock);
  await vi.waitFor(() => expect(dialog().textContent).not.toContain("You've blocked"));
});

it("starts with the address still in the box, without a separate step to add it", async () => {
  await open();
  await type(BOB);
  const create = vi.spyOn(ChatClient.prototype, "createDirect");
  expect(start().disabled).toBe(false);
  await click(start());
  await vi.waitFor(() => expect(create).toHaveBeenCalledWith(BOB));
  await vi.waitFor(() => expect(dialog().textContent).toContain("Send them the link"));
});

it("shows a room before making one when a second person is still in the box", async () => {
  const create = vi.spyOn(ChatClient.prototype, "createRoom");
  mocks.params = new URLSearchParams({ with: BOB });
  await open();
  mocks.params = new URLSearchParams();
  await vi.waitFor(() => expect(chosen()).toContain("Bob Fennick"));
  await type(CAROL);
  await click(start());
  await vi.waitFor(() => expect(start().textContent).toBe("Create room"));
  expect(create).not.toHaveBeenCalled();
  // The suggested name is the people in it.
  await vi.waitFor(() =>
    expect(dialog().querySelector<HTMLInputElement>("input[maxlength]")?.placeholder).toBe(
      "Alice, Bob Fennick and Carol Wilder",
    ),
  );
  await click(start());
  await vi.waitFor(() =>
    expect(create).toHaveBeenCalledWith({
      name: "Alice, Bob Fennick and Carol Wilder",
      members: [BOB, CAROL],
    }),
  );
});

it("says when nothing is found at an address, and makes nothing until told again", async () => {
  const create = vi.spyOn(ChatClient.prototype, "createDirect");
  await open();
  await type(NOBODY);
  await click(start());
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("Chat couldn't find a Solid account at"),
  );
  expect(create).not.toHaveBeenCalled();
  expect(start().disabled).toBe(false);
  // Their server may only be away: it is still the person's choice.
  await click(start());
  await vi.waitFor(() => expect(create).toHaveBeenCalledWith(NOBODY));
});

it("tells an email from an account, and offers to email instead", async () => {
  await addContact({
    name: "Dana Outside",
    webId: "https://dana.example/#me",
    emails: ["dana@example.org"],
  });
  await open();
  await type("someone@example.org");
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("Nobody in your contacts has this email"),
  );
  expect(dialog().querySelector(".su-instead a")?.getAttribute("href")).toBe(
    "/mail/compose?to=someone%40example.org",
  );
  await click(start());
  expect(alert()).toContain("No account found for this email");
  // A contact's email is their account.
  await type("dana@example.org");
  await vi.waitFor(() => expect(dialog().textContent).not.toContain("Nobody in your contacts"));
  const create = vi
    .spyOn(ChatClient.prototype, "createDirect")
    .mockReturnValue(new Promise(() => {}));
  await click(start());
  await vi.waitFor(() => expect(create).toHaveBeenCalledWith("https://dana.example/#me"));
});

it("asks which person is meant by part of a name", async () => {
  await addContact({ name: "Dana Outside", webId: "https://dana.example/#me" });
  await open();
  await type("dan");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
  await click(start());
  expect(alert()).toContain("Choose who you mean from the list");
  await type("zed");
  await click(start());
  expect(alert()).toContain("No contact has this name");
});

it("says when contacts can't be read, and reads them again when asked", async () => {
  await addContact({ name: "Dana Outside", webId: "https://dana.example/#me" });
  const failing = vi
    .spyOn(ContactsModel.prototype, "loadAddressBook")
    .mockRejectedValue(new TypeError("Failed to fetch"));
  await open();
  await type("dana");
  const retry = () =>
    [...dialog().querySelectorAll<HTMLElement>("button")].find((node) =>
      /^(try again|retry)$/i.test(node.textContent ?? ""),
    ) as HTMLElement;
  await vi.waitFor(() => expect(retry()).toBeDefined());
  failing.mockRestore();
  await click(retry());
  await type("dana");
  await vi.waitFor(() => expect(options().join()).toContain("Dana Outside"));
});

it("does not call having no contacts yet a failure", async () => {
  await open();
  await type("dana");
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(dialog().textContent).not.toMatch(/try again|retry/i);
  await click(start());
  expect(alert()).toContain("No contact has this name");
});

it("says when the storage could not be reached", async () => {
  vi.spyOn(ChatClient.prototype, "createDirect").mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  await open();
  await type(BOB);
  await click(start());
  await vi.waitFor(() => expect(alert()).toContain("Couldn't reach your storage"));
  expect(chosen()).toContain("Bob Fennick");
});

it("offers people met elsewhere, and not those already in it, when adding to a room", async () => {
  await addContact({ name: "Dana Outside", webId: "https://dana.example/#me" });
  await addContact({ name: "Bob F", webId: BOB });
  const room = await mine.createRoom({ name: "Garden", members: [BOB] });
  await mount(h(ChatApp, { children: h(AddPeopleDialog, { room, onClose: () => {} }) }));
  await type("dana");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
  await type("bob");
  expect(options()).toEqual([]);
});

it("knows an address with an account from one without, and doesn't guess where it may not ask", async () => {
  expect(await mine.isAccount(BOB)).toBe(true);
  expect(await mine.isAccount(NOBODY)).toBe(false);
  expect(await mine.isAccount("https://192.168.0.1/card#me")).toBeUndefined();
});
