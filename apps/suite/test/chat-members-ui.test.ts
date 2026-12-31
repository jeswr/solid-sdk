// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { ChatModelError } from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ session: undefined as ChatSession | undefined }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));

import { ChatApp } from "../src/apps/chat/components/chat-app";
import { canRemoveMember } from "../src/apps/chat/components/members";
import { RoomView } from "../src/apps/chat/components/room";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
/** How the details pane labels Bob and Carol, whose profiles give no name. */
const BOB_LABEL = "bob.example";
const CAROL_LABEL = "carol.example";
const CAROL = "https://carol.example/#me";
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
function setup() {
  const pod = createDemoPod({ root: ROOT });
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
  };
  return new ChatClient(pod.fetch, ROOT, ME);
}
async function details(url: string, member = BOB_LABEL) {
  const view = await mount(h(ChatApp, { children: h(RoomView, { url }) }));
  await key(view.host.querySelector("main") as HTMLElement, "]");
  const pane = () => view.host.querySelector(".chat-details") as HTMLElement;
  await vi.waitFor(() => expect(pane().textContent).toContain(member));
  // Plain language: names (or a plain label), never a WebID.
  expect(pane().textContent).not.toContain("#me");
  expect(pane().textContent).not.toContain("https://");
  return { view, pane };
}
const buttons = (root: ParentNode, name: string) =>
  [...root.querySelectorAll("button")].filter((button) => button.textContent === name);
const dialog = () => document.querySelector('[role="alertdialog"]') as HTMLElement | null;

it("offers Remove only to the creator, for other people, in a named room", () => {
  const room = {
    url: `${ROOT}chat/rooms/a/`,
    name: "A",
    members: [ME, BOB],
    creator: ME,
    created: undefined,
    memberContainers: [],
    isDirect: false,
  };
  expect(canRemoveMember(room, ME, BOB)).toBe(true);
  expect(canRemoveMember(room, ME, ME)).toBe(false);
  expect(canRemoveMember(room, BOB, ME)).toBe(false);
  expect(canRemoveMember({ ...room, isDirect: true }, ME, BOB)).toBe(false);
  const { memberContainers: _, ...v1 } = room;
  expect(canRemoveMember(v1, ME, BOB)).toBe(false);
});

it("removes a member after confirmation, and keeps them listed when cancelled", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Team", members: [BOB, CAROL] });
  const { pane } = await details(room.url);
  // One Remove per other member; none for the creator.
  expect(buttons(pane(), "Remove")).toHaveLength(2);
  const bobItem = [...pane().querySelectorAll("li")].find((li) =>
    li.textContent?.includes(BOB_LABEL),
  );
  // A named member shows their name, with their host underneath to tell same names apart.
  const aliceItem = [...pane().querySelectorAll("li")].find(
    (li) => li.querySelector("strong")?.textContent === "Alice",
  );
  expect(
    [...(aliceItem?.querySelectorAll(".chat-member-host") ?? [])].map((node) => node.textContent),
  ).toEqual(["You", "alice.example"]);
  expect(bobItem?.querySelector(".chat-member-host")).toBeNull();
  // Each Remove button is named for its person, by name rather than address once known.
  const bobName = bobItem?.querySelector("strong")?.textContent;
  expect(buttons(bobItem as HTMLElement, "Remove")[0]?.getAttribute("aria-label")).toBe(
    `Remove ${bobName}`,
  );
  await click(buttons(bobItem as HTMLElement, "Remove")[0] as Element);
  expect(dialog()?.textContent).toContain("Messages and files they already shared stay");
  await click(buttons(dialog() as HTMLElement, "Cancel")[0] as Element);
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(pane().textContent).toContain(BOB_LABEL);
  await click(buttons(bobItem as HTMLElement, "Remove")[0] as Element);
  await click(buttons(dialog() as HTMLElement, "Remove")[0] as Element);
  await vi.waitFor(() => expect(pane().textContent).not.toContain(BOB_LABEL));
  expect(dialog()).toBeNull();
  expect(pane().textContent).toContain(CAROL_LABEL);
  expect((await client.room(room.url)).members).toEqual([ME, CAROL].sort());
});

it("keeps the room marked for an access check when removal can't be confirmed", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Team", members: [BOB] });
  const spy = vi
    .spyOn(ChatClient.prototype, "removeMembers")
    .mockRejectedValueOnce(new ChatModelError("access-unverified"))
    .mockRejectedValueOnce(new Error("offline"));
  const { view, pane } = await details(room.url);
  for (let attempt = 0; attempt < 2; attempt++) {
    await click(buttons(pane(), "Remove")[0] as Element);
    await click(buttons(dialog() as HTMLElement, "Remove")[0] as Element);
    await vi.waitFor(() => expect(dialog()).toBeNull());
  }
  expect(spy).toHaveBeenCalledTimes(2);
  // The unconfirmed removal leaves the Check access prompt in place, even after a later failure.
  await vi.waitFor(() =>
    expect(view.host.textContent).toContain("Couldn't confirm who has access to this room."),
  );
  await act(() => undefined);
});

it("keeps a late member removal notice out of another account", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Team", members: [BOB] });
  let active = true;
  mocks.session = { ...(mocks.session as ChatSession), active: () => active };
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error");
  const response = Promise.withResolvers<never>();
  const remove = vi
    .spyOn(ChatClient.prototype, "removeMembers")
    .mockReturnValueOnce(response.promise);
  const { pane } = await details(room.url);
  await click(buttons(pane(), "Remove")[0] as Element);
  await click(buttons(dialog() as HTMLElement, "Remove")[0] as Element);
  expect(remove).toHaveBeenCalledOnce();
  active = false;
  await act(() => response.reject({ status: 403 }));
  expect(error).not.toHaveBeenCalled();
});

it("says where to look when a folder's sharing still lets in someone removed", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Team", members: [BOB] });
  const failure = new ChatModelError("access-elsewhere");
  failure.openings = [{ folder: `${ROOT}chat/`, to: "people", people: [BOB] }];
  vi.spyOn(ChatClient.prototype, "removeMembers").mockRejectedValueOnce(failure);
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error");
  const { view, pane } = await details(room.url);
  await click(buttons(pane(), "Remove")[0] as Element);
  await click(buttons(dialog() as HTMLElement, "Remove")[0] as Element);
  await vi.waitFor(() =>
    expect(error).toHaveBeenCalledWith(
      "Removed from the member list, but they can still open this room: bob.example can open your Chat folder. Change that in Permissions.",
    ),
  );
  // The room's own access is as listed, so the room does not say that it couldn't be confirmed.
  expect(view.host.textContent).not.toContain("Couldn't confirm who has access to this room.");
});

it("deletes the reader's own attachment from the Files list after confirmation", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Team", members: [BOB] });
  const file = Object.assign(new Blob(["x"], { type: "text/plain" }), { name: "plan.pdf" });
  const mine = await client.attach(room.url, file);
  const { pane } = await details(room.url);
  await vi.waitFor(() => expect(pane().textContent).toContain("plan.pdf"));
  // The Files list shows the name as attached, and Delete is named for its file.
  expect(
    [...pane().querySelectorAll("a .chat-file-name")].map((name) => name.textContent),
  ).toContain("plan.pdf");
  expect(buttons(pane(), "Delete")[0]?.getAttribute("aria-label")).toBe("Delete plan.pdf");
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error");
  const failing = vi
    .spyOn(ChatClient.prototype, "deleteAttachment")
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce({ status: 403 });
  await click(buttons(pane(), "Delete")[0] as Element);
  expect(dialog()?.textContent).toContain("Delete plan.pdf?");
  expect(dialog()?.textContent).toContain("This can't be undone.");
  await click(buttons(dialog() as HTMLElement, "Delete")[0] as Element);
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(error).toHaveBeenCalledWith("Couldn't delete the file. Try again.");
  expect(pane().textContent).toContain("plan.pdf");
  await click(buttons(pane(), "Delete")[0] as Element);
  await click(buttons(dialog() as HTMLElement, "Delete")[0] as Element);
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(error).toHaveBeenLastCalledWith("You don't have access");
  expect(pane().textContent).toContain("plan.pdf");
  expect(await client.files(room.url)).toContain(mine);
  failing.mockRestore();
  await click(buttons(pane(), "Delete")[0] as Element);
  await click(buttons(dialog() as HTMLElement, "Delete")[0] as Element);
  await vi.waitFor(() => expect(pane().textContent).toContain("No files in this room."));
  expect(await client.files(room.url)).not.toContain(mine);
});

it("lets the creator delete a file a removed member shared, and nobody else's", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Team", members: [BOB, CAROL] });
  const pod = mocks.session as ChatSession;
  const file = (name: string) => Object.assign(new Blob(["x"], { type: "text/plain" }), { name });
  const bobs = await new ChatClient(pod.fetch, ROOT, BOB).attach(room.url, file("notes.txt"));
  await new ChatClient(pod.fetch, ROOT, CAROL).attach(room.url, file("plan.pdf"));
  await client.removeMembers(room.url, [BOB]);
  const { pane } = await details(room.url, CAROL_LABEL);
  await vi.waitFor(() => expect(pane().textContent).toContain("notes.txt"));
  // Carol is still a member: her file stays hers. Bob's can be moderated.
  expect(buttons(pane(), "Delete").map((button) => button.getAttribute("aria-label"))).toEqual([
    "Delete notes.txt",
  ]);
  await click(buttons(pane(), "Delete")[0] as Element);
  expect(dialog()?.textContent).toContain("Someone who has left this room shared this file.");
  await click(buttons(dialog() as HTMLElement, "Delete")[0] as Element);
  await vi.waitFor(() => expect(pane().textContent).not.toContain("notes.txt"));
  expect(await client.files(room.url)).not.toContain(bobs);
  expect(pane().textContent).toContain("plan.pdf");
});

it("shows a SolidOS chat read-only, with no composer, reactions or replies", async () => {
  setup();
  const pod = mocks.session as ChatSession;
  const chat = `${ROOT}public/chat/`;
  const turtle = { "content-type": "text/turtle" };
  const today = new Date().toISOString().slice(0, 10).replaceAll("-", "/");
  await pod.fetch(`${chat}index.ttl`, {
    method: "PUT",
    headers: turtle,
    body: `<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/elements/1.1/title> "Old chat"; <http://purl.org/dc/elements/1.1/author> <${ME}>.`,
  });
  await pod.fetch(`${chat}${today}/chat.ttl`, {
    method: "PUT",
    headers: turtle,
    body: `<../../../index.ttl#this> <http://www.w3.org/2005/01/wf/flow#message> <#Msg1>.
<#Msg1> <http://rdfs.org/sioc/ns#content> "From SolidOS"; <http://purl.org/dc/terms/created> "${new Date().toISOString()}"; <http://xmlns.com/foaf/0.1/maker> <${ME}>.`,
  });
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: chat }) }));
  await vi.waitFor(() => expect(view.host.textContent).toContain("From SolidOS"));
  expect(view.host.textContent).toContain("This chat was made in SolidOS.");
  expect(view.host.querySelector(".chat-members")?.getAttribute("aria-label")).toBe("1 member");
  expect(view.host.querySelector('textarea[placeholder="Write a message…"]')).toBeNull();
  expect(view.host.querySelector('button[aria-label="Add reaction"]')).toBeNull();
  await click(buttons(view.host, "Add to my chats")[0] as Element);
  await vi.waitFor(() => expect(buttons(view.host, "Add to my chats")).toHaveLength(0));
});

it("lists SolidOS chats from the type index in the sidebar, once, until added to my chats", async () => {
  setup();
  const pod = mocks.session as ChatSession;
  const turtle = { "content-type": "text/turtle" };
  const put = (url: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: turtle, body });
  const chat = (name: string) => `${ROOT}${name}/`;
  for (const name of ["old", "kept"])
    await put(
      `${chat(name)}index.ttl`,
      `<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/elements/1.1/title> "${name} chat".`,
    );
  await put(
    `${ROOT}profile`,
    `<#me> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${ROOT}settings/index.ttl>.`,
  );
  await put(
    `${ROOT}settings/index.ttl`,
    `<> a <http://www.w3.org/ns/solid/terms#TypeIndex>.
${["old", "kept"]
  .map(
    (name) =>
      `<#${name}> a <http://www.w3.org/ns/solid/terms#TypeRegistration>; <http://www.w3.org/ns/solid/terms#forClass> <http://www.w3.org/ns/pim/meeting#LongChat>; <http://www.w3.org/ns/solid/terms#instance> <${chat(name)}index.ttl#this>.`,
  )
  .join("\n")}`,
  );
  // One of them is already in the room list: it shows there, not twice.
  await new ChatClient(pod.fetch, ROOT, ME).join(chat("kept"));
  const view = await mount(h(ChatApp, { children: h("div") }));
  const section = () =>
    [...view.host.querySelectorAll(".chat-sidebar section")].find(
      (node) => node.querySelector("h2")?.textContent === "Made in SolidOS",
    );
  await vi.waitFor(() => expect(section()?.textContent).toContain("old chat"));
  expect(section()?.textContent).not.toContain("kept chat");
  expect(view.host.querySelector(".chat-sidebar")?.textContent).toContain("kept chat");
  expect(section()?.querySelector("a")?.getAttribute("href")).toMatch(/^\/chat\/r\//);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("lets a person join, send and edit in a SolidOS chat without being listed as its author", async () => {
  const client = setup();
  const pod = mocks.session as ChatSession;
  const room = `${ROOT}Orchard/`;
  await pod.fetch(`${room}index.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/elements/1.1/author> <${BOB}>.`,
  });
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: room }) }));
  await vi.waitFor(() => expect(buttons(view.host, "Add to my chats")).toHaveLength(1));
  await click(buttons(view.host, "Add to my chats")[0] as Element);
  await vi.waitFor(() => expect(view.host.querySelector("textarea")).not.toBeNull());
  expect(view.host.textContent).toContain("unsigned");
  const field = view.host.querySelector("textarea") as HTMLTextAreaElement;
  const fill = async (value: string) => {
    await act(() => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        value,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await key(field, "Enter");
  };
  await fill("Hello there");
  const first = async () => (await client.messages(room, { days: 1 })).messages[0];
  await vi.waitFor(async () => expect((await first())?.content).toBe("Hello there"));
  await vi.waitFor(() =>
    expect(view.host.querySelector('button[aria-label="Add reaction"]')).not.toBeNull(),
  );
  expect((await first())?.id).toContain("/chat.ttl#");
  await key(field, "ArrowUp");
  expect(field.value).toBe("Hello there");
  await fill("Edited here");
  await vi.waitFor(async () => expect((await first())?.content).toBe("Edited here"));
});

it("shows SolidOS visits and colours without offering membership changes", async () => {
  const client = setup();
  const pod = mocks.session as ChatSession;
  const url = `${ROOT}Orchard/`;
  await pod.fetch(`${url}index.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
      <#this> a <http://www.w3.org/ns/pim/meeting#LongChat>;
        <http://purl.org/dc/elements/1.1/author> <${ME}>;
        wf:participation <#alice>, <#bob>.
      <#alice> wf:participant <${ME}>.
      <#bob> wf:participant <${BOB}>; <http://www.w3.org/ns/ui#backgroundColor> "#cbc7d1".`,
  });
  await client.join(url);
  const { view, pane } = await details(url);
  expect(pane().textContent).toContain("Participants");
  expect(pane().textContent).toContain("Others may have access.");
  expect(pane().querySelectorAll(".chat-member-row")).toHaveLength(2);
  expect(pane().querySelector<HTMLElement>("[data-chat-colour]")?.style.backgroundColor).toBe(
    "rgb(203, 199, 209)",
  );
  expect(view.host.querySelector(".chat-members")?.getAttribute("aria-label")).toBe(
    "2 participants",
  );
  expect(pane().textContent).not.toContain("Remove");
  expect(view.host.querySelector('[aria-label="Add people"]')).toBeNull();
});
