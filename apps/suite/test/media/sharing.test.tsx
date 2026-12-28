// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import {
  type MediaRecord,
  type SharedMediaTitle,
  serializeSharedMediaList,
} from "@jeswr/solid-media-log";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../../src/lib/session/pod-session";
import type { SharingAdapter } from "../../src/shell/share/types";
import { countedPod } from "../open-round-trips";
import { address } from "./address";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  status: "ready",
  sam: "https://sam.example/profile#me",
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const { address } = await import("./address");
  const useAddress = () =>
    useSyncExternalStore(
      address.subscribe,
      () => address.current,
      () => address.current,
    );
  return {
    usePathname: () => useAddress().split("?")[0],
    useSearchParams: () => new URLSearchParams(useAddress().split("?")[1]),
    useRouter: () => address,
  };
});
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  Toaster: () => null,
  toast: Object.assign(() => "", { error: mocks.error, success: mocks.success }),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: mocks.status, session: mocks.session }),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
  PodSessionGate: ({ children }: { children: (session: unknown) => ReactNode }) =>
    children(mocks.session),
}));
// The dialog has its own tests: here it only gives access, or doesn't.
vi.mock("@/shell/share", () => ({
  wacShareCapabilities: {},
  ShareDialog: ({
    adapter,
    url,
    suiteHref,
    notice,
    onOpenChange,
  }: {
    adapter: SharingAdapter;
    url: string;
    suiteHref: string;
    notice: ReactNode;
    onOpenChange: (open: boolean) => void;
  }) => (
    <div role="dialog" aria-label="Share" data-url={url} data-link={suiteHref}>
      {notice}
      <button
        type="button"
        onClick={async () => {
          await adapter.load(url, new AbortController().signal);
          await adapter.setPerson(url, mocks.sam, "viewer");
          onOpenChange(false);
        }}
      >
        Give Sam access
      </button>
      <button type="button" onClick={() => onOpenChange(false)}>
        Close
      </button>
    </div>
  ),
}));

import { MediaApp } from "../../src/apps/media/components/media-app";
import { ReceivedLists } from "../../src/apps/media/components/received-lists";
import { SharedList } from "../../src/apps/media/components/shared-list";
import { sharedHref } from "../../src/apps/media/lib/shared/address";
import { openedKey } from "../../src/apps/media/lib/shared/open";
import { MediaStore } from "../../src/apps/media/state/media-store";
import { useSharing } from "../../src/apps/media/state/use-sharing";

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const FRIEND = `https://friend.example/media/shared/${"a".repeat(32)}-${"b".repeat(20)}/`;
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  localStorage.clear();
  mocks.status = "ready";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function openList(refuse?: (url: string, method: string) => boolean) {
  const { pod, session } = await countedPod();
  const owner = session();
  mocks.session = refuse
    ? {
        ...owner,
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          refuse(String(input), init?.method ?? "GET")
            ? Promise.resolve(new Response(null, { status: 503 }))
            : owner.fetch(input, init),
      }
    : owner;
  address.current = "/media/lists";
  render(<MediaApp />);
  const link = await screen.findByRole("link", { name: /To watch with Bob/ }, { timeout: 15_000 });
  address.push(link.getAttribute("href") as string);
  await screen.findByRole("button", { name: "Share list" });
  const folders = async () =>
    new Set(
      [
        ...(await (await pod.fetch(`${session().storageUrl}media/shared/`)).text()).matchAll(
          /[0-9a-f]{32}-[0-9a-f]{20}/g,
        ),
      ].map(([name]) => name),
    ).size;
  return { pod, folders, storageUrl: session().storageUrl };
}
const dialog = () => screen.findByRole("dialog", { name: "Share" }, { timeout: 10_000 });

it("shares a list, shows who can open it and what they see, and stops", async () => {
  const { pod } = await openList();
  press("Share list");
  const share = await dialog();
  expect(share.textContent).toContain("Your ratings, reviews, dates, private notes");
  const folder = share.dataset.url as string;
  expect(share.dataset.link).toContain(sharedHref(folder));
  press("Give Sam access");
  const panel = await screen.findByRole("region", { name: "Sharing" });
  await waitFor(() => expect(panel.textContent).toContain("Shared with 1 person"));

  address.push(
    within(panel).getByRole("link", { name: "See what they see" }).getAttribute("href") as string,
  );
  await screen.findByText(/This is what the people/);
  expect(document.body.textContent).toContain("This is what the people you shared it with see.");
  expect(document.body.textContent).toContain("Before Lisbon.");
  expect(screen.queryByRole("button", { name: /Want to watch/ })).toBeNull();

  address.push("/media/lists");
  const card = await screen.findByRole("link", { name: /To watch with Bob/ });
  expect(card.closest("li")?.textContent).toContain("Shared");
  address.push(card.getAttribute("href") as string);
  fireEvent.click(await screen.findByRole("button", { name: "Stop sharing" }));
  const ask = await screen.findByRole("alertdialog");
  expect(ask.textContent).toContain("Stop sharing 'To watch with Bob'?");
  fireEvent.click(within(ask).getByRole("button", { name: "Stop sharing" }));
  await waitFor(() =>
    expect(mocks.success).toHaveBeenCalledWith("'To watch with Bob' is no longer shared"),
  );
  expect(screen.queryByRole("region", { name: "Sharing" })).toBeNull();
  expect((await pod.fetch(folder)).status).toBe(404);
}, 30_000);
it("leaves nothing in the pod when nobody was chosen", async () => {
  const { folders } = await openList();
  press("Share list");
  await dialog();
  expect(await folders()).toBe(1);
  press("Close");
  await waitFor(async () => expect(await folders()).toBe(0));
  expect(screen.queryByRole("region", { name: "Sharing" })).toBeNull();
}, 30_000);
it("asks before it deletes a list that others can open, and closes it to them", async () => {
  const { pod } = await openList();
  press("Share list");
  const folder = (await dialog()).dataset.url as string;
  press("Give Sam access");
  await screen.findByText(/Shared with 1 person/);
  press("Delete list");
  const ask = await screen.findByRole("alertdialog");
  expect((await pod.fetch(folder)).status).toBe(200);
  fireEvent.click(within(ask).getByRole("button", { name: /Delete/ }));
  await waitFor(async () => expect((await pod.fetch(folder)).status).toBe(404), {
    timeout: 10_000,
  });
  await waitFor(() => expect(address.current).toBe("/media/lists"), {
    timeout: 8_000,
  });
}, 30_000);

const titles: SharedMediaTitle[] = [
  { title: "Night Ferry", kind: "film", year: 2019, note: "The one with the storm" },
  { title: "Letters from the Moon", kind: "book", creator: "Ada Reyes" },
  { title: "Sealed", kind: "game", cover: "https://covers.example/sealed.jpg" },
];
const page = async (items = titles) =>
  new Response(
    await serializeSharedMediaList(`${FRIEND}list.ttl`, {
      title: "For you",
      description: "Start at the top.",
      items,
    }),
    { headers: { "content-type": "text/turtle" } },
  );
const signIn = (label: string) => <a href="/signin">{label}</a>;

it("shows a list to somebody without an account, and loads pictures only when asked", async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => page());
  vi.stubGlobal("fetch", fetch);
  mocks.status = "signed-out";
  address.current = sharedHref(FRIEND);
  render(<MediaApp />);
  await screen.findByRole("heading", { name: "For you" });
  expect(document.body.textContent).toContain("Start at the top.");
  expect(document.body.textContent).toContain("The one with the storm");
  expect(document.body.textContent).toContain("friend.example");
  expect(screen.getByRole("link", { name: "Sign in to keep titles" }).getAttribute("href")).toBe(
    `/signin?next=${encodeURIComponent(sharedHref(FRIEND))}`,
  );
  expect(screen.queryByRole("button", { name: /Night Ferry/ })).toBeNull();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([`${FRIEND}list.ttl`]);
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
  expect(document.body.textContent).toContain("Some covers are on covers.example.");
  press("Load the covers");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Load the covers" })).toBeNull());
});
it("asks again before opening pictures added to the list by someone else", async () => {
  let next = false;
  const pictures: string[] = [];
  const other = "https://second.example/unknown.jpg";
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === `${FRIEND}list.ttl`) return page(next ? [{ title: "New", cover: other }] : titles);
    pictures.push(url);
    return new Response(null, { status: 404 });
  });
  render(<SharedList folder={FRIEND} back={null} signIn={signIn} />);
  await screen.findByText("For you");
  press("Load the covers");
  await waitFor(() => expect(pictures).toContain("https://covers.example/sealed.jpg"));
  next = true;
  fireEvent(window, new Event("focus"));
  await screen.findByText("New");
  expect(pictures).not.toContain(other);
  expect(screen.getByText(/Some covers are on second.example/)).toBeTruthy();
  press("Load the covers");
  await waitFor(() => expect(pictures).toContain(other));
});

it("drops a refused list even when a second overlapping refresh only sees a connection failure", async () => {
  const refused = Promise.withResolvers<Response>();
  const failed = Promise.withResolvers<Response>();
  const read = vi
    .fn()
    .mockResolvedValueOnce(await page())
    .mockReturnValueOnce(refused.promise)
    .mockReturnValueOnce(failed.promise);
  vi.stubGlobal("fetch", read);
  render(<SharedList folder={FRIEND} back={null} signIn={signIn} />);
  await screen.findByText("For you");
  fireEvent(window, new Event("focus"));
  fireEvent(window, new Event("online"));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  await act(async () => {
    refused.resolve(new Response(null, { status: 403 }));
    await refused.promise;
    failed.reject(new TypeError("offline"));
    await failed.promise.catch(() => {});
  });
  await waitFor(() => expect(screen.queryByText("For you")).toBeNull());
  expect(screen.getByText("This list is private")).toBeTruthy();
});

it("keeps a successful new read when an older refusal arrives last", async () => {
  const refused = Promise.withResolvers<Response>();
  const read = vi
    .fn()
    .mockResolvedValueOnce(await page())
    .mockReturnValueOnce(refused.promise)
    .mockResolvedValueOnce(await page([{ title: "Seen again" }]));
  vi.stubGlobal("fetch", read);
  render(<SharedList folder={FRIEND} back={null} signIn={signIn} />);
  await screen.findByText("For you");
  fireEvent(window, new Event("focus"));
  fireEvent(window, new Event("online"));
  await screen.findByText("Seen again");
  await act(async () => {
    refused.resolve(new Response(null, { status: 403 }));
    await refused.promise;
  });
  expect(screen.getByText("Seen again")).toBeTruthy();
});

it("keeps opened lists separate when the same reader switches storage", async () => {
  const { session } = await countedPod();
  const first = session("solid");
  const read = async (input: RequestInfo | URL) =>
    String(input) === `${FRIEND}list.ttl` ? page() : new Response(null, { status: 404 });
  const reader = { ...first, fetch: read, publicFetch: read };
  const list = render(<SharedList session={reader} folder={FRIEND} back={null} />);
  await screen.findByText("For you");
  list.unmount();
  const received = render(<ReceivedLists session={reader} />);
  expect(screen.getByRole("link", { name: "For you" })).toBeTruthy();
  received.unmount();
  render(<ReceivedLists session={{ ...reader, storageUrl: "https://different.example/" }} />);
  expect(screen.queryByRole("link", { name: "For you" })).toBeNull();
});

it("never puts addresses on the reader's own pod into entries copied from another person", async () => {
  const { session } = await countedPod();
  const first = session("solid");
  const add = vi.fn(async () => {});
  const addAll = vi.fn(async () => {});
  const read = async (input: RequestInfo | URL) =>
    String(input) === `${FRIEND}list.ttl`
      ? page([{ title: "A book", cover: `${first.storageUrl}private.jpg` }, ...titles])
      : new Response(null, { status: 404 });
  const reader = { ...first, fetch: read, publicFetch: read };
  render(
    <SharedList
      session={reader}
      folder={FRIEND}
      back={null}
      shelf={{ records: [], ready: true, add, addAll }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Add all 4" }));
  expect(addAll).toHaveBeenCalledWith([
    expect.objectContaining({ title: "A book", cover: undefined }),
    ...titles.map((title) => expect.objectContaining({ title: title.title })),
  ]);
  press("Seen it: A book");
  await waitFor(() =>
    expect(add).toHaveBeenCalledWith(
      expect.objectContaining({ title: "A book", cover: undefined }),
      "finished",
    ),
  );
});

it("says why a list can't be opened", async () => {
  const answers: [Response | Error, RegExp][] = [
    [new Response("", { status: 403 }), /This list is private/],
    [new Response("", { status: 404 }), /no longer shared/],
    [
      new Response("<> a <https://schema.org/Recipe> .", {
        headers: { "content-type": "text/turtle" },
      }),
      /no longer shared/,
    ],
    [new TypeError("offline"), /Try again|Retry/],
  ];
  for (const [answer, text] of answers) {
    vi.stubGlobal("fetch", async () => {
      if (answer instanceof Error) throw answer;
      return answer.clone();
    });
    render(<SharedList folder={FRIEND} back={<a href="/media">Open Media</a>} signIn={signIn} />);
    await waitFor(() => expect(document.body.textContent).toMatch(text));
    cleanup();
  }
  for (const folder of ["https://127.0.0.1/media/shared/x/", "http://friend.example/x/"]) {
    render(<SharedList folder={folder} back={null} />);
    expect(document.body.textContent).toContain("This link can't be opened");
    cleanup();
  }
  mocks.status = "signed-out";
  address.current = "/media/shared";
  render(<MediaApp />);
  await screen.findByText("This link is incomplete");
});
it("keeps titles from a friend's list on the reader's own shelf", async () => {
  const { counted, session } = await countedPod();
  const before = session("solid");
  let status = 200;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === `${FRIEND}list.ttl`) return status === 200 ? page() : new Response("", { status });
    return url.startsWith(before.storageUrl)
      ? counted.fetch(input, init)
      : new Response("", { status: 404 });
  };
  mocks.session = { ...before, fetch, publicFetch: fetch } as PodSession;
  address.current = sharedHref(FRIEND);
  render(<MediaApp />);
  await screen.findByRole("heading", { name: "For you" }, { timeout: 15_000 });
  await waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem(openedKey(before.webId, before)) ?? "[]")[0],
    ).toMatchObject({
      url: FRIEND,
      name: "For you",
    }),
  );
  expect(localStorage.getItem(openedKey(before.webId))).toBeNull();
  const want = await screen.findByRole("button", { name: "Want to watch: Night Ferry" });
  await waitFor(() => expect(want).toHaveProperty("disabled", false), { timeout: 15_000 });
  fireEvent.click(want);
  await screen.findByRole("link", { name: /Night Ferry, on your shelf/ });
  press("Read it: Letters from the Moon");
  await screen.findByRole("link", { name: /Letters from the Moon, on your shelf/ });
  await waitFor(() =>
    expect(mocks.success).toHaveBeenCalledWith(
      "Added Letters from the Moon as finished",
      expect.anything(),
    ),
  );

  // It can be found again on the page with the reader's own lists, and taken off it.
  address.push("/media/lists");
  const received = await screen.findByRole("region", { name: "Shared with you" });
  expect(within(received).getByRole("link", { name: "For you" }).getAttribute("href")).toBe(
    sharedHref(FRIEND),
  );
  status = 404;
  address.push(sharedHref(FRIEND));
  await waitFor(() => expect(document.body.textContent).toMatch(/isn't here any more/));
  address.push("/media/lists");
  fireEvent.click(await screen.findByRole("button", { name: "Remove For you from here" }));
  expect(screen.queryByRole("region", { name: "Shared with you" })).toBeNull();
}, 30_000);
it("adds everything on a list at once, except what is on the shelf", async () => {
  const add = vi.fn(async () => {});
  const addAll = vi.fn(async () => {});
  vi.stubGlobal("fetch", vi.fn());
  const session = {
    mode: "solid",
    webId: "https://me.example/#me",
    storageUrl: "https://me.example/",
    fetch: async (url: string) =>
      url.endsWith("list.ttl") ? page() : new Response("", { status: 404 }),
  } as unknown as PodSession;
  render(
    <SharedList
      session={session}
      folder={FRIEND}
      back={null}
      shelf={{ records: [], ready: true, add, addAll }}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Add all 3" }));
  expect(addAll).toHaveBeenCalledWith(
    titles.map((title) => expect.objectContaining({ title: title.title })),
  );
  add.mockRejectedValueOnce(new Error("offline") as never);
  press("Played it: Sealed");
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Couldn't add Sealed. Try again."));
});

it.each([
  "saved",
  "failed",
])("keeps a late %s notice about a private title in the original session", async (outcome) => {
  const { counted, session } = await countedPod();
  const first = session("solid");
  const read: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === `${FRIEND}list.ttl`) return page();
    return url.startsWith(first.storageUrl)
      ? counted.fetch(input, init)
      : new Response(null, { status: 404 });
  };
  const saved = Promise.withResolvers<MediaRecord>();
  const save = vi.spyOn(MediaStore.prototype, "save").mockReturnValueOnce(saved.promise);
  try {
    mocks.session = { ...first, fetch: read, publicFetch: read };
    address.current = sharedHref(FRIEND);
    const view = render(<MediaApp />);
    const want = await screen.findByRole("button", { name: "Want to watch: Night Ferry" });
    await waitFor(() => expect(want).toHaveProperty("disabled", false), { timeout: 15_000 });
    fireEvent.click(want);
    expect(save).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => {
      if (outcome === "saved")
        saved.resolve({
          id: "new",
          url: null,
          etag: null,
          data: { title: "Night Ferry", kind: "film", status: "want" },
        });
      else saved.reject(new Error("offline"));
      await saved.promise.catch(() => undefined);
    });
    expect(mocks.success).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  } finally {
    save.mockRestore();
  }
}, 30000);

it("won't delete a list when the check for a shared copy fails", async () => {
  let blocked = false;
  await openList((url, method) => blocked && method === "GET" && url.endsWith("/media/shared/"));
  blocked = true;
  press("Delete list");
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("hasn't been deleted")),
  );
  expect(screen.getByRole("heading", { name: "To watch with Bob" })).toBeTruthy();
  blocked = false;
  press("Delete list");
  await waitFor(() => expect(address.current).toBe("/media/lists"));
});

it("keeps the owner's list if closing it fails, and keeps it private if deleting it then fails", async () => {
  let refusing: "nothing" | "copy" | "own" = "nothing";
  const { pod } = await openList(
    (url, method) =>
      method === "DELETE" &&
      ((refusing === "copy" && url.includes("/media/shared/")) ||
        (refusing === "own" && url.includes("/media/lists/"))),
  );
  press("Share list");
  const folder = (await dialog()).dataset.url as string;
  press("Give Sam access");
  await screen.findByText(/Shared with 1 person/);
  refusing = "copy";
  press("Delete list");
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
  );
  await screen.findByText(/copy for them couldn't be deleted/);
  expect(screen.getByRole("button", { name: "Share list" }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  press("Share list");
  expect(screen.queryByRole("dialog", { name: "Share" })).toBeNull();
  expect(screen.getByRole("heading", { name: "To watch with Bob" })).toBeTruthy();
  refusing = "own";
  press("Delete list");
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
  );
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith(
      expect.stringContaining("Couldn't delete To watch with Bob"),
    ),
  );
  expect((await pod.fetch(folder)).status).toBe(404);
  expect(screen.getByRole("heading", { name: "To watch with Bob" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Sharing" })).toBeNull();
  refusing = "nothing";
  press("Delete list");
  await waitFor(() => expect(address.current).toBe("/media/lists"));
}, 30000);

it("lets the owner retry a failed background check without reloading the page", async () => {
  let refused = true;
  await openList((url, method) => refused && method === "GET" && url.endsWith("/media/shared/"));
  fireEvent(window, new Event("focus"));
  const retry = await screen.findByRole(
    "button",
    { name: "Check sharing again" },
    { timeout: 5000 },
  );
  expect(screen.getByText(/Other people may still see an older copy/)).toBeTruthy();
  refused = false;
  fireEvent.click(retry);
  await waitFor(() =>
    expect(screen.queryByText(/Other people may still see an older copy/)).toBeNull(),
  );
  expect(screen.getByRole("heading", { name: "To watch with Bob" })).toBeTruthy();
});

it("doesn't pass anything on when focus comes back before the library is ready", async () => {
  const { session } = await countedPod();
  const { result } = renderHook(() => useSharing(session(), undefined));
  const follow = vi.spyOn(result.current.store, "follow");
  fireEvent(window, new Event("focus"));
  expect(follow).not.toHaveBeenCalled();
});

it("checks the last saved state once after changes settle, even after removing the last list", async () => {
  const { session } = await countedPod();
  const account = session();
  vi.useFakeTimers();
  try {
    const { result, rerender, unmount } = renderHook(() =>
      useSharing(account, { lists: [], records: [] }),
    );
    const follow = vi.spyOn(result.current.store, "follow").mockResolvedValue(true);
    await act(() => vi.advanceTimersByTimeAsync(600));
    rerender();
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(follow).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(follow).toHaveBeenCalledWith([], [], true);
    unmount();
    expect(follow).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("does not restore a shared list from an older response after a newer refusal", async () => {
  let answer!: (response: Response) => void;
  const slow = new Promise<Response>((resolve) => {
    answer = resolve;
  });
  const fetch = vi
    .fn()
    .mockReturnValueOnce(slow)
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  render(<SharedList folder={FRIEND} back={null} signIn={signIn} />);
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  fireEvent(window, new Event("focus"));
  await screen.findByText("This list is private");
  await act(async () => {
    answer(await page());
    await slow;
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  expect(screen.queryByText("For you")).toBeNull();
  expect(screen.getByText("This list is private")).toBeTruthy();
});
