// AUTHORED-BY Claude Opus 5.5
// Home's inbox listing: one inbox, listRequests, then share recognition for unreadable members.
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: vi.fn(), shares: vi.fn(), inbox: vi.fn() }));
vi.mock("@jeswr/pod-access/requests-solid", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listRequests: mocks.list,
  requestsInbox: mocks.inbox,
}));
vi.mock("@jeswr/suite-sdk/shared", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  shareNotificationUrls: mocks.shares,
}));

import type { AccessRequestEntry } from "@jeswr/pod-access/requests-solid";
import { listInboxRequests } from "../src/apps/home/lib/requests/listing";

const ROOT = "https://pod.test/";
const fetch = vi.fn<typeof globalThis.fetch>();
const options = { fetch, webId: `${ROOT}profile#me`, storage: ROOT };
const request: AccessRequestEntry = {
  id: `${ROOT}inbox/1.ttl`,
  status: "pending",
  requester: "https://coach.example/card#me",
  dataTypes: ["https://example.org/Activity"],
  modes: ["read"],
  modesByType: { "https://example.org/Activity": ["read"] },
};
const share: AccessRequestEntry = { id: `${ROOT}inbox/share.ttl`, status: "unreadable" };
const INBOX = `${ROOT}inbox/`;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inbox.mockResolvedValue(INBOX);
});

it("reads nothing more when every member is a request", async () => {
  mocks.list.mockResolvedValue([request]);
  expect(await listInboxRequests(options)).toEqual({ entries: [request], shares: new Set() });
  // 504-F12: the inbox is resolved once and handed to the listing.
  expect(mocks.inbox).toHaveBeenCalledWith(options);
  expect(mocks.list).toHaveBeenCalledWith({
    ...options,
    inbox: INBOX,
    onTruncated: expect.any(Function),
  });
  expect(mocks.shares).not.toHaveBeenCalled();
  // A supplied inbox is used as is; no inbox lists nothing.
  await listInboxRequests({ ...options, inbox: `${ROOT}other/` });
  expect(mocks.inbox).toHaveBeenCalledTimes(1);
  mocks.inbox.mockResolvedValueOnce(undefined);
  expect(await listInboxRequests(options)).toEqual({ entries: [], shares: new Set() });
  expect(mocks.list).toHaveBeenCalledTimes(2);
});

it("says when the inbox holds more than was read, however shares are recognised", async () => {
  mocks.list.mockImplementation(async (given: { onTruncated(a: number, b: number): void }) => {
    given.onTruncated(151, 100);
    return mocks.list.mock.calls.length > 1 ? [request, share] : [request];
  });
  const truncated = { listed: 151, read: 100 };
  expect(await listInboxRequests(options)).toMatchObject({ truncated });
  mocks.shares.mockResolvedValue(new Set([share.id]));
  expect(await listInboxRequests(options)).toMatchObject({ truncated });
  const read = { status: "ok", inbox: INBOX, notifications: [], truncated: false } as never;
  expect(await listInboxRequests(options, async () => read)).toMatchObject({ truncated });
});

// 504-F8: Shared with me's complete read of the same inbox already says which members are shares.
it("recognises shares from Shared with me's read of the same inbox, else reads them", async () => {
  const other: AccessRequestEntry = { id: `${ROOT}inbox/broken.ttl`, status: "unreadable" };
  mocks.list.mockResolvedValue([request, share, other]);
  mocks.shares.mockResolvedValue(new Set([share.id]));
  const announce = {
    url: share.id,
    type: "Announce",
    object: "https://bob.example/docs/plan.ttl",
    summary: "Shared with you as Editor",
  };
  const read = (extra: object = {}) =>
    vi.fn(async () => ({
      status: "ok" as const,
      inbox: INBOX,
      notifications: [announce, { url: other.id, type: "Note" }],
      truncated: false,
      limit: 100,
      ...extra,
    }));
  const complete = read();
  expect(await listInboxRequests(options, complete)).toEqual({
    entries: [request, share, other],
    shares: new Set([share.id]),
  });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(mocks.shares).not.toHaveBeenCalled();
  // A truncated read, another inbox, a failed or rejected read: the members are read again.
  for (const fallback of [
    read({ truncated: true }),
    read({ inbox: `${ROOT}elsewhere/` }),
    vi.fn(async () => ({ status: "failed" as const, reason: "network" as const })),
    vi.fn(async () => Promise.reject(new Error("offline"))),
  ])
    expect((await listInboxRequests(options, fallback)).shares).toEqual(new Set([share.id]));
  expect(mocks.shares).toHaveBeenCalledTimes(4);
  // An id that is not a URL is compared as written.
  mocks.list.mockResolvedValue([{ id: "odd", status: "unreadable" }]);
  expect((await listInboxRequests(options, complete)).shares).toEqual(new Set());
  // Nothing unreadable: Shared with me's read is never asked for.
  mocks.list.mockResolvedValue([request]);
  const unused = read();
  await listInboxRequests(options, unused);
  expect(unused).not.toHaveBeenCalled();
});

it("asks the share reader about unreadable members, with the inbox and signal when given", async () => {
  mocks.list.mockResolvedValue([request, share]);
  mocks.shares.mockResolvedValue(new Set([share.id]));
  const signal = new AbortController().signal;
  const inbox = INBOX;
  expect(await listInboxRequests({ ...options, inbox, signal })).toEqual({
    entries: [request, share],
    shares: new Set([share.id]),
  });
  expect(mocks.shares).toHaveBeenCalledWith([share.id], {
    fetch,
    webId: options.webId,
    storageUrl: ROOT,
    inbox,
    signal,
    recognise: expect.any(Function),
  });
  // An owner's answer to a request this account sent is a notification too, not a broken request.
  const { recognise } = mocks.shares.mock.calls[0]?.[1] ?? {};
  const answer = { url: share.id, object: "https://bob.example/inbox/r1" };
  expect(recognise({ ...answer, type: "Accept" })).toBe(true);
  expect(recognise({ ...answer, type: "Reject" })).toBe(true);
  expect(recognise({ ...answer, type: "Offer" })).toBe(false);
  // The public transport for a profile outside the storage is passed through.
  const publicFetch = vi.fn<typeof globalThis.fetch>();
  await listInboxRequests({ ...options, publicFetch });
  expect(mocks.shares).toHaveBeenLastCalledWith(
    [share.id],
    expect.objectContaining({ storageUrl: ROOT, publicFetch }),
  );
});

it("keeps every unreadable member counted when share recognition fails, unless aborted", async () => {
  mocks.list.mockResolvedValue([share]);
  mocks.shares.mockRejectedValue(new Error("offline"));
  expect(await listInboxRequests(options)).toEqual({ entries: [share], shares: new Set() });
  const controller = new AbortController();
  mocks.shares.mockImplementation(async () => {
    controller.abort();
    throw controller.signal.reason;
  });
  await expect(listInboxRequests({ ...options, signal: controller.signal })).rejects.toThrow();
});
