// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  anonymousFetch,
  MAX_PHOTO_BYTES,
  photoReach,
  readPhoto,
} from "../src/apps/chat/lib/client/photo";
import { ChatProvider, type ChatSession, useChat } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));

import { ChatAvatar } from "../src/apps/chat/components/avatar";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile/card#me`;
const BOB = "https://bob.example.org/profile/card#me";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const VCARD = "http://www.w3.org/2006/vcard/ns#hasPhoto";
const FOAF = "http://xmlns.com/foaf/0.1/";
const profile = (who: string, photo: string, predicate = VCARD) =>
  new Response(`<${who}> <${FOAF}name> "Bob"; <${predicate}> <${photo}>.`, {
    headers: { "content-type": "text/turtle" },
  });
const picture = (type = "image/png") => new Response(PNG, { headers: { "content-type": type } });
const never = new AbortController().signal;

let answers: Record<string, () => Response>;
const web = vi.fn<typeof globalThis.fetch>(async (input) => {
  const answer = answers[String(input).split("#")[0] as string];
  return answer ? answer() : new Response(null, { status: 404 });
});
const asked = () => web.mock.calls.map(([url]) => String(url));
let pod: ReturnType<typeof createDemoPod>;
let client: ChatClient;
beforeEach(() => {
  web.mockClear();
  pod = createDemoPod({ root: ROOT });
  client = new ChatClient(pod.fetch, ROOT, ME, web, "Alice");
});
afterEach(() => vi.restoreAllMocks());

describe("whose picture is read, and from where", () => {
  const photo = "https://bob.example.org/profile/me.png";
  it("reads the one their profile gives, as a stranger, from the profile's own host", async () => {
    answers = {
      "https://bob.example.org/profile/card": () => profile(BOB, photo),
      [photo]: picture,
    };
    // Nobody is asked for a profile just to show a picture.
    expect(await client.photo(BOB, never)).toBeUndefined();
    expect(asked()).toEqual([]);
    await client.profile(BOB);
    const blob = await client.photo(BOB, never);
    expect(blob?.type).toBe("image/png");
    expect(web.mock.calls.at(-1)?.[1]).toMatchObject({
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  });
  it("takes foaf:img where there is no vCard picture, and none where the profile has none", async () => {
    answers = {
      "https://bob.example.org/profile/card": () => profile(BOB, photo, `${FOAF}img`),
      [photo]: picture,
    };
    await client.profile(BOB);
    expect(await client.photo(BOB, never)).toBeDefined();
    answers = {
      "https://carol.example/card": () => profile("https://carol.example/card#me", "x:y"),
    };
    await client.profile("https://carol.example/card#me");
    expect(await client.photo("https://carol.example/card#me", never)).toBeUndefined();
  });
  it("asks another host only for a contact, who else could see when you look", async () => {
    const tracker = "https://pictures.example.net/bob.png";
    answers = {
      "https://bob.example.org/profile/card": () => profile(BOB, tracker),
      [tracker]: picture,
    };
    await client.profile(BOB);
    expect(await client.photo(BOB, never)).toBeUndefined();
    client.inContacts = () => Promise.reject(new Error("unreadable"));
    expect(await client.photo(BOB, never)).toBeUndefined();
    client.inContacts = async () => false;
    expect(await client.photo(BOB, never)).toBeUndefined();
    expect(asked()).not.toContain(tracker);
    client.inContacts = async (webId) => webId === BOB;
    expect(await client.photo(BOB, never)).toBeDefined();
  });
  it("never asks a private address, whoever names it", async () => {
    const inside = "http://192.168.0.1/admin.png";
    answers = { "https://bob.example.org/profile/card": () => profile(BOB, inside) };
    await client.profile(BOB);
    client.inContacts = async () => true;
    expect(await client.photo(BOB, never)).toBeUndefined();
    expect(asked()).not.toContain(inside);
    expect(photoReach(BOB, "https://bob.example.org/a.png")).toBe("same");
    expect(photoReach(BOB, "https://else.example/a.png")).toBe("elsewhere");
  });
  it("reads one's own from the pod with the session, or from where one put it", async () => {
    const put = (url: string, type: string, body: BodyInit) =>
      pod.fetch(url, { method: "PUT", headers: { "content-type": type }, body });
    await put(`${ROOT}profile/me.png`, "image/png", PNG);
    await put(
      `${ROOT}profile/card`,
      "text/turtle",
      await profile(ME, `${ROOT}profile/me.png`).text(),
    );
    expect(await client.photo(ME, never)).toBeDefined();
    expect(asked()).toEqual([]);
    const elsewhere = "https://pictures.example.net/alice.png";
    const profileUrl = "https://id.example.net/alice";
    answers = { [profileUrl]: () => profile(`${profileUrl}#me`, elsewhere), [elsewhere]: picture };
    const other = new ChatClient(pod.fetch, ROOT, `${profileUrl}#me`, web);
    expect(await other.photo(`${profileUrl}#me`, never)).toBeDefined();
  });
});

describe("a picture's bytes", () => {
  const read = (response: Response) => readPhoto(async () => response, "https://a.example/", never);
  it("are typed by what they are, so a page is never shown", async () => {
    expect((await read(picture("text/html")))?.type).toBe("image/png");
    expect(await read(new Response("<svg/>", { headers: { "content-type": "image/png" } }))).toBe(
      undefined,
    );
  });
  it("are left when there are too many, or the server says no", async () => {
    expect(await read(new Response(new Uint8Array(MAX_PHOTO_BYTES + 1)))).toBeUndefined();
    expect(await read(new Response("x", { status: 403 }))).toBeUndefined();
    expect(await read(new Response(null, { status: 404 }))).toBeUndefined();
    const stuck = new ReadableStream({ cancel: () => Promise.reject(new Error("gone")) });
    expect(await read(new Response(stuck, { status: 500 }))).toBeUndefined();
  });
  it("are not followed to another address", async () => {
    const moved = async () => Response.redirect("https://else.example/", 302);
    await expect(anonymousFetch(moved)("https://a.example/")).rejects.toThrow();
  });
});

const session = (): ChatSession =>
  ({
    mode: "extension",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    publicFetch: web,
  }) as unknown as ChatSession;
let chat: ReturnType<typeof useChat>;
function Rows({ count }: { count: number }) {
  chat = useChat();
  return Array.from({ length: count }, (_, index) =>
    h(ChatAvatar, { key: index, id: BOB, name: "Bob Ray" }),
  );
}
it("shows one person's picture in many rows for one read, and initials without it", async () => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:bob");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const photo = "https://bob.example.org/profile/me.png";
  answers = { "https://bob.example.org/profile/card": () => profile(BOB, photo), [photo]: picture };
  const all = session();
  const node = (count: number) => h(ChatProvider, { session: all, children: h(Rows, { count }) });
  const view = await mount(node(50));
  // Not asked for yet: initials, and no request made for a picture's sake.
  expect(view.host.textContent).toContain("BR");
  expect(asked()).toEqual([]);
  await act(async () => void (await chat.client.profile(BOB)));
  await view.render(node(50));
  await vi.waitFor(() => expect(view.host.querySelectorAll("img")).toHaveLength(50));
  expect(view.host.textContent).toBe("");
  expect(asked().filter((url) => url === photo)).toHaveLength(1);
  // It turned out not to be a picture after all.
  await act(() => void view.host.querySelector("img")?.dispatchEvent(new Event("error")));
  expect(view.host.textContent).toBe("BR");
  await view.render(node(0));
  await view.render(node(3));
  expect(asked().filter((url) => url === photo)).toHaveLength(1);
  // Blocked, they are initials again.
  expect(view.host.querySelectorAll("img")).toHaveLength(3);
  await act(async () => void (await chat.blocked.set(BOB, true)));
  expect(chat.blocked.ids.has(BOB)).toBe(true);
  expect(view.host.querySelector("img")).toBeNull();
  await view.unmount();
  expect(revoke).toHaveBeenCalledWith("blob:bob");
});
it("asks once for a picture that isn't there", async () => {
  const photo = "https://bob.example.org/profile/me.png";
  answers = { "https://bob.example.org/profile/card": () => profile(BOB, photo) };
  const all = session();
  const node = (count: number) => h(ChatProvider, { session: all, children: h(Rows, { count }) });
  const view = await mount(node(0));
  await act(async () => void (await chat.client.profile(BOB)));
  for (const count of [2, 0, 2, 0, 2]) await view.render(node(count));
  await vi.waitFor(() => expect(asked()).toContain(photo));
  await view.render(node(0));
  await view.render(node(2));
  expect(asked().filter((url) => url === photo)).toHaveLength(1);
  expect(view.host.textContent).toBe("BRBR");
});
