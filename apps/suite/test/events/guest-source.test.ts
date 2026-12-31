// AUTHORED-BY GPT-6.3 Astra
import { hostingPaths, readHostedInvitation, verifyHostedOwner } from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { HOST_ROOT } from "../../src/apps/events/demo/dates";
import { guestSource } from "../../src/apps/events/state/guest-source";
import { PEOPLE } from "../../src/lib/demo-pod/story/facts";
import type { PodSession } from "../../src/lib/session/pod-session";

vi.mock("@jeswr/solid-events", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-events")>()),
  readHostedInvitation: vi.fn(),
  verifyHostedOwner: vi.fn(),
}));
const storageUrl = "https://guest.example/",
  webId = `${storageUrl}profile/card#me`,
  owner = "https://host.example/profile/card#me";
const eventId = "c".repeat(32),
  storageRoot = "https://host.example/";
const paths = hostingPaths(storageRoot, eventId);
const { eventUrl } = paths;
const proof = { eventUrl, eventId, storageRoot, owner };
const grantResource = vi.fn(),
  revoke = vi.fn(),
  fetch = vi.fn(),
  publicFetch = vi.fn();
const session = {
  webId,
  storageUrl,
  mode: "solid",
  grantResource,
  fetch,
  publicFetch,
} as unknown as PodSession;
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(verifyHostedOwner).mockResolvedValue(proof);
  grantResource.mockResolvedValue({ revoke });
});
it("a URL for a request, briefing or aliased guest invitation never reaches either pod or account consent", async () => {
  const { brief, request } = paths.assignment("d".repeat(32));
  const urls = [
    brief,
    request,
    `${eventUrl}#it`,
    eventUrl.replace("/events/", "/events/../events/"),
  ];
  for (const url of urls) {
    const source = guestSource(session, url, fetch);
    await expect(source?.read()).rejects.toMatchObject({
      message: expect.stringContaining("check"),
    });
    await expect(source?.open()).rejects.toThrow();
  }
  expect(verifyHostedOwner).not.toHaveBeenCalled();
  expect(readHostedInvitation).not.toHaveBeenCalled();
  expect(grantResource).not.toHaveBeenCalled();
  expect(guestSource(session, `${storageRoot}events/1/index.ttl`, fetch)).toBeUndefined();
});
it("requires a verified host before using credentials, releases both page grants on exit and rechecks the owner before every reply", async () => {
  const source = guestSource(session, eventUrl, fetch);
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce(undefined);
  await expect(source?.read()).rejects.toThrow();
  await expect(source?.open()).rejects.toThrow();
  expect(grantResource).not.toHaveBeenCalled();
  await expect(source?.read()).rejects.toMatchObject({ status: 403 });
  expect(vi.mocked(verifyHostedOwner).mock.calls[0]?.[1]).not.toBe(fetch);
  expect(grantResource).not.toHaveBeenCalled();
  expect(readHostedInvitation).not.toHaveBeenCalled();
  await source?.open();
  expect(grantResource.mock.calls).toEqual([[eventUrl], [paths.replies]]);
  expect(readHostedInvitation).toHaveBeenCalledWith(fetch, eventUrl, owner);
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce({ ...proof, owner: webId });
  await expect(source?.read()).rejects.toThrow();
  expect(readHostedInvitation).toHaveBeenCalledTimes(1);
  source?.release();
  expect(revoke).toHaveBeenCalledTimes(2);
});
it("releases partial consent on failure, a stale click or account change and never opens another origin", async () => {
  const source = guestSource(session, eventUrl, fetch);
  await expect(source?.read()).rejects.toMatchObject({ status: 403 });
  grantResource.mockRejectedValueOnce(Error("denied"));
  await expect(source?.open()).rejects.toThrow();
  expect(revoke).toHaveBeenCalledTimes(1);
  const pending = source?.open();
  source?.release();
  await expect(pending).rejects.toThrow();
  expect(revoke).toHaveBeenCalledTimes(3);
  const inactive = guestSource({ ...session, active: () => false }, eventUrl, fetch);
  await expect(inactive?.read()).rejects.toThrow();
  await expect(inactive?.open()).rejects.toThrow();
  expect(readHostedInvitation).not.toHaveBeenCalled();
});
it("no silent guest read when signed out, using an extension, changed evidence or no grant service", async () => {
  const extension = { ...session, mode: "extension", disconnect: vi.fn() } as PodSession;
  for (const user of [
    undefined,
    extension,
    { ...session, grantResource: undefined } as unknown as PodSession,
  ]) {
    const source = guestSource(user, eventUrl, fetch);
    await expect(source?.read()).rejects.toMatchObject({ status: 403 });
    await expect(source?.open()).rejects.toThrow();
  }
  const source = guestSource(session, eventUrl, fetch);
  await expect(source?.read()).rejects.toMatchObject({ status: 403 });
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce(undefined);
  await expect(source?.open()).rejects.toThrow();
  expect(revoke).toHaveBeenCalledTimes(2);
  expect(readHostedInvitation).not.toHaveBeenCalled();
});
it("the fictional guest transport recognises only the two demo roots, while own storage still requires the right owner", async () => {
  const demo = { ...session, mode: "demo" } as unknown as PodSession;
  await expect(guestSource(demo, eventUrl, fetch)?.read()).rejects.toThrow();
  const own = hostingPaths(storageUrl, eventId).eventUrl;
  for (const [url, person] of [
    [own, webId],
    [hostingPaths(HOST_ROOT, eventId).eventUrl, PEOPLE.alex.webId],
  ] as const) {
    await guestSource(demo, url, fetch)?.read();
    expect(readHostedInvitation).toHaveBeenLastCalledWith(fetch, url, person);
  }
  expect(verifyHostedOwner).not.toHaveBeenCalled();
  const source = guestSource(session, own, fetch);
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce({
    ...proof,
    eventUrl: own,
    storageRoot: storageUrl,
  });
  await expect(source?.read()).rejects.toThrow();
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce({
    ...proof,
    eventUrl: own,
    storageRoot: storageUrl,
    owner: webId,
  });
  await source?.read();
  expect(readHostedInvitation).toHaveBeenLastCalledWith(fetch, own, webId);
  expect(grantResource).not.toHaveBeenCalled();
});
it("a late invitation read cannot survive closing the page or release the next page’s agreement", async () => {
  const source = guestSource(session, eventUrl, fetch);
  await expect(source?.read()).rejects.toMatchObject({ status: 403 });
  vi.mocked(readHostedInvitation).mockImplementationOnce(async () => {
    source?.release();
    return {} as Awaited<ReturnType<typeof readHostedInvitation>>;
  });
  await expect(source?.open()).rejects.toThrow();
  expect(revoke).toHaveBeenCalledTimes(2);
});
