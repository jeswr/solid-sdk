// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { afterEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  type ChatSearchResult,
  type Message,
  type Room,
} from "../src/apps/chat/lib/client";
import { SearchError } from "../src/apps/chat/lib/search";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { formatDateTime } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { AccountsContext } from "../src/shell/session/accounts-context";
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { shellTestAccounts } from "./shell-test-accounts";

const routing = vi.hoisted(() => ({ push: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => routing,
  useSearchParams: () => routing.params,
}));
vi.mock("../src/apps/chat/components/chat-app", () => ({
  PersonName: ({ webId }: { webId: string }) => webId || "Unknown author",
  ChatFailure: ({ retry }: { retry: () => void }) =>
    h(
      "div",
      { role: "alert" },
      "Couldn't search messages",
      h("button", { onClick: retry }, "Retry"),
    ),
}));

import { ChatSearchPage, ChatSearchRoute } from "../src/apps/chat/components/search";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const ROOM = `${ROOT}chat/rooms/garden/`;
const session: ChatSession = {
  mode: "demo",
  webId: ME,
  storageUrl: ROOT,
  displayName: "Alice",
  fetch: createDemoPod({ root: ROOT }).fetch,
  reset: async () => {},
};
const message: Message = {
  id: `${ROOM}2026/11/03.ttl#one`,
  author: ME,
  published: "2026-11-03T10:00:00Z",
  content: "<img src=x> garden plans",
  mediaType: "text/plain",
  updated: undefined,
  tombstone: false,
  deleted: false,
  edited: false,
  reactions: [],
};
const response: ChatSearchResult = {
  results: [
    {
      room: { url: ROOM, name: "Garden club", isDirect: false, members: [ME] },
      message,
      score: 1,
      snippet: { text: message.content, ranges: [[12, 18]] },
    },
  ],
  searchedRooms: 3,
  skipped: [],
  truncated: true,
  truncationReasons: ["days"],
  searchedDays: 30,
  droppedRecords: 0,
};
const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const axe = requireUi("axe-core") as {
  run: (node: Element, options: object) => Promise<{ violations: unknown[] }>;
};
async function accessible(host: Element) {
  expect(
    (
      await axe.run(host, {
        rules: {
          "color-contrast": { enabled: false },
          region: { enabled: false },
        },
      })
    ).violations,
  ).toEqual([]);
}
const tree = (query: string, room?: string) =>
  h(ChatProvider, { session, children: h(ChatSearchPage, { query, room }) });
afterEach(() => {
  vi.restoreAllMocks();
  routing.push.mockClear();
});

it.each([
  false,
  true,
])("owns the page's one h1, safe highlighted text, local time, counts and a native message link (shell: %s)", async (inShell) => {
  vi.spyOn(ChatClient.prototype, "search").mockResolvedValue(response);
  const view = await mount(
    h(AccountsContext, { value: inShell ? shellTestAccounts() : null }, tree("garden")),
  );
  expect([...view.host.querySelectorAll("h1")].map((el) => el.textContent)).toEqual([
    "Messages with “garden”",
  ]);
  expect(view.host.querySelector("mark")?.textContent).toBe("garden");
  expect(view.host.querySelector("img")).toBeNull();
  expect(view.host.querySelector(".chat-search-snippet")?.textContent).toBe(message.content);
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe(
    "1 message in 1 room. Searched the last 30 days; older history remains",
  );
  expect(view.host.querySelector("time")?.getAttribute("datetime")).toBe(message.published);
  expect(view.host.querySelector("time")?.textContent).toBe(
    formatDateTime(message.published as string),
  );
  expect(view.host.querySelector("li a")?.getAttribute("href")).toBe(
    `/chat/r/${encodeRef(ROOM)}?message=${encodeRef(message.id)}`,
  );
  // The header has the box to search in.
  expect(view.host.querySelector("input")).toBeNull();
  expect(view.host.textContent).toContain("from:name, in:room, on:YYYY-MM-DD or has:link");
  await accessible(view.host);
});
it("looks further back when asked, for that search only", async () => {
  const search = vi.spyOn(ChatClient.prototype, "search").mockResolvedValue(response);
  const older = (host: Element) =>
    [...host.querySelectorAll("button")].find((el) => el.textContent === "Search older messages");
  const view = await mount(tree("garden"));
  expect(search.mock.lastCall?.[1]).not.toHaveProperty("days");
  search.mockResolvedValue({ ...response, searchedDays: 366 });
  await click(older(view.host) as Element);
  expect(search).toHaveBeenLastCalledWith("garden", expect.objectContaining({ days: 366 }));
  const status = view.host.querySelector('[role="status"]');
  expect(status?.textContent).toContain("Searched the last 366 days; older history remains");
  // The button has gone: the reader is at what the search found instead of nowhere.
  expect(document.activeElement).toBe(status);
  expect(older(view.host)).toBeUndefined();
  search.mockResolvedValue(response);
  await view.render(tree("beans"));
  expect(search.mock.lastCall?.[1]).not.toHaveProperty("days");
  expect(older(view.host)).toBeDefined();
  // Everything there is was searched.
  search.mockResolvedValue({ ...response, truncationReasons: [] });
  await view.render(tree("peas"));
  expect(older(view.host)).toBeUndefined();
});
it("searches in one conversation, from its own box", async () => {
  const search = vi.spyOn(ChatClient.prototype, "search").mockResolvedValue(response);
  vi.spyOn(ChatClient.prototype, "joinedRooms").mockResolvedValue([
    {
      url: ROOM,
      name: "Garden club",
      isDirect: false,
      members: [ME],
      creator: ME,
      created: undefined,
      memberContainers: undefined,
    } as unknown as Room,
  ]);
  routing.params = new URLSearchParams({ in: encodeRef(ROOM) });
  const route = () => h(ChatProvider, { session, children: h(ChatSearchRoute) });
  const view = await mount(route());
  await act(async () => {});
  expect(view.host.querySelector("h1")?.textContent).toBe("Search in Garden club");
  const box = view.host.querySelector("input") as HTMLInputElement;
  expect(document.activeElement).toBe(box);
  expect(search).not.toHaveBeenCalled();
  await accessible(view.host);
  box.value = " garden ";
  await act(() =>
    box.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  const address = `/chat/search?${new URLSearchParams({ q: "garden", in: encodeRef(ROOM) })}`;
  expect(routing.push).toHaveBeenCalledWith(address);
  routing.params = new URLSearchParams({ q: "garden", in: encodeRef(ROOM) });
  await view.render(route());
  expect(search).toHaveBeenLastCalledWith(`garden in:"${ROOM}"`, expect.anything());
  expect(
    [...view.host.querySelectorAll(".chat-search-links a")].map((el) => el.getAttribute("href")),
  ).toEqual([`/chat/r/${encodeRef(ROOM)}`, "/chat/search?q=garden"]);
  routing.params = new URLSearchParams();
});
it("shows initial, loading, empty and skipped-room states with retry", async () => {
  const pending = deferred<ChatSearchResult>();
  const search = vi.spyOn(ChatClient.prototype, "search").mockReturnValueOnce(pending.promise);
  const view = await mount(tree(""));
  const status = view.host.querySelector('[role="status"]');
  expect(search).not.toHaveBeenCalled();
  expect(view.host.textContent).toContain("Search messages across your conversations");
  await accessible(view.host);
  await view.render(tree("missing"));
  expect(view.host.querySelector('[aria-label="Searching messages"]')).not.toBeNull();
  await accessible(view.host);
  await act(() =>
    pending.resolve({
      results: [],
      searchedRooms: 2,
      skipped: [{ url: ROOM, name: "Unavailable room", isDirect: false, members: [] }],
      truncated: false,
      truncationReasons: [],
      searchedDays: 30,
      droppedRecords: 0,
    }),
  );
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("0 messages in 0 rooms");
  expect(view.host.querySelector('[role="status"]')).toBe(status);
  expect(view.host.textContent).toContain("No messages found.");
  expect(view.host.textContent).toContain("Couldn't search 1 room: Unavailable room");
  await accessible(view.host);
  search.mockResolvedValue(response);
  await click(view.host.querySelector(".chat-search-skipped button") as Element);
  expect(view.host.querySelectorAll(".chat-search-results li")).toHaveLength(1);
});
it("shows typed search errors as Check your search and other errors with recovery", async () => {
  const search = vi.spyOn(ChatClient.prototype, "search");
  for (const code of [
    "INVALID_QUERY",
    "INVALID_TIME_ZONE",
    "INVALID_DATE",
    "EMPTY_QUERY",
    "UNTERMINATED_PHRASE",
  ] as const) {
    search.mockRejectedValue(new SearchError(code));
    const view = await mount(tree("bad query"));
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("Check your search");
    await accessible(view.host);
    await view.unmount();
  }
  search.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue(response);
  const view = await mount(tree("garden"));
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't search messages",
  );
  await click(view.host.querySelector('[role="alert"] button') as Element);
  expect(view.host.querySelectorAll(".chat-search-results li")).toHaveLength(1);
});
it("ignores stale responses after the query changes or becomes empty", async () => {
  const first = deferred<ChatSearchResult>();
  const second = deferred<ChatSearchResult>();
  const search = vi
    .spyOn(ChatClient.prototype, "search")
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const view = await mount(tree("first"));
  const firstSignal = search.mock.calls[0]?.[1].signal;
  expect(firstSignal?.aborted).toBe(false);
  await view.render(tree("second"));
  expect(firstSignal?.aborted).toBe(true);
  const secondSignal = search.mock.calls[1]?.[1].signal;
  await act(() => second.resolve({ ...response, results: [] }));
  await act(() => first.resolve(response));
  expect(view.host.querySelectorAll(".chat-search-results li")).toHaveLength(0);
  await view.render(tree(""));
  expect(secondSignal?.aborted).toBe(true);
  expect(view.host.textContent).toContain("Search messages across your conversations");
  expect(search).toHaveBeenCalledTimes(2);
});

it("reads q in the client route and retries a rejected browser time zone with UTC", async () => {
  routing.params.set("q", "garden");
  const search = vi
    .spyOn(ChatClient.prototype, "search")
    .mockRejectedValueOnce(new SearchError("INVALID_TIME_ZONE"))
    .mockResolvedValue(response);
  const view = await mount(h(ChatProvider, { session, children: h(ChatSearchRoute) }));
  expect(view.host.querySelector("h1")?.textContent).toBe("Messages with “garden”");
  expect(search).toHaveBeenCalledTimes(2);
  expect(search).toHaveBeenLastCalledWith("garden", expect.objectContaining({ timeZone: "UTC" }));
  expect(search.mock.calls[0]?.[1].signal).toBe(search.mock.calls[1]?.[1].signal);
  expect(view.host.querySelectorAll(".chat-search-results li")).toHaveLength(1);
  await view.unmount();
  expect(search.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  routing.params.delete("q");
});

it("describes each actual truncation reason and dropped records without inventing a date limit", async () => {
  const search = vi.spyOn(ChatClient.prototype, "search").mockResolvedValue({
    ...response,
    truncationReasons: ["rooms", "results"],
    searchedRooms: 50,
    droppedRecords: 2,
  });
  const view = await mount(tree("garden"));
  const status = view.host.querySelector('[role="status"]');
  expect(status?.textContent).toContain(
    "Searched 50 rooms; other rooms were outside the room limit",
  );
  expect(status?.textContent).toContain("Showing the first 200 results");
  expect(status?.textContent).toContain("Skipped 2 records");
  expect(status?.textContent).not.toContain("days");
  search.mockResolvedValue({ ...response, truncationReasons: ["days"], searchedDays: 7 });
  await view.render(tree("another"));
  expect(view.host.querySelector('[role="status"]')).toBe(status);
  expect(status?.textContent).toContain("Searched the last 7 days; older history remains");
  search.mockResolvedValue({
    ...response,
    results: [],
    truncationReasons: ["records"],
    droppedRecords: 1,
  });
  await view.render(tree("limited"));
  expect(status?.textContent).toContain("Some messages were outside the search record limit");
  expect(status?.textContent).not.toContain("first 200 results");
});

it("falls back to the room link when a result identifier cannot be encoded", async () => {
  vi.spyOn(ChatClient.prototype, "search").mockResolvedValue({
    ...response,
    results: response.results.map((result) => ({
      ...result,
      message: { ...message, id: "urn:uuid:1" },
    })),
  });
  const view = await mount(tree("garden"));
  expect(view.host.querySelector("li a")?.getAttribute("href")).toBe(`/chat/r/${encodeRef(ROOM)}`);
});

it("keeps server pages independent of search params for native static export", async () => {
  const [search, room, chat] = await Promise.all([
    readFile(new URL("../src/app/(suite)/chat/search/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/app/(suite)/chat/r/[ref]/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../src/apps/chat/components/chat-app.tsx", import.meta.url), "utf8"),
  ]);
  expect(search).not.toContain("searchParams");
  expect(search).toContain("<Suspense>");
  expect(search).toContain("<ChatSearchRoute />");
  expect(room).not.toContain("searchParams");
  // The room is drawn by Chat's own layout, from the address alone.
  expect(room).not.toContain("RoomPageRoute");
  expect(chat).toContain("<RoomPageRoute />");
});

it("names a direct message result after the other person, like the sidebar", async () => {
  const Bob = "https://bob.example/profile#me";
  const dm = { url: `${ROOT}chat/rooms/dm/`, name: "", isDirect: true, members: [ME, Bob] };
  vi.spyOn(ChatClient.prototype, "search").mockResolvedValue({
    ...response,
    results: [{ ...(response.results[0] as ChatSearchResult["results"][number]), room: dm }],
    skipped: [{ ...dm, url: `${ROOT}chat/rooms/dm2/` }],
  });
  const view = await mount(tree("garden"));
  // Who, where and when, on one line.
  expect(view.host.querySelector(".chat-search-result strong")?.textContent).toBe(ME);
  expect(view.host.querySelector(".chat-search-meta")?.textContent).toContain(`with ${Bob}`);
  expect(view.host.querySelector(".chat-search-skipped p")?.textContent).toContain(Bob);
  expect(view.host.textContent).not.toContain("Untitled");
});

it("links a reply to its thread rather than the main timeline", async () => {
  const reply = { ...message, inReplyTo: `${ROOM}2026/11/01.ttl#root` };
  vi.spyOn(ChatClient.prototype, "search").mockResolvedValue({
    ...response,
    results: [{ ...response.results[0], message: reply } as (typeof response.results)[number]],
  });
  const view = await mount(tree("garden"));
  expect(view.host.querySelector("li a")?.getAttribute("href")).toBe(
    `/chat/r/${encodeRef(ROOM)}/t/${encodeRef(message.id)}`,
  );
});
