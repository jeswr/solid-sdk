// AUTHORED-BY Claude Opus 5.5
// Real access requests in the shell: the share/403 sender, and the owner's tray source.
import { createRequire } from "node:module";
import type { AccessRequestEntry } from "@jeswr/pod-access/requests-solid";
import { listRequests, request } from "@jeswr/pod-access/requests-solid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
import {
  createAccessRequestSource,
  REQUESTS_HREF,
} from "../src/shell/notifications/request-source";
import { createAccessRequestSender } from "../src/shell/share/access-request";
import { MemorySharingAdapter } from "../src/shell/share/memory-adapter";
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
