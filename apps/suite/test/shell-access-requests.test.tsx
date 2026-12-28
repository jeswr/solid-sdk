// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Real access requests in the shell: the share/403 sender, and the owner's tray source.
import { createRequire } from "node:module";
import type { AccessRequestEntry } from "@jeswr/pod-access/requests-solid";
import { AccessRequestError, listRequests, request } from "@jeswr/pod-access/requests-solid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h } from "./drive-ui-dom";

// The notification links are the shell's, which navigate through the app router.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@jeswr/pod-access/requests-solid", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access/requests-solid")>()),
  listRequests: vi.fn(),
  request: vi.fn(),
}));

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, fireEvent, render, screen } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");

import { ForbiddenState } from "../src/shell/errors/states";
import { UNDATED } from "../src/shell/lib/notifications-model";
import { NotificationItem } from "../src/shell/notifications/notification-item";
import { createAccessRequestSource } from "../src/shell/notifications/request-source";
import { createAccessRequestSender } from "../src/shell/share/access-request";
import { AskForAccess } from "../src/shell/share/ask-for-access";
import { askedBefore, rememberAsked } from "../src/shell/share/asked-before";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
import { RequestAccess, type RequestAccessProps } from "../src/shell/share/request-access";
import type { RequestingSession } from "../src/shell/share/request-props";
import { REQUESTS_HREF } from "../src/shell/share/requests-on";
import { ShareDialog } from "../src/shell/share/share-dialog";
import type { ShareCapabilities, SharingState } from "../src/shell/share/types";
import { WacSharingAdapter } from "../src/shell/share/wac-adapter";

const webId = "https://reader.example/profile/card#me";
const owner = "https://pod.example/profile/card#me";
const url = "https://pod.example/docs/report.ttl";
const caps: ShareCapabilities = {
  publicLinks: false,
  authenticatedAgentGrants: false,
  grantExpiry: false,
  grantPurpose: false,
  notifyAgents: false,
  accessRequests: true,
  managerRole: false,
};
const forbidden: SharingState = {
  people: [{ webId: owner, name: "Owner", role: "owner" }],
  general: { mode: "restricted" },
  canManage: false,
  readOnly: "forbidden",
};

beforeEach(() => {
  vi.mocked(request).mockReset().mockResolvedValue({ inbox: "" });
  vi.mocked(listRequests).mockReset();
  for (const name of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "HTMLButtonElement",
    "SVGElement",
    "DocumentFragment",
  ] as const)
    vi.stubGlobal(name, window[name]);
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  );
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterEach(cleanup);

it("maps the requested role to modes and never asks for Manager", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const publicFetch = vi.fn<typeof globalThis.fetch>();
  const send = createAccessRequestSender({ fetch, webId, publicFetch });
  await send(url, { role: "viewer" });
  await send(url, { role: "commenter", message: "Please", purpose: "Review" });
  await send(url, { role: "editor" });
  const transport = { fetch, publicFetch };
  expect(vi.mocked(request).mock.calls).toEqual([
    [{ requester: webId, targets: [url], modes: ["read"] }, transport],
    [
      {
        requester: webId,
        targets: [url],
        modes: ["read", "append"],
        message: "Please",
        purpose: "Review",
      },
      transport,
    ],
    [{ requester: webId, targets: [url], modes: ["read", "write"] }, transport],
  ]);
  await expect(send(url, { role: "manager" })).rejects.toMatchObject({ code: "unsupported" });
  expect(request).toHaveBeenCalledTimes(3);
});

it("lets a WAC sharing adapter send requests with its own redirect-refusing session only", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async (input) =>
      new Response(
        null,
        String(input).endsWith("moved")
          ? { status: 302, headers: { location: "https://evil.example/" } }
          : {},
      ),
  );
  await new WacSharingAdapter({ fetch, webId }).requestAccess(url, { role: "viewer" });
  const [first] = vi.mocked(request).mock.calls;
  expect(first?.[0]).toEqual({ requester: webId, targets: [url], modes: ["read"] });
  expect(Object.keys(first?.[1] ?? {})).toEqual(["fetch"]);
  const session = first?.[1].fetch as typeof globalThis.fetch;
  // The sender gets the adapter's session, wrapped so a redirect is refused, never followed.
  expect(session).not.toBe(fetch);
  expect((await session(url)).status).toBe(200);
  expect(fetch).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ redirect: "manual" }),
  );
  await expect(session(`${url}moved`)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
  await new WacSharingAdapter({ webId }).requestAccess(url, { role: "editor" });
  const second = vi.mocked(request).mock.calls[1];
  expect(second?.[0]).toEqual({ requester: webId, targets: [url], modes: ["read", "write"] });
  expect(second?.[1].fetch).not.toBe(globalThis.fetch);
  expect(typeof second?.[1].fetch).toBe("function");
});

it("offers Request access on a forbidden route and sends the form", async () => {
  const adapter = new MemorySharingAdapter(forbidden, 0);
  render(h(ForbiddenState, { onSwitchAccount: vi.fn(), request: { url, adapter, caps } }));
  expect(screen.queryByRole("form", { name: "Request access" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Request access" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Message (optional)" }), {
    target: { value: "For the review" },
  });
  fireEvent.submit(screen.getByRole("form", { name: "Request access" }));
  await screen.findByText("Request sent to the owner");
  expect(adapter.requests).toEqual([{ url, role: "viewer", message: "For the review" }]);
});

it("explains how to ask the owner when requests aren't available", () => {
  const adapter = new MemorySharingAdapter(forbidden, 0);
  const copy = vi.fn();
  render(
    h(ForbiddenState, {
      onSwitchAccount: vi.fn(),
      request: { url, adapter, caps: { ...caps, accessRequests: false }, onCopyAccountId: copy },
    }),
  );
  expect(screen.queryByRole("button", { name: "Request access" })).toBeNull();
  expect(screen.getByText("Ask the owner to share this with you")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Copy my Account ID" }));
  expect(copy).toHaveBeenCalledOnce();
  cleanup();
  // Without a copy action only the advice is shown.
  render(
    h(ForbiddenState, {
      onSwitchAccount: vi.fn(),
      request: { url, adapter: {}, caps },
    }),
  );
  expect(screen.getByText("Ask the owner to share this with you")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Copy my Account ID" })).toBeNull();
});

it("keeps the callback form of ForbiddenState", () => {
  const onRequestAccess = vi.fn();
  render(h(ForbiddenState, { onSwitchAccount: vi.fn(), onRequestAccess }));
  fireEvent.click(screen.getByRole("button", { name: "Request access" }));
  expect(onRequestAccess).toHaveBeenCalledOnce();
});

it("offers Request access in a share dialog the user can't manage", async () => {
  const adapter = new MemorySharingAdapter(forbidden, 0);
  render(
    h(ShareDialog, {
      open: true,
      onOpenChange: vi.fn(),
      adapter,
      caps,
      url,
      name: "Report",
      kind: "file",
      suiteHref: "https://suite.example/drive/p/report",
    }),
  );
  await screen.findByText("You can't change who has access to this");
  fireEvent.submit(await screen.findByRole("form", { name: "Request access" }));
  await screen.findByText("Request sent to the owner");
  expect(adapter.requests).toEqual([{ url, role: "viewer" }]);
});

const entry = (fields: Partial<AccessRequestEntry> = {}): AccessRequestEntry =>
  ({
    id: "https://pod.example/inbox/r1.ttl",
    status: "pending",
    requester: webId,
    dataTypes: [url],
    modes: ["read"],
    modesByType: { [url]: ["read"] },
    ...fields,
  }) as AccessRequestEntry;

it("lists the owner's pending requests for review at /permissions/requests", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.mocked(listRequests).mockResolvedValue([
    entry({ requesterName: "Rowan", purpose: "Plan the review", created: "2026-12-01T09:00:00Z" }),
    entry({ id: "https://pod.example/inbox/r2.ttl" }),
    entry({ id: "https://pod.example/inbox/r3.ttl", status: "denied" }),
    { id: "https://pod.example/inbox/note.ttl", status: "unreadable" },
  ]);
  const source = createAccessRequestSource({
    webId: owner,
    storageUrl: "https://pod.example/",
    fetch,
  });
  expect(source.optional).toBe(true);
  expect(source.retryOnTimeout).toBe(true);
  const signal = new AbortController().signal;
  expect(await source.list(signal)).toEqual([
    {
      id: "https://pod.example/inbox/r1.ttl",
      kind: "access-request",
      title: "Rowan requested access",
      body: `From ${webId} · Plan the review`,
      href: `${REQUESTS_HREF}?request=${encodeURIComponent("https://pod.example/inbox/r1.ttl")}`,
      createdAt: new Date("2026-12-01T09:00:00Z"),
      read: false,
      actor: { name: "Rowan", webId },
    },
    {
      id: "https://pod.example/inbox/r2.ttl",
      kind: "access-request",
      title: "reader.example requested access",
      body: `From ${webId}`,
      href: `${REQUESTS_HREF}?request=${encodeURIComponent("https://pod.example/inbox/r2.ttl")}`,
      createdAt: new Date(UNDATED),
      read: false,
      actor: { name: "reader.example", webId },
    },
  ]);
  expect(listRequests).toHaveBeenCalledWith({
    fetch,
    webId: owner,
    storage: "https://pod.example/",
    signal,
    limit: 100,
    onTruncated: expect.any(Function),
  });
  const publicFetch = vi.fn<typeof globalThis.fetch>();
  await createAccessRequestSource({
    webId: owner,
    storageUrl: "https://pod.example/",
    fetch,
    publicFetch,
  }).list(signal);
  expect(vi.mocked(listRequests).mock.calls[1]?.[0]).toMatchObject({ publicFetch });
  const aborted = new AbortController();
  aborted.abort();
  await expect(source.list(aborted.signal)).rejects.toThrow();
  // Someone blocked in Chat isn't in the tray; their request stays on the review page.
  const list = (blocked: (webId: string) => boolean) =>
    createAccessRequestSource({
      webId: owner,
      storageUrl: "https://pod.example/",
      fetch,
      blocked: async () => blocked,
    }).list(signal);
  expect(await list((person) => person === webId)).toEqual([]);
  expect(await list(() => false)).toHaveLength(2);
});

it("says when an inbox holds more than was read, and reads more up to a point", async () => {
  vi.mocked(listRequests).mockImplementation(async ({ limit = 0, onTruncated }) => {
    if (limit < 1510) onTruncated?.(1510, limit);
    return [];
  });
  const source = createAccessRequestSource({
    webId: owner,
    storageUrl: "https://pod.example/",
    fetch: vi.fn(),
  });
  const { signal } = new AbortController();
  expect(source.older?.()).toBeUndefined();
  await source.list(signal);
  expect(source.older?.()).toEqual({ more: true, overflowing: false });
  for (let page = 0; page < 4; page += 1) source.showOlder?.();
  await source.list(signal);
  expect(vi.mocked(listRequests).mock.lastCall?.[0].limit).toBe(300);
  expect(source.older?.()).toEqual({ more: false, overflowing: true });
  vi.mocked(listRequests).mockResolvedValue([]);
  await source.list(signal);
  expect(source.older?.()).toBeUndefined();
});

it("says who would like to do what with which file, by the owner's own name for it", async () => {
  const files = [
    "https://pod.example/files/Report.pdf",
    "https://pod.example/files/",
    "https://pod.example/files/broken.pdf",
  ];
  vi.mocked(listRequests).mockResolvedValue(
    files.map((file, index) =>
      entry({
        id: `https://pod.example/inbox/f${index}.ttl`,
        requesterName: "Rowan",
        dataTypes: [file],
        resources: [file],
        modesByType: { [file]: index ? ["read"] : ["read", "write"] },
        // What the request calls the file is never shown as its name.
        purpose: index ? undefined : "Open Budget 2027",
      } as Partial<AccessRequestEntry>),
    ),
  );
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    if (String(input).includes("broken")) throw new Error("offline");
    return new Response(null);
  });
  const items = await createAccessRequestSource({
    webId: owner,
    storageUrl: "https://pod.example/",
    fetch,
  }).list(new AbortController().signal);
  expect(items.map(({ title }) => title)).toEqual([
    "Rowan would like to edit Report.pdf",
    "Rowan would like to view files",
    "Rowan would like to view a file",
  ]);
});

// It used to say only "would like to view Report.pdf", leaving out the contacts beside it.
it("names no single file when a request asks for something else as well", async () => {
  const file = "https://pod.example/files/Report.pdf";
  const contacts = "http://www.w3.org/2006/vcard/ns#Individual";
  vi.mocked(listRequests).mockResolvedValue([
    entry({
      requesterName: "Rowan",
      dataTypes: [file, contacts],
      resources: [file],
      modesByType: { [file]: ["read"], [contacts]: ["read"] },
    } as Partial<AccessRequestEntry>),
  ]);
  const [item] = await createAccessRequestSource({
    webId: owner,
    storageUrl: "https://pod.example/",
    fetch: vi.fn(async () => new Response(null)),
  }).list(new AbortController().signal);
  expect(item?.title).toBe("Rowan requested access");
});

describe("asking from a page that can't be opened", () => {
  const page = "/docs/d/abc";
  const adapterOf = (send = vi.fn(async () => {})) => ({ requestAccess: send });
  const show = (props: Partial<RequestAccessProps> = {}) =>
    render(h(RequestAccess, { url, adapter: adapterOf(), caps, webId, ...props }));
  const submit = () => fireEvent.submit(screen.getByRole("form", { name: "Request access" }));
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", page);
  });

  it("says where the answer will arrive, and remembers the page it was asked from", async () => {
    show({ canBeTold: async () => true });
    expect(screen.getByText(/will see your name, your Account ID and your message/)).toBeTruthy();
    submit();
    await screen.findByText("Request sent to the owner");
    await screen.findByText("Their answer will appear in your notifications.");
    expect(askedBefore(webId)).toEqual([{ url, page, at: expect.any(Number) }]);
  });

  it.each([
    ["can't be reached", async () => false],
    ["couldn't be set up", async () => Promise.reject(new Error("offline"))],
  ])("still sends when an answer %s, and says to look again", async (_case, canBeTold) => {
    show({ canBeTold });
    submit();
    await screen.findByText("Open this link again later to see whether you can open it.");
  });

  // Asking used to make an inbox anyone can add to, without saying so.
  it("offers notices when an answer can't arrive, and says so once they are on", async () => {
    const offerNotices = (onReady: () => void) => h("button", { onClick: onReady }, "Turn on");
    show({ canBeTold: async () => false, offerNotices });
    submit();
    fireEvent.click(await screen.findByRole("button", { name: "Turn on" }));
    await screen.findByText("Their answer will appear in your notifications.");
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
  });

  it("says that you asked already, and lets you ask again", async () => {
    rememberAsked(webId, { url, page, at: Date.parse("2026-12-20T12:00:00Z") });
    show();
    expect(screen.getByRole("status").textContent).toMatch(
      /You asked the owner for access on .*20/,
    );
    expect(screen.queryByRole("form")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    submit();
    await screen.findByText("Request sent to the owner");
    cleanup();
    // Another account on this device hasn't asked.
    show({ webId: owner });
    expect(screen.getByRole("form")).toBeTruthy();
  });

  it.each([
    ["no-inbox", "The owner can't receive requests here."],
    ["forbidden", "The owner isn't accepting requests."],
  ] as const)("offers another way when no request can reach the owner (%s)", async (code, copy) => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", Object.assign(navigator, { clipboard: { writeText } }));
    const failing = vi.fn(async () => Promise.reject(new AccessRequestError(code, "internal")));
    show({ adapter: adapterOf(failing) });
    submit();
    expect((await screen.findByRole("alert")).textContent).toContain(copy);
    expect(document.body.textContent).not.toContain("internal");
    fireEvent.click(screen.getByRole("button", { name: "Copy my Account ID" }));
    await screen.findByText("Account ID copied");
    expect(writeText).toHaveBeenCalledWith(webId);
    expect(askedBefore(webId)).toEqual([]);
  });

  it("keeps the form after any other failure, and asks only to view where that is all there is", async () => {
    const send = vi.fn(async () => Promise.reject(new Error("offline")));
    show({ adapter: adapterOf(send), viewOnly: true });
    expect(screen.queryByText("Access wanted")).toBeNull();
    submit();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Couldn't send your request. Try again.",
    );
    expect(send).toHaveBeenCalledWith(url, { role: "viewer" });
    expect(screen.getByRole("button", { name: "Request access" })).toBeTruthy();
  });

  it("offers nothing in the demo, signed out or switched off", async () => {
    // Loaded here: at the top it would load the dialogs before there is a window.
    const { CapabilityProvider } = await import("@jeswr/suite-ui/sync");
    const session = { mode: "solid", webId, fetch: vi.fn() } as unknown as RequestingSession;
    const ask = (props: Parameters<typeof AskForAccess>[0], accessRequests?: boolean) => {
      cleanup();
      return render(
        h(
          CapabilityProvider,
          { capabilities: accessRequests === undefined ? {} : { accessRequests } } as never,
          h(AskForAccess, props),
        ),
      ).container.innerHTML;
    };
    expect(ask({ session, url })).toContain("Request access");
    expect(ask({ session, url }, false)).toBe("");
    expect(ask({ session: undefined, url })).toBe("");
    expect(ask({ session: { ...session, mode: "demo" }, url })).toBe("");
  });
});

it("routes a real request to review instead of deciding inline", () => {
  render(
    h(
      "ul",
      null,
      h(NotificationItem, {
        item: {
          id: "r1",
          kind: "access-request",
          title: "Rowan requested access",
          href: `${REQUESTS_HREF}?request=r1`,
          createdAt: new Date(),
          read: false,
        },
        onMarkRead: vi.fn(async () => {}),
        onDismiss: vi.fn(),
        onDecide: vi.fn(async () => {}),
      }),
    ),
  );
  const link = screen.getByRole("link", { name: /Review request/ });
  expect(link.getAttribute("href")).toBe(`${REQUESTS_HREF}?request=r1`);
  expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
});
