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

import { readPolicyEvidence } from "@jeswr/pod-access/requests-solid";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import {
  guest,
  guestId,
  type HostingPod,
  helperOne,
  helperTwo,
  host,
  hostingPod,
  idA,
  idB,
  rights,
  storageRoot,
  stranger,
} from "./hosting-pod.js";

const models = ["wac", "acp"] as const;
const privateFolders = (pod: HostingPod) => [
  `${storageRoot}hosted/`,
  pod.paths.base,
  pod.paths.folder,
  pod.paths.hosting,
  pod.paths.invitees,
  pod.paths.replies,
];
const privateUrls = (pod: HostingPod) => ({
  invitee: `${pod.paths.invitees}guest-${guestId}.ttl`,
  history: `${pod.paths.hosting}history-${idA}.ttl`,
  reply: `${pod.paths.replies}one.ttl`,
});
const manager = {
  agent: { type: "webid", id: host },
  modes: ["append", "control", "read", "write"],
};
const observed = (pod: HostingPod, url: string) =>
  readPolicyEvidence(url, {
    ...pod.config,
    model: pod.suffix === ".acl" ? "wac" : "acp",
    acpDialect: "css",
  });
const assertSteps = (pod: HostingPod) => {
  expect(
    pod.writes.map(({ url, method, headers }) => ({
      url,
      method,
      ifMatch: headers.get("if-match"),
    })),
  ).toEqual(pod.steps.map(({ url, method, ifMatch }) => ({ url, method, ifMatch })));
  for (const write of pod.writes) {
    if (write.headers.has("if-match")) expect(write.headers.get("if-match")).toMatch(/^"v\d+"$/);
    else expect(write.headers.get("if-none-match")).toBe("*");
  }
  expect(
    [...pod.reads, ...pod.writes].every(
      ({ init }) => init.cache === "no-store" && init.redirect !== "follow",
    ),
  ).toBe(true);
};

describe.each(models)("%s private reservations", (model) => {
  it("gives the organiser alone manager rights on folders, the draft, log, guest record, history and both empty assignment files", async () => {
    const pod = await hostingPod(model);
    const { access, paths, guard, suffix } = pod;
    const initial = await access.prepareEvent(guard);
    const { invitee, history } = privateUrls(pod);
    const record = await access.preparePrivate(invitee, guard);
    const archive = await access.preparePrivate(history, guard);
    const assignment = await access.prepareAssignment(idA, guard);
    const locations = paths.assignment(idA);
    const files = [
      initial.invitation,
      initial.log,
      record,
      archive,
      assignment.request,
      assignment.brief,
    ];
    expect(files.map(({ url }) => url)).toEqual([
      paths.eventUrl,
      paths.log,
      invitee,
      history,
      locations.request,
      locations.brief,
    ]);
    for (const file of files) {
      expect(file).toEqual({
        url: file.url,
        control: file.url + suffix,
        etag: pod.get(file.url).etag,
        policyEtag: pod.get(file.url + suffix).etag,
        model,
      });
      expect(pod.get(file.url).body).toBe("");
      expect(await access.checkPrivate(file.url)).toBe(file.etag);
    }
    const targets = [...privateFolders(pod), locations.folder, ...files.map(({ url }) => url)];
    for (const url of targets) {
      const evidence = await observed(pod, url);
      expect(evidence.resource).toEqual([manager]);
      expect(evidence.members).toEqual(url.endsWith("/") ? [manager] : []);
      expect(evidence.policyEtag).not.toBeNull();
    }
    expect(pod.writes).toHaveLength(2 * targets.length);
    expect(
      pod.steps.every(
        (step) =>
          step.method === "PUT" &&
          step.ifMatch === null &&
          !step.grant &&
          [step.target, step.target + suffix].includes(step.url),
      ),
    ).toBe(true);
    assertSteps(pod);
  }, 30000);
  it("reuses private common parents but never overwrites an event, record, assignment or answer", async () => {
    const pod = await hostingPod(model);
    const { access, paths, guard } = pod;
    await access.prepareEvent(guard);
    const { invitee, history, reply } = privateUrls(pod);
    await access.preparePrivate(invitee, guard);
    await access.prepareAssignment(idA, guard);
    pod.put(invitee, "kept");
    pod.put(reply);
    pod.reset();
    await expect(access.prepareEvent(guard)).rejects.toThrow();
    await expect(access.preparePrivate(invitee, guard)).rejects.toThrow();
    await expect(access.prepareAssignment(idA, guard)).rejects.toThrow();
    for (const url of [
      reply,
      paths.eventUrl,
      paths.log,
      paths.assignment(idA).brief,
      `${history}?q`,
      `${history}.acl`,
      `${paths.invitees}guest-short.ttl`,
      `${paths.invitees}../hosting/history-${idA}.ttl`,
      `${storageRoot}events/demo/index.ttl`,
    ])
      await expect(access.preparePrivate(url, guard)).rejects.toThrow();
    for (const url of [
      `${reply}.acl`,
      root,
      `${history}?`,
      `${paths.hosting}other`,
      `${paths.invitees}extra.ttl`,
      `${paths.replies}nested/no.ttl`,
    ])
      await expect(access.checkPrivate(url)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    expect(pod.get(invitee).body).toBe("kept");
    expect(await access.checkPrivate(reply)).toBe(pod.get(reply).etag);
    const other = createHostingAccess(pod.config, hostingPaths(storageRoot, idB).eventUrl);
    await other.prepareEvent(guard);
    expect(pod.writes.every(({ url }) => url.startsWith(other.paths.folder))).toBe(true);
  }, 30000);
  it("refuses inherited defaults, a shared host folder, copied child rules and unexpected Control", async () => {
    for (const who of [helperOne, helperTwo, guest, stranger, "public", "authenticated"]) {
      const pod = await hostingPod(model);
      await pod.policy(storageRoot, rights(who, ["read"], "members"));
      await expect(pod.access.prepareEvent(pod.guard)).rejects.toThrow();
      expect(pod.writes).toEqual([]);
    }
    const pod = await hostingPod(model);
    const { paths, access, guard, policy } = pod;
    await access.prepareEvent(guard);
    pod.reset();
    await policy(paths.hosting, rights(helperOne, ["read"]));
    await expect(access.prepareAssignment(idA, guard)).rejects.toThrow();
    await expect(access.checkPrivate(paths.log)).rejects.toThrow();
    await policy(paths.hosting);
    await policy(paths.log, rights(stranger, ["read"]));
    await expect(access.checkPrivate(paths.log)).rejects.toThrow();
    await policy(paths.folder, rights(helperTwo, ["control"]));
    await expect(access.preparePrivate(privateUrls(pod).invitee, guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  });
  it("never changes an existing policy at a fresh name or accepts an unverified parent", async () => {
    const pod = await hostingPod(model);
    const hosted = `${storageRoot}hosted/`;
    const { access, guard } = pod;
    await pod.policy(hosted, rights(guest, ["read"]));
    await expect(access.prepareEvent(guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    pod.put(hosted);
    await expect(access.prepareEvent(guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    await pod.policy(hosted);
    pod.hooks.before = ({ url, method }) =>
      url === pod.paths.base && method === "HEAD" ? new Response(null, { status: 403 }) : undefined;
    await expect(access.prepareEvent(guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  });
  it("refuses a changed account, redirect, uncertain status, response URL or creation Location", async () => {
    for (const reason of [
      "guard",
      "redirect",
      "forbidden",
      "wrong-url",
      "wrong-location",
      "unreadable",
      "bad-etag",
      "lost-policy",
    ]) {
      const pod = await hostingPod(model);
      const { access, hooks } = pod;
      const hosted = `${storageRoot}hosted/`;
      hooks.after = ({ url, method }, response) => {
        if (reason === "lost-policy" && method === "PUT" && url.endsWith(pod.suffix))
          throw new Error("Lost policy response");
        if (url !== hosted || method !== "PUT") return;
        if (reason === "redirect") return new Response(null, { status: 302 });
        if (reason === "forbidden") return new Response(null, { status: 403 });
        if (reason === "wrong-url")
          return Object.defineProperty(new Response(null, { status: 201 }), "url", { value: root });
        if (reason === "wrong-location") response?.headers.set("location", root);
        if (reason === "unreadable") pod.remove(hosted);
        if (reason === "bad-etag") pod.get(hosted).etag = 'W/"weak"';
      };
      await expect(
        access.prepareEvent(() => {
          if (reason === "guard") throw new Error("Signed out");
        }),
        reason,
      ).rejects.toThrow();
      expect(pod.writes.length).toBeLessThanOrEqual(
        reason === "guard" ? 0 : reason === "lost-policy" ? 2 : 1,
      );
      expect(pod.files.has(pod.paths.eventUrl)).toBe(false);
    }
  });
  it("pins the root, server protocol and model and never treats real storage as the browser demo", async () => {
    const pod = await hostingPod(model);
    const wrong = createMemoryStorage({ root, protocol: "solid" });
    const lws = createMemoryStorage({ root: storageRoot, protocol: "lws" });
    const mixed = createMemoryStorage({ root: storageRoot, protocol: "solid" });
    mixed.features.accessControl = {
      state: "available",
      evidence: "fixture",
      detail: { model: model === "wac" ? "acp" : "wac" },
    };
    for (const config of [
      { storage: wrong },
      { storage: lws },
      { storage: mixed },
      { demo: true },
      ...(model === "acp" ? [{ acpDialect: undefined }, { acpDialect: "ess" as const }] : []),
    ]) {
      await expect(async () =>
        createHostingAccess({ ...pod.config, ...config }, pod.paths.eventUrl).prepareEvent(
          pod.guard,
        ),
      ).rejects.toThrow();
    }
    expect(pod.writes).toEqual([]);
  });
});

describe.each(models)("%s interrupted setup", (model) => {
  it("reopens after each lost create or policy response without replaying a write or reporting an empty policy as complete", async () => {
    for (let lost = 1; lost <= 16; lost++) {
      const pod = await hostingPod(model);
      pod.hooks.after = ({ method }) => {
        if (method === "PUT" && pod.writes.length === lost) throw new Error("Response lost");
      };
      await expect(pod.access.prepareEvent(pod.guard)).rejects.toThrow();
      expect(pod.writes).toHaveLength(lost);
      pod.hooks.after = undefined;
      const fresh = createHostingAccess(pod.config, pod.paths.eventUrl);
      const done = await fresh.prepareEvent(pod.guard);
      expect(pod.writes).toHaveLength(16);
      expect(new Set(pod.writes.map(({ url }) => url)).size).toBe(16);
      expect(done.invitation.policyEtag).toBe(pod.get(pod.paths.eventUrl + pod.suffix).etag);
      expect(done.log.policyEtag).toBe(pod.get(pod.paths.log + pod.suffix).etag);
    }
  }, 120000);

  it("returns the current private reservation for reconciliation and never rewrites a non-empty draft or log", async () => {
    const pod = await hostingPod(model);
    const { paths, access, guard } = pod;
    await access.prepareEvent(guard);
    const invitation = pod.put(paths.eventUrl, "My existing draft");
    const log = pod.put(paths.log, "My current log");
    pod.reset();
    const again = await access.prepareEvent(guard);
    expect([again.invitation.etag, again.log.etag]).toEqual([invitation, log]);
    expect(pod.writes).toHaveLength(0);
    expect(pod.get(paths.eventUrl).body).toBe("My existing draft");
    expect(pod.get(paths.log).body).toBe("My current log");
    pod.remove(paths.log);
    await expect(access.prepareEvent(guard)).rejects.toThrow();
    expect(pod.writes).toHaveLength(0);
  });

  it("refuses foreign children before repairing a partial draft or widening any access", async () => {
    const pod = await hostingPod(model);
    const { paths, access, guard } = pod;
    for (const url of [`${storageRoot}hosted/`, paths.base, paths.folder, paths.replies]) {
      pod.put(url);
      await pod.policy(url);
    }
    const foreign = `${paths.replies}unknown`;
    pod.put(foreign, "Keep");
    await expect(access.prepareEvent(guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    expect(pod.get(foreign).body).toBe("Keep");
  });
});
