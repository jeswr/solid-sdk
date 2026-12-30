// AUTHORED-BY GPT-6.3 Astra
import { createNotify } from "@jeswr/pod-access/notify";
import {
  type CoHostView,
  type HostView,
  hostingPaths,
  openBriefing,
  sendProposal,
  verifyHostedOwner,
} from "@jeswr/solid-events";
import { beforeEach, expect, it, vi } from "vitest";
import { HOST_ROOT } from "../../src/apps/events/demo/dates";
import { deliverOffer, hostingAccount, verifyOffer } from "../../src/apps/events/state/hosting";
import { PEOPLE } from "../../src/lib/demo-pod/story/facts";
import type { PodSession } from "../../src/lib/session/pod-session";

vi.mock("../../src/apps/events/state/transport", () => ({
  invitationFetch: (session: PodSession) => session.fetch,
}));
vi.mock("@jeswr/solid-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/solid-events")>()),
  verifyHostedOwner: vi.fn(),
  openBriefing: vi.fn(),
  sendProposal: vi.fn(),
}));
vi.mock("@jeswr/pod-access/notify", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/pod-access/notify")>()),
  createNotify: vi.fn(),
}));
const storageUrl = "https://guest.example/",
  webId = `${storageUrl}profile/card#me`,
  fetch = vi.fn(),
  publicFetch = vi.fn(),
  grantResource = vi.fn(),
  revoke = vi.fn(),
  notify = vi.fn();
const session = {
  mode: "solid",
  storageUrl,
  webId,
  fetch,
  publicFetch,
  grantResource,
} as unknown as PodSession;
const root = "https://host.example/",
  owner = `${root}profile/card#me`,
  id = "a".repeat(32),
  assignmentId = "b".repeat(32);
const paths = hostingPaths(root, id),
  { brief, request } = paths.assignment(assignmentId);
const evidence = { storageRoot: root, eventUrl: paths.eventUrl, eventId: id, assignmentId, owner };
beforeEach(() => {
  vi.resetAllMocks();
  grantResource.mockResolvedValue({ revoke });
  vi.mocked(verifyHostedOwner).mockResolvedValue(evidence);
  vi.mocked(createNotify).mockReturnValue(notify);
});
it("verifies public storage evidence and the sender before either address receives account consent", async () => {
  for (const [url, sender] of [
    [paths.eventUrl, owner],
    [request, owner],
    [brief, `${owner}other`],
    [brief, "https://other.example/card"],
    [`${brief}?x`, owner],
    [hostingPaths(storageUrl, id).assignment(assignmentId).brief, owner],
  ] as const)
    await expect(verifyOffer(session, url, sender)).rejects.toThrow();
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce(undefined);
  await expect(verifyOffer(session, brief)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  expect(grantResource).not.toHaveBeenCalled();
  expect(openBriefing).not.toHaveBeenCalled();
  const offer = await verifyOffer(session, brief, owner);
  expect(offer.contact).toMatchObject({
    owner,
    webId,
    eventUrl: paths.eventUrl,
    brief,
    request,
    assignmentId,
  });
  expect(grantResource).not.toHaveBeenCalled();
  expect(
    vi
      .mocked(verifyHostedOwner)
      .mock.calls.every(([url, transport]) => url === brief && transport !== session.fetch),
  ).toBe(true);
});
it("opens only the two displayed files on a click and fences all reads and sends on account change or denial", async () => {
  let active = true;
  const offer = await verifyOffer({ ...session, active: () => active }, brief);
  const view = { contact: offer.contact, stage: "offered" } as CoHostView;
  vi.mocked(openBriefing).mockResolvedValue(view);
  vi.mocked(sendProposal).mockResolvedValue({
    ...view,
    waiting: true,
    requestEtag: '"new"',
    request: { ...view.turn, operation: "accept" },
  });
  const access = await offer.connect();
  expect(grantResource.mock.calls.map(([url]) => url)).toEqual([brief, request]);
  expect(await access.read()).toBe(view);
  await access.send(view, { operation: "accept" });
  expect(sendProposal).toHaveBeenCalledOnce();
  await expect(
    access.send(
      { ...view, contact: { ...offer.contact, brief: "https://other.example/brief.ttl" } },
      { operation: "accept" },
    ),
  ).rejects.toThrow();
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce({ ...evidence, owner: `${owner}other` });
  await expect(access.read()).rejects.toThrow();
  expect(openBriefing).toHaveBeenCalledOnce();
  active = false;
  await expect(access.send(view, { operation: "decline" })).rejects.toThrow();
  access.release();
  access.release();
  expect(revoke).toHaveBeenCalledTimes(2);
  await expect(access.read()).rejects.toThrow();
  expect(sendProposal).toHaveBeenCalledOnce();
});
it("withdraws the first agreement if the second fails and refuses accounts without exact grants", async () => {
  const offer = await verifyOffer(session, brief);
  grantResource.mockResolvedValueOnce({ revoke }).mockRejectedValueOnce(Error("Second failed"));
  await expect(offer.connect()).rejects.toThrow("Second failed");
  expect(revoke).toHaveBeenCalledOnce();
  const unsupported = await verifyOffer({ ...session, mode: "extension" } as PodSession, brief);
  await expect(unsupported.connect()).rejects.toThrow();
  expect(openBriefing).not.toHaveBeenCalled();
});
it("keeps the fictitious host inside the demo and never asks another server for demo addresses", async () => {
  const demo = { ...session, mode: "demo" } as PodSession;
  const demoBrief = hostingPaths(HOST_ROOT, id).assignment(assignmentId).brief;
  await expect(verifyOffer(demo, brief)).rejects.toThrow();
  await expect(verifyOffer(demo, demoBrief, owner)).rejects.toThrow();
  const checked = await verifyOffer(demo, demoBrief, PEOPLE.alex.webId);
  expect(checked.contact.owner).toBe(PEOPLE.alex.webId);
  const access = await checked.connect();
  await access.read();
  access.release();
  expect(verifyHostedOwner).not.toHaveBeenCalled();
  expect(grantResource).not.toHaveBeenCalled();
});
it("keeps ordinary Events available on unsupported storage and checks the session before doing work", async () => {
  expect(hostingAccount({ ...session, storageUrl: "http://unsupported.example/" })).toBeUndefined();
  expect(hostingAccount({ ...session, mode: "demo" } as PodSession)?.links).toBeDefined();
  const account = hostingAccount({ ...session, active: () => false });
  if (!account) throw Error("Expected account");
  await expect(account.repo.list()).rejects.toThrow(/account/);
  await expect(account.links.list()).rejects.toThrow(/account/);
  expect(fetch).not.toHaveBeenCalled();
});
it("sends only a generic notice for a verified current offer to the chosen account, separately from granting it", async () => {
  const hosted = { ...session, storageUrl: root, webId: owner };
  const card = {
    url: paths.eventUrl,
    log: { assignments: [{ id: assignmentId, webId, stage: "offered" }] },
  } as HostView;
  const repo = { preview: vi.fn().mockResolvedValue(undefined) };
  notify
    .mockResolvedValueOnce({ delivered: false })
    .mockResolvedValueOnce({ delivered: true })
    .mockRejectedValueOnce(Error("offline"));
  await expect(deliverOffer(hosted, repo, card, "other")).rejects.toThrow();
  repo.preview.mockResolvedValueOnce({ request: { operation: "accept" } });
  await expect(deliverOffer(hosted, repo, card, assignmentId)).rejects.toThrow();
  expect(notify).not.toHaveBeenCalled();
  expect(await deliverOffer(hosted, repo, card, assignmentId)).toBe(false);
  expect(await deliverOffer(hosted, repo, card, assignmentId)).toBe(true);
  expect(await deliverOffer(hosted, repo, card, assignmentId)).toBe(false);
  expect(notify).toHaveBeenCalledWith(webId, {
    actor: owner,
    object: brief,
    summary: "You’re invited to co-host an event",
    type: "Offer",
  });
  expect(repo.preview).toHaveBeenCalledWith(card, assignmentId);
  expect(fetch).not.toHaveBeenCalled();
});

it("refuses changed discovery paths and confines the active transport even when passed a Request", async () => {
  vi.mocked(verifyHostedOwner).mockResolvedValueOnce({ ...evidence, assignmentId: "v".repeat(32) });
  await expect(verifyOffer(session, brief)).rejects.toThrow();
  const offer = await verifyOffer(session, brief);
  const access = await offer.connect();
  await access.read();
  const call = vi.mocked(openBriefing).mock.calls[0];
  if (!call) throw Error("No transport");
  const [only] = call;
  fetch.mockResolvedValue(new Response());
  await only(new Request(brief));
  await only(request, { method: "PUT" });
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({ cache: "no-store", redirect: "error" });
  await expect(only(paths.eventUrl)).rejects.toThrow();
  await expect(only(`${request}#alias`)).rejects.toThrow();
  access.release();
  await expect(only(brief)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
});
