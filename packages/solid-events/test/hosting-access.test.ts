// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import {
  createEventsRepository,
  createHostingAccess,
  hostedTarget,
  hostingPaths,
  verifyHostedOwner,
} from "../src/index.js";
import { eventData } from "./harness.js";

const root = "https://host.example/alice/";
const owner = `${root}profile/card#me`;
const eventId = "4c46c636-5b85-4086-9b2d-9005836b8a14";
const firstId = "yZ96lU3Ce5rI8Z8qK-lWqQ";
const base = `${root}hosted/events/`;
const folder = `${base}${eventId}/`;
const eventUrl = `${folder}index.ttl`;
const firstFolder = `${folder}hosting/${firstId}/`;
const brief = `${firstFolder}brief.ttl`;
const request = `${firstFolder}request.ttl`;

function noIo() {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    throw new Error("Unexpected network request");
  });
  return { fetch, owner, storageRoot: root };
}

describe("two owner roots", () => {
  it("derives the only event, log, assignment and guest paths from trusted parts", () => {
    const paths = hostingPaths(root, eventId);
    expect(paths).toMatchObject({
      base,
      folder,
      eventUrl,
      invitees: `${folder}invitees/`,
      replies: `${folder}rsvps/`,
      hosting: `${folder}hosting/`,
      log: `${folder}hosting/owner.ttl`,
    });
    expect(paths.assignment(firstId)).toEqual({ folder: firstFolder, brief, request });
    expect(hostedTarget(eventUrl)).toEqual({ storageRoot: root, eventId, eventUrl });
    expect(hostedTarget(brief)).toEqual({
      storageRoot: root,
      eventId,
      eventUrl,
      assignmentId: firstId,
    });
    expect(hostingPaths("https://pod.example/", "a".repeat(128)).base).toBe(
      "https://pod.example/hosted/events/",
    );
    const io = noIo();
    const access = createHostingAccess(io, eventUrl);
    expect(access.paths.eventUrl).toBe(eventUrl);
    expect(() => {
      access.paths.eventUrl = request;
    }).toThrow();
    expect(io.fetch).not.toHaveBeenCalled();
  });

  it("rejects unsafe IDs and lexical aliases before URL normalisation or authentication", async () => {
    const io = noIo();
    for (const id of [
      "",
      "short",
      "a".repeat(129),
      `${firstId}.`,
      `${firstId}%2f`,
      `${firstId}/other`,
      `../${firstId}`,
    ]) {
      expect(() => hostingPaths(root, id)).toThrow();
      expect(() => hostingPaths(root, eventId).assignment(id)).toThrow();
    }
    for (const bad of [
      "x",
      root.slice(0, -1),
      `${root}?`,
      `${root}#it`,
      `${root}../`,
      `${root}.%2e/`,
      `${root}a;b/`,
      `${root}x./`,
      `${root}a//`,
      root.replace("https", "http"),
      root.replace("//", "//user@"),
    ]) {
      expect(() => hostingPaths(bad, eventId)).toThrow();
    }
    for (const bad of [
      request,
      firstFolder,
      folder,
      `${folder}owner.ttl`,
      eventUrl.replace("hosted/", ""),
      eventUrl.replace("/hosted/", "//hosted/"),
      eventUrl.replace("/hosted/", "/%68osted/"),
      eventUrl.replace("alice/", "a/../alice/"),
      eventUrl.replace("alice/", "a%2Falice/"),
      brief.replace("https", "http"),
      brief.replace("//", "//alice:pass@"),
      brief.replace(firstId, "short"),
      eventUrl.replace(eventId, "different"),
      `${brief}#it`,
      `${eventUrl}?`,
      `${eventUrl}#`,
      `${eventUrl}.acl`,
      eventUrl.replace("alice/", "a\\alice/"),
      "not a URL",
    ]) {
      expect(hostedTarget(bad), bad).toBeUndefined();
      expect(await verifyHostedOwner(bad, io.fetch)).toBeUndefined();
      expect(() => createHostingAccess(io, bad)).toThrow();
    }
    expect(io.fetch).not.toHaveBeenCalled();
  });

  it("never accepts a briefing or a neighbouring storage as the organiser's editing target", () => {
    const io = noIo();
    for (const url of [brief, eventUrl.replace("alice", "bob")])
      expect(() => createHostingAccess(io, url)).toThrow();
    for (const bad of [
      "https://www.w3.org/ns/solid/acp#PublicAgent",
      "http://host.example/#me",
      "https://host.example./#me",
      "https://user@host.example/#me",
      "",
    ])
      expect(() => createHostingAccess({ ...io, owner: bad }, eventUrl)).toThrow();
    expect(io.fetch).not.toHaveBeenCalled();
  });

  it("checks a server-established storage root against the exact offered path without credentials", async () => {
    const io = noIo();
    // A public profile cannot prove this path when the server refuses to establish a boundary.
    io.fetch.mockResolvedValue(new Response(null, { status: 503 }));
    expect(await verifyHostedOwner(brief, io.fetch)).toBeUndefined();
    expect(io.fetch).toHaveBeenCalledWith(
      firstFolder,
      expect.objectContaining({
        credentials: "omit",
        method: "HEAD",
        redirect: "error",
        cache: "no-store",
      }),
    );
  });

  it("old Events and Calendar owner opens, saves, sharing, messages and deletion stay inside events/", async () => {
    const io = noIo();
    const legacy = createEventsRepository(io);
    expect(legacy.base).toBe(`${root}events/`);
    for (const url of [
      eventUrl,
      brief,
      request,
      `${root}events/../hosted/events/${eventId}/index.ttl`,
    ]) {
      const event = { ...eventData(), organizer: owner, url, etag: '"1"' };
      expect(() => legacy.read(url)).toThrow();
      for (const operation of [
        () => legacy.update(event, event),
        () => legacy.reshare(event),
        () => legacy.unshare(event),
        () => legacy.invitees(event),
        () => legacy.isShared(event),
        () => legacy.remove(event),
        () => legacy.registerInTypeIndex(event),
        () => legacy.notify(event, []),
      ])
        await expect(operation()).rejects.toThrow();
      expect(io.fetch).not.toHaveBeenCalled();
    }
  });

  it("does not validate an owner write relative to events/ then send it relative to the whole pod", async () => {
    const io = noIo();
    const legacy = createEventsRepository(io);
    const event = {
      ...eventData(),
      organizer: owner,
      url: eventUrl.slice(root.length),
      etag: '"1"',
    };
    await expect(legacy.update(event, event)).rejects.toThrow();
    expect(io.fetch).not.toHaveBeenCalled();
  });
});
