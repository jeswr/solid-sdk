// AUTHORED-BY GPT-6.3 Astra

import { createRequire } from "node:module";
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { ACP, serialize } from "@jeswr/pod-access";
import { readPolicyEvidence, SOLID } from "@jeswr/pod-access/requests-solid";
import { readGrants, sealAccess, setGrants } from "@jeswr/pod-access/roles";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import type { DataFactory } from "@rdfjs/types";
import { describe, expect, it, vi } from "vitest";
import {
  createEventsRepository,
  createHostingAccess,
  type EventData,
  entities,
  type HostedDeletion,
  hostedTarget,
  hostingPaths,
  verifyHostedOwner,
} from "../src/index.js";
import { eventData } from "./harness.js";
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

// Replay a fresh private starting state with the same validators for every race.
const prepared = new Map<(typeof models)[number], HostingPod["files"]>();
async function draft(model: (typeof models)[number]) {
  const pod = await hostingPod(model);
  if (!prepared.has(model)) {
    await pod.access.prepareEvent(pod.guard);
    prepared.set(model, structuredClone(pod.files));
  } else pod.restore(prepared.get(model) as HostingPod["files"]);
  pod.reset();
  return pod;
}

async function offer(model: (typeof models)[number]) {
  const pod = await draft(model);
  const empty = await pod.access.prepareAssignment(idA, pod.guard);
  pod.reset();
  return {
    ...pod,
    empty,
    assignment: pod.paths.assignment(idA),
    grant: () => pod.access.grantAssignment(idA, helperOne, empty, pod.guard),
  };
}

function pause() {
  let resolve: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve: () => resolve() };
}

const roleRow = (id: string, ...modes: string[]) => ({ agent: { type: "webid", id }, modes });
const ended = async (pod: HostingPod, id: string) => {
  const { brief, request } = pod.paths.assignment(id);
  await pod.access.checkRetired(id, pod.steps);
  for (const url of [brief, request]) {
    if (!pod.files.has(url)) {
      expect(pod.files.has(url + pod.suffix)).toBe(false);
      continue;
    }
    expect(await observed(pod, url)).toMatchObject({
      resource: [manager],
      sealed: true,
      securing: false,
    });
    expect(pod.get(url).body).toBe("");
  }
};

describe.each(models)("%s helper rights", (model) => {
  it("confines each helper to Read on one briefing and Read and Write on their own request with no Control", async () => {
    const pod = await offer(model);
    const { access, empty, paths, guard, assignment, suffix } = pod;
    const granted = await pod.grant();
    expect(pod.steps).toEqual([
      {
        method: "PUT",
        target: assignment.request,
        url: assignment.request + suffix,
        grant: "editor",
        ifMatch: empty.request.policyEtag,
      },
      {
        method: "PUT",
        target: assignment.brief,
        url: assignment.brief + suffix,
        grant: "viewer",
        ifMatch: empty.brief.policyEtag,
      },
    ]);
    expect(granted.brief.etag).toBe(empty.brief.etag);
    expect(granted.request.etag).toBe(empty.request.etag);
    expect(granted.brief.policyEtag).not.toBe(empty.brief.policyEtag);
    const next = await access.prepareAssignment(idB, guard);
    await access.grantAssignment(idB, helperTwo, structuredClone(next), guard);
    for (const [id, webId] of [
      [idA, helperOne],
      [idB, helperTwo],
    ] as const) {
      const { brief, request, folder } = paths.assignment(id);
      expect((await observed(pod, brief)).resource).toEqual([manager, roleRow(webId, "read")]);
      expect((await observed(pod, request)).resource).toEqual([
        manager,
        roleRow(webId, "append", "read", "write"),
      ]);
      expect((await observed(pod, folder)).members).toEqual([manager]);
      await expect(access.assignmentRights(id, stranger)).rejects.toThrow();
    }
    expect(await access.assignmentRights(idA, helperOne)).toEqual(granted);
    for (const url of [paths.eventUrl, paths.log, paths.invitees, paths.replies, paths.hosting])
      expect((await observed(pod, url)).resource).toEqual([manager]);
    assertSteps(pod);
    await expect(pod.grant()).rejects.toThrow();
  }, 30000);

  it("never starts a grant with a substituted file, stale validator, self, public class or another instance's receipt", async () => {
    const pod = await offer(model);
    const { access, empty, guard, paths } = pod;
    for (const who of [
      host,
      "http://bad.example/",
      "https://www.w3.org/ns/solid/acp#PublicAgent",
      "https://xmlns.com/foaf/0.1/Agent",
    ]) {
      const fresh = await offer(model);
      await expect(
        fresh.access.grantAssignment(idA, who, fresh.empty, fresh.guard),
      ).rejects.toThrow();
      expect(fresh.writes).toEqual([]);
    }
    await expect(
      createHostingAccess(pod.config, paths.eventUrl).grantAssignment(idA, helperOne, empty, guard),
    ).rejects.toThrow();
    await expect(
      access.grantAssignment(idA, helperOne, { ...empty, brief: empty.request }, guard),
    ).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    for (const change of [
      "request",
      "brief",
      "policy",
      "missing",
      "content",
      "unreadable",
      "owner-log",
      "member",
      "guest",
    ]) {
      const other = await offer(model);
      const { brief, request } = other.assignment;
      if (change === "request") other.touch(request);
      if (change === "brief") other.touch(brief);
      if (change === "missing") other.remove(request);
      if (change === "policy") other.touch(brief + other.suffix);
      if (change === "content") other.get(brief).body = "# Private content";
      if (change === "unreadable")
        other.hooks.before = ({ method, url }) =>
          method === "GET" && url === request ? new Response(null, { status: 403 }) : undefined;
      if (change === "owner-log") await other.policy(paths.log, rights(guest, ["read"]));
      if (change === "member")
        await other.policy(other.assignment.folder, rights(helperTwo, ["read"], "members"));
      if (change === "guest") await other.policy(paths.eventUrl, rights(helperOne, ["read"]));
      await expect(other.grant(), change).rejects.toThrow();
      expect(other.writes, change).toEqual([]);
    }
  }, 30000);

  it("refuses to accept a request with an extra writer, a copied grant, missing Control evidence or a replaced parent", async () => {
    const pod = await offer(model);
    await pod.grant();
    const pristine = structuredClone(pod.files);
    pod.reset();
    const { brief, request, folder } = pod.assignment;
    for (const target of [brief, request, folder, pod.paths.hosting, pod.paths.folder]) {
      pod.restore(pristine);
      await pod.policy(target, rights(helperOne, ["read", "write"]), rights(stranger, ["append"]));
      await expect(pod.access.assignmentRights(idA, helperOne)).rejects.toThrow();
    }
    pod.restore(pristine);
    pod.get(request + pod.suffix).etag = 'W/"weak"';
    await expect(pod.access.assignmentRights(idA, helperOne)).rejects.toThrow();
    pod.restore(pristine);
    await pod.policy(brief, rights(helperOne, ["read", "write"]));
    await expect(pod.access.assignmentRights(idA, helperOne)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  });

  it("withdraws briefing then request, clears without parsing the helper's body and seals both before success", async () => {
    const pod = await offer(model);
    const {
      access,
      assignment: { brief, request },
      guard,
      suffix,
    } = pod;
    await pod.grant();
    const pending = pod.steps.slice();
    pod.put(brief, "Private briefing");
    pod.put(request, "x".repeat(2 * 1024 * 1024), "application/octet-stream");
    await expect(access.checkRetired(idA)).rejects.toThrow();
    pod.reset();
    pod.hooks.before = ({ url, method, headers }) => {
      if (
        url === request &&
        method === "HEAD" &&
        pod.get(request).body &&
        headers.get("accept") !== "*/*"
      )
        return new Response(null, { status: 406 });
      if (url === request && method === "GET" && pod.get(request).body)
        throw new Error("Read untrusted request");
    };
    await access.retireAssignment(idA, guard, pending);
    expect(pod.steps.slice(0, 2).map(({ url }) => url)).toEqual([brief + suffix, request + suffix]);
    expect(pod.steps.map(({ url }) => url)).toEqual([
      brief + suffix,
      request + suffix,
      brief,
      brief + suffix,
      request,
      request + suffix,
    ]);
    expect(pod.steps.every((w) => !w.grant)).toBe(true);
    assertSteps(pod);
    await ended(pod, idA);
    await expect(access.assignmentRights(idA, helperOne)).rejects.toThrow();
    pod.reset();
    await access.retireAssignment(idA, guard, pending);
    expect(pod.writes).toEqual([]);
  });

  it("does not recreate a deleted request or accept an orphaned policy", async () => {
    const pod = await offer(model);
    const {
      access,
      assignment: { brief, request },
      guard,
      suffix,
    } = pod;
    await pod.grant();
    pod.reset();
    pod.files.delete(request);
    await expect(access.retireAssignment(idA, guard)).rejects.toThrow();
    await expect(access.checkRetired(idA)).rejects.toThrow();
    expect((await observed(pod, brief)).resource).toEqual([manager]);
    pod.files.delete(request + suffix);
    await access.retireAssignment(idA, guard);
    expect(
      pod.writes.some((write) => write.url === request || write.url === request + suffix),
    ).toBe(false);
    await ended(pod, idA);
  });

  it("does not mistake a missing briefing for retirement while the request remains writable", async () => {
    const next = await offer(model);
    const { brief, request } = next.assignment;
    await next.grant();
    next.reset();
    next.remove(brief);
    await expect(next.access.checkRetired(idA)).rejects.toThrow();
    expect(next.writes).toEqual([]);
    await next.access.retireAssignment(idA, next.guard);
    expect(next.files.has(brief)).toBe(false);
    expect(next.steps.every((step) => step.target === request && !step.grant)).toBe(true);
    await ended(next, idA);
  });

  it("revokes even an unexpected writer, and never claims success under unsafe inherited defaults", async () => {
    const pod = await offer(model);
    await pod.grant();
    await pod.policy(pod.assignment.request, rights(guest, ["read", "write"]));
    await pod.access.retireAssignment(idA, pod.guard);
    await ended(pod, idA);
    await pod.policy(pod.assignment.folder, rights(guest, ["read"], "members"));
    await expect(pod.access.checkRetired(idA)).rejects.toThrow();
  });

  it("rejects an old grant landing after removal at either policy, including before any helper was visible", async () => {
    for (const which of ["request", "brief"] as const) {
      const pod = await offer(model);
      const target = pod.assignment[which];
      const original = pod.empty[which].policyEtag;
      const paused = pause();
      const release = pause();
      let status: number | undefined;
      pod.hooks.before = async ({ url, method, headers }) => {
        if (
          url === target + pod.suffix &&
          method === "PUT" &&
          headers.get("if-match") === original
        ) {
          pod.hooks.before = undefined;
          paused.resolve();
          await release.promise;
        }
        return undefined;
      };
      const work = pod.grant().then(
        () => {
          throw new Error("Late grant succeeded");
        },
        () => undefined,
      );
      await Promise.race([
        paused.promise,
        work.then(() => {
          throw new Error("Grant never reached the server");
        }),
      ]);
      const pending = pod.steps.slice();
      try {
        await pod.access.retireAssignment(idA, pod.guard, pending);
        await pod.access.checkRetired(idA, pending);
        expect(pod.get(target + pod.suffix).etag).not.toBe(original);
        pod.hooks.after = ({ url, method }, response) => {
          if (url === target + pod.suffix && method === "PUT") status = response?.status;
        };
      } finally {
        release.resolve();
        await work;
      }
      expect(status).toBe(412);
      await ended(pod, idA);
      await expect(pod.access.prepareAssignment(idA, pod.guard)).rejects.toThrow();
      const returning = await pod.access.prepareAssignment(idB, pod.guard);
      await pod.access.grantAssignment(idB, helperOne, returning, pod.guard);
      await ended(pod, idA);
    }
  }, 30000);

  it("closes a partial assignment after a lost response at either widening, without retrying the grant", async () => {
    for (const lost of [1, 2]) {
      const pod = await offer(model);
      pod.hooks.after = ({ method }) => {
        if (method === "PUT" && pod.writes.length === lost) throw new Error("Lost");
      };
      await expect(pod.grant()).rejects.toThrow();
      pod.hooks.after = undefined;
      await expect(pod.grant()).rejects.toThrow();
      expect(pod.writes.length).toBe(lost);
      await pod.access.retireAssignment(idA, pod.guard, pod.steps);
      await ended(pod, idA);
    }
  }, 30000);

  it("resumes retirement after a lost response at every revoke, clear and seal without any widening", async () => {
    const pod = await offer(model);
    await pod.grant();
    pod.put(pod.assignment.brief, "Details");
    pod.put(pod.assignment.request, "untrusted");
    const start = structuredClone(pod.files);
    for (let lost = 1; lost <= 6; lost++) {
      pod.restore(start);
      pod.reset();
      pod.hooks.after = ({ method }) => {
        if (method === "PUT" && pod.writes.length === lost) throw new Error("Lost");
      };
      await expect(pod.access.retireAssignment(idA, pod.guard), `write ${lost}`).rejects.toThrow();
      pod.hooks.after = undefined;
      expect(pod.steps.every((write) => !write.grant)).toBe(true);
      await createHostingAccess(pod.config, pod.paths.eventUrl).retireAssignment(
        idA,
        pod.guard,
        pod.steps,
      );
      await ended(pod, idA);
    }
  }, 60000);

  it("finishes retirement if any reservation response is lost, including before either policy exists", async () => {
    for (let lost = 0; lost <= 6; lost++) {
      const pod = await draft(model);
      pod.hooks.after = ({ method }) => {
        if (method === "PUT" && pod.writes.length === lost) throw new Error("Lost");
      };
      if (lost) await expect(pod.access.prepareAssignment(idA, pod.guard)).rejects.toThrow();
      pod.hooks.after = undefined;
      const created = new Set(pod.files.keys());
      pod.reset();
      await createHostingAccess(pod.config, pod.paths.eventUrl).retireAssignment(idA, pod.guard);
      expect(pod.steps.every((write) => created.has(write.target) && !write.grant)).toBe(true);
      await ended(pod, idA);
    }
  }, 60000);

  it("does not mark an assignment ended with a live old precondition, unverifiable removal or changed contents", async () => {
    const pod = await offer(model);
    await pod.grant();
    const old = pod.steps.slice();
    await pod.access.retireAssignment(idA, pod.guard, old);
    const [step] = old;
    if (!step) throw new Error("No grant to check");
    const sealed = structuredClone(pod.files);
    const { brief, request } = pod.assignment;
    pod.reset();
    for (const bad of [
      { ...step, ifMatch: null },
      { ...step, ifMatch: 'W/"weak"' },
      { ...step, ifMatch: pod.get(step.url).etag },
      { ...step, url: brief + pod.suffix },
      { ...step, target: brief },
      { ...step, method: "DELETE" as const },
    ])
      await expect(pod.access.checkRetired(idA, [bad])).rejects.toThrow();
    pod.put(request, "Another value");
    await expect(pod.access.checkRetired(idA, old)).rejects.toThrow();
    pod.restore(sealed);
    pod.remove(brief);
    pod.hooks.before = ({ url }) =>
      url === brief + pod.suffix ? new Response(null, { status: 403 }) : undefined;
    await expect(pod.access.checkRetired(idA, old)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  }, 30000);

  it("requires an advanced policy version on securing and sealing even without an outstanding grant receipt", async () => {
    for (const phase of ["secure", "seal"]) {
      const pod = await offer(model);
      await pod.grant();
      pod.reset();
      let count = 0;
      pod.hooks.after = ({ method, url, headers }) => {
        if (
          method === "PUT" &&
          url === pod.empty.brief.control &&
          ++count === (phase === "secure" ? 1 : 2)
        )
          pod.get(url).etag = headers.get("if-match") as string;
      };
      await expect(pod.access.retireAssignment(idA, pod.guard), phase).rejects.toThrow();
      expect((await observed(pod, pod.assignment.request)).resource).toEqual([manager]);
    }
  }, 30000);

  it("blocks weak and missing versions and never clears a changed request under a stale validator", async () => {
    const pod = await offer(model);
    await pod.grant();
    const { request } = pod.assignment;
    const live = structuredClone(pod.files);
    for (const url of [request, request + pod.suffix]) {
      for (const weak of ["", 'W/"weak"']) {
        pod.restore(live);
        pod.reset();
        pod.get(url).etag = weak;
        await expect(pod.access.retireAssignment(idA, pod.guard)).rejects.toThrow();
        expect(pod.steps.every((step) => step.target !== request)).toBe(true);
      }
    }
    pod.restore(live);
    pod.reset();
    pod.hooks.before = ({ method, url }) => {
      if (method === "PUT" && url === request) pod.put(request, "A concurrent change");
    };
    await expect(pod.access.retireAssignment(idA, pod.guard)).rejects.toThrow();
    expect(pod.get(request).body).toBe("A concurrent change");
    expect((await observed(pod, request)).securing).toBe(true);
    pod.hooks.before = undefined;
    await pod.access.retireAssignment(idA, pod.guard);
    await ended(pod, idA);
  }, 30000);
});

describe.each(models)("%s guest rights", (model) => {
  it("stages Read before direct Append, keeps replies private and removes only the selected guest in reverse order", async () => {
    const pod = await draft(model);
    const { access, paths, guard, suffix } = pod;
    const before = await access.guestRights();
    expect(before.guests).toEqual([]);
    expect(before.invitation).toMatchObject({
      url: paths.eventUrl,
      control: paths.eventUrl + suffix,
      model,
    });
    expect(before.replies).toMatchObject({
      url: paths.replies,
      control: paths.replies + suffix,
      model,
    });
    const add = await access.setGuestRights(guest, "commenter", structuredClone(before), guard);
    expect(pod.steps).toEqual([
      {
        method: "PUT",
        target: paths.eventUrl,
        url: before.invitation.control,
        ifMatch: before.invitation.policyEtag,
        grant: "viewer",
      },
      {
        method: "PUT",
        target: paths.replies,
        url: before.replies.control,
        ifMatch: before.replies.policyEtag,
        grant: "commenter",
      },
    ]);
    expect(add.guests).toEqual([{ webId: guest, role: "commenter" }]);
    expect((await observed(pod, paths.eventUrl)).resource).toEqual([
      manager,
      roleRow(guest, "read"),
    ]);
    expect(await observed(pod, paths.replies)).toMatchObject({
      resource: [manager, roleRow(guest, "append")],
      members: [manager],
    });
    const { reply } = privateUrls(pod);
    pod.put(reply);
    expect(await access.checkPrivate(reply)).toBe(pod.get(reply).etag);
    await expect(access.checkPrivate(paths.replies)).rejects.toThrow();
    await expect(access.checkPrivate(paths.eventUrl)).rejects.toThrow();
    await pod.policy(reply, rights(guest, ["read"]));
    await expect(access.checkPrivate(reply)).rejects.toThrow();
    pod.files.delete(reply + suffix);
    expect((await observed(pod, reply)).resource).toEqual([manager]);
    const fresh = await access.guestRights();
    const next = await access.setGuestRights(stranger, "viewer", fresh, guard);
    expect(next.guests).toEqual([
      { webId: guest, role: "commenter" },
      { webId: stranger, role: "viewer" },
    ]);
    const both = await access.setGuestRights(stranger, "commenter", next, guard);
    expect(both.guests).toEqual([
      { webId: guest, role: "commenter" },
      { webId: stranger, role: "commenter" },
    ]);
    assertSteps(pod);
    pod.reset();
    const remaining = await access.setGuestRights(guest, null, both, guard);
    expect(pod.steps.map(({ target, grant }) => [target, grant])).toEqual([
      [paths.replies, undefined],
      [paths.eventUrl, undefined],
    ]);
    expect(remaining.guests).toEqual([{ webId: stranger, role: "commenter" }]);
    expect((await observed(pod, paths.replies)).resource).toEqual([
      manager,
      roleRow(stranger, "append"),
    ]);
    expect((await observed(pod, paths.eventUrl)).resource).toEqual([
      manager,
      roleRow(stranger, "read"),
    ]);
    const cancelled = await access.setGuestRights(stranger, "viewer", remaining, guard);
    expect(cancelled.guests).toEqual([{ webId: stranger, role: "viewer" }]);
    expect((await observed(pod, paths.replies)).resource).toEqual([manager]);
    expect((await observed(pod, paths.eventUrl)).resource).toEqual([
      manager,
      roleRow(stranger, "read"),
    ]);
    expect(await access.setGuestRights(stranger, "viewer", cancelled, guard)).toEqual(cancelled);
    expect(await access.setGuestRights(guest, null, cancelled, guard)).toEqual(cancelled);
    const withdrawn = await access.setGuestRights(stranger, null, cancelled, guard);
    expect(withdrawn.guests).toEqual([]);
    expect(withdrawn.invitation.etag).toBe(before.invitation.etag);
    expect(pod.writes.length).toBe(4);
    assertSteps(pod);
  }, 30000);

  it("blocks stale files, changed controls, different guest lists and unapproved WebIDs before starting", async () => {
    const pod = await draft(model);
    const { access, paths, guard, suffix } = pod;
    const before = await access.setGuestRights(
      guest,
      "commenter",
      await access.guestRights(),
      guard,
    );
    pod.reset();
    const start = structuredClone(pod.files);
    for (const file of [
      paths.eventUrl,
      paths.eventUrl + suffix,
      paths.replies,
      paths.replies + suffix,
    ]) {
      pod.restore(start);
      pod.touch(file);
      await expect(access.setGuestRights(stranger, "commenter", before, guard)).rejects.toThrow();
      pod.get(file).etag = 'W/"weak"';
      await expect(access.guestRights()).rejects.toThrow();
    }
    pod.restore(start);
    for (const webId of [
      host,
      "",
      "public",
      "authenticated",
      "https://www.w3.org/ns/solid/acp#PublicAgent",
      "https://xmlns.com/foaf/0.1/Agent",
      "http://example.org/me",
      "https://bad.example./#me",
      "https://user@bad.example/me",
    ]) {
      await expect(access.setGuestRights(webId, "viewer", before, guard)).rejects.toThrow();
    }
    await expect(
      access.setGuestRights(stranger, "manager" as "viewer", before, guard),
    ).rejects.toThrow();
    for (const replaced of [
      { ...before, guests: [] },
      { ...before, guests: [...before.guests, ...before.guests] },
      { ...before, guests: [{ webId: guest, role: "viewer" as const }] },
      { ...before, guests: [{ webId: stranger, role: "commenter" as const }] },
      { ...before, invitation: { ...before.invitation, control: before.replies.control } },
      {
        ...before,
        replies: { ...before.replies, model: (model === "wac" ? "acp" : "wac") as "wac" | "acp" },
      },
    ])
      await expect(access.setGuestRights(stranger, "commenter", replaced, guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  }, 30000);

  it("refuses orphan Append, control, privacy leaks, inherited or partial policy and every broader direct mode", async () => {
    const pod = await draft(model);
    const { access, paths, policy, suffix } = pod;
    const snapshot = structuredClone(pod.files);
    for (const file of [paths.eventUrl, paths.replies]) {
      pod.restore(snapshot);
      pod.files.delete(file + suffix);
      await expect(access.guestRights()).rejects.toThrow();
      for (const agent of ["public", "authenticated", helperOne, helperTwo, guest, stranger]) {
        pod.restore(snapshot);
        for (const mode of ["control", "write", "read", "append"] as const) {
          if (
            file === paths.eventUrl &&
            mode === "read" &&
            !["public", "authenticated"].includes(agent)
          )
            continue;
          await policy(file, rights(agent, [mode]));
          await expect(access.guestRights(), `${file} ${agent} ${mode}`).rejects.toThrow();
        }
      }
    }
    for (const target of privateFolders(pod)) {
      pod.restore(snapshot);
      await policy(target, rights(guest, ["read"], "members"));
      await expect(access.guestRights(), target).rejects.toThrow();
    }
    expect(pod.writes).toHaveLength(0);
  }, 30000);

  it("verifies the selection after the first change before offering any second grant", async () => {
    for (const reason of [
      "extra",
      "weak",
      "unchanged",
      "replacement",
      "inherited",
      "dropped",
      "guard",
      "changed control",
    ]) {
      const pod = await draft(model);
      const { access, paths, guard, suffix } = pod;
      const before = await access.guestRights();
      pod.hooks.after = async ({ method, url }) => {
        if (method !== "PUT" || url !== paths.eventUrl + suffix) return;
        if (reason === "extra")
          await pod.policy(paths.eventUrl, rights(guest, ["read"]), rights(stranger, ["read"]));
        if (reason === "weak") pod.get(url).etag = 'W/"weak"';
        if (reason === "unchanged") pod.get(url).etag = before.invitation.policyEtag;
        if (reason === "replacement") pod.touch(paths.eventUrl);
        if (reason === "inherited")
          await pod.policy(paths.folder, rights(stranger, ["write"], "members"));
        if (reason === "dropped") await pod.policy(paths.eventUrl);
        if (reason === "changed control") pod.touch(paths.replies + suffix);
      };
      await expect(
        access.setGuestRights(guest, "commenter", before, (step) => {
          if (reason === "guard" && step.grant === "commenter") throw new Error("Closing");
          guard(step);
        }),
        reason,
      ).rejects.toThrow();
      expect(pod.writes.map((w) => w.url)).toEqual([paths.eventUrl + suffix]);
    }
  }, 30000);

  it("reports a lost response at each grant and each withdrawal and finishes by narrowing only", async () => {
    for (const lost of [1, 2, 3, 4]) {
      const pod = await draft(model);
      const { access, guard } = pod;
      const prior = await access.setGuestRights(
        stranger,
        "commenter",
        await access.guestRights(),
        guard,
      );
      pod.reset();
      pod.hooks.after = ({ method }) => {
        if (method === "PUT" && pod.writes.length === lost) throw new Error("Lost");
      };
      const original = async () => {
        const approved = await access.setGuestRights(guest, "commenter", prior, guard);
        return access.setGuestRights(guest, null, approved, guard);
      };
      await expect(original()).rejects.toThrow();
      pod.hooks.after = undefined;
      const pending = pod.steps.slice();
      pod.reset();
      const another = createHostingAccess(pod.config, pod.paths.eventUrl);
      const after = await another.setGuestRights(
        guest,
        null,
        await another.guestRights(),
        guard,
        pending,
      );
      expect(after.guests).toEqual(prior.guests);
      expect(pod.steps.every((step) => !step.grant)).toBe(true);
      for (const step of pending.filter((step) => step.grant))
        expect(pod.get(step.url).etag).not.toBe(step.ifMatch);
      assertSteps(pod);
    }
  }, 30000);

  it("invalidates a late Read or Append on its own policy before withdrawal, even when the grant is absent", async () => {
    for (const which of ["viewer", "commenter"]) {
      const pod = await draft(model);
      const { access, guard, paths, suffix } = pod;
      const before = await access.setGuestRights(
        stranger,
        "commenter",
        await access.guestRights(),
        guard,
      );
      pod.reset();
      const target = which === "viewer" ? paths.eventUrl : paths.replies;
      const url = target + suffix;
      const paused = pause(),
        release = pause();
      let status: number | undefined;
      pod.hooks.before = async (call) => {
        if (call.method === "PUT" && call.url === url) {
          pod.hooks.before = undefined;
          paused.resolve();
          await release.promise;
        }
        return undefined;
      };
      const granting = access.setGuestRights(guest, "commenter", before, guard);
      const failed = expect(granting).rejects.toThrow();
      await Promise.race([paused.promise, granting]);
      const pending = pod.steps.slice();
      try {
        const other = createHostingAccess(pod.config, paths.eventUrl);
        const after = await other.setGuestRights(
          guest,
          null,
          await other.guestRights(),
          guard,
          pending,
        );
        expect(after.guests).toEqual(before.guests);
        expect(pod.get(url).etag).not.toEqual(pending.at(-1)?.ifMatch);
        expect(pod.steps.slice(pending.length).map((s) => s.target)).toEqual(
          which === "viewer" ? [paths.eventUrl] : [paths.replies, paths.eventUrl],
        );
        expect((await observed(pod, target)).sealed).toBe(false);
        pod.hooks.after = (call, response) => {
          if (call.method === "PUT" && call.url === url) status = response?.status;
        };
      } finally {
        release.resolve();
        await failed;
      }
      expect(status).toBe(412);
      expect((await access.guestRights()).guests).toEqual(before.guests);
    }
  }, 30000);

  it("refuses a live, weak or unscoped late-grant validator, and never widens using a rollback plan", async () => {
    const pod = await draft(model);
    const { access, guard, paths, suffix } = pod;
    const initial = await access.guestRights();
    const pending = {
      target: paths.eventUrl,
      url: paths.eventUrl + suffix,
      method: "PUT" as const,
      grant: "viewer" as const,
      ifMatch: initial.invitation.policyEtag,
    };
    for (const bad of [
      { ...pending, ifMatch: null },
      { ...pending, ifMatch: 'W/"weak"' },
      { ...pending, target: paths.log },
      { ...pending, url: paths.log + suffix },
      { ...pending, method: "DELETE" as const },
    ])
      await expect(access.setGuestRights(guest, null, initial, guard, [bad])).rejects.toThrow();
    await expect(
      access.setGuestRights(guest, "viewer", initial, guard, [pending]),
    ).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    pod.hooks.after = ({ method, url }) => {
      if (method === "PUT") pod.get(url).etag = pending.ifMatch;
    };
    await expect(access.setGuestRights(guest, null, initial, guard, [pending])).rejects.toThrow();
    expect(pod.writes).toHaveLength(1);
    expect(pod.steps[0]?.grant).toBeUndefined();
  });
});

const settings = `${storageRoot}settings/`;
const profile = `${storageRoot}profile/card`;
const indexes = {
  settings,
  profile,
  prefs: `${settings}prefs.ttl`,
  index: `${settings}privateTypeIndex.ttl`,
};
async function stored(pod: HostingPod, custom: Partial<EventData> = {}) {
  const data: EventData = {
    ...eventData(),
    visibility: "invitees",
    publication: "draft",
    ...custom,
  };
  const target = pod.paths.eventUrl;
  const invitationEtag = pod.put(target, await entities.Event.serialize(target, data));
  return { invitationEtag, logEtag: pod.get(pod.paths.log).etag };
}
function typeIndex(pod: HostingPod) {
  const fetch: typeof globalThis.fetch = (input, init) =>
    pod.fetch(input, { ...init, cache: "no-store", redirect: "error" });
  const storage = createSolidBackend({ root: storageRoot, fetch });
  return createTypeIndex({ storage, features: storage.features, profile: host, fetch });
}
async function registrations(pod: HostingPod) {
  return typeIndex(pod).findRegistrations(entities.Event.typeIri, { sources: ["private"] });
}

describe.each(models)("%s private registration", (model) => {
  it("adds only the verified invitation, keeps the index private and never changes a permission", async () => {
    const pod = await draft(model);
    const { access, guard, paths, suffix } = pod;
    await stored(pod);
    const initial = structuredClone(pod.files);
    await access.register(guard);
    expect(await registrations(pod)).toEqual([{ location: paths.eventUrl, source: "private" }]);
    expect(
      pod.writes.every(
        ({ url, method }) => method === "PUT" && Object.values(indexes).includes(url),
      ),
    ).toBe(true);
    expect(pod.writes.some(({ url }) => url.endsWith(suffix))).toBe(false);
    for (const url of [settings, indexes.prefs, indexes.index]) {
      expect((await observed(pod, url)).resource).toEqual([manager]);
    }
    expect(pod.get(indexes.index).body).not.toContain(paths.log);
    expect(pod.get(profile).body).not.toContain(paths.folder);
    for (const [url, file] of initial)
      if (url !== storageRoot && url !== profile) expect(pod.get(url)).toEqual(file);
    assertSteps(pod);
    pod.reset();
    await access.register(guard);
    expect(pod.writes).toEqual([]);
  }, 30000);

  it("refuses substituted organisers, empty drafts, visible lists and changed invitation versions", async () => {
    const pod = await draft(model);
    const { access, paths, guard } = pod;
    for (const custom of [
      undefined,
      { organizer: helperOne },
      { guestListVisible: true },
      { visibility: "link" as const },
      {},
    ]) {
      if (custom) await stored(pod, custom);
      if (custom && !Object.keys(custom).length)
        pod.hooks.after = ({ url, method }, res) => {
          if (url === paths.eventUrl && method === "GET") res?.headers.set("etag", '"changed"');
        };
      await expect(access.register(guard)).rejects.toThrow();
    }
    expect(pod.writes).toEqual([]);
  }, 30000);

  it("blocks an open, redirected or unverified index and a policy already waiting at a new name", async () => {
    for (const who of [helperOne, helperTwo, guest, stranger, "public", "authenticated"]) {
      const pod = await draft(model);
      await stored(pod);
      pod.put(settings);
      await pod.policy(settings, rights(who, ["read"], "members"));
      await expect(pod.access.register(pod.guard)).rejects.toThrow();
      expect(pod.writes).toHaveLength(0);
    }
    for (const file of [settings, indexes.index, indexes.prefs]) {
      const pod = await draft(model);
      await stored(pod);
      if (file !== settings) pod.put(settings);
      await pod.policy(file, rights(stranger, ["read"]));
      await expect(pod.access.register(pod.guard)).rejects.toThrow();
      expect(pod.writes.some((write) => write.url === file)).toBe(false);
    }
    const pod = await draft(model);
    await stored(pod);
    pod.hooks.before = ({ url }) =>
      url === indexes.index
        ? new Response(null, { status: 301, headers: { location: pod.paths.log } })
        : undefined;
    await expect(pod.access.register(pod.guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  }, 30000);

  it("keeps other events and refuses to fill or update public or unversioned profile and index data", async () => {
    const pod = await draft(model);
    const { access, guard } = pod;
    await stored(pod);
    const old = `${storageRoot}events/example/index.ttl`;
    await typeIndex(pod).register(entities.Event.typeIri, { instance: old }, { index: "private" });
    const snapshot = structuredClone(pod.files);
    pod.reset();
    for (const url of [profile, settings, indexes.prefs, indexes.index]) {
      pod.restore(snapshot);
      pod.get(url).etag = 'W/"weak"';
      await expect(access.register(guard), url).rejects.toThrow();
      pod.restore(snapshot);
      await pod.policy(url, rights(stranger, url === profile ? ["write"] : ["read"]));
      await expect(access.register(guard), url).rejects.toThrow();
      expect(pod.writes).toEqual([]);
    }
    pod.restore(snapshot);
    await access.register(guard);
    expect((await registrations(pod)).map((x) => x.location).sort()).toEqual([
      old,
      pod.paths.eventUrl,
    ]);
    expect(pod.writes.map((w) => w.url)).toEqual([indexes.index]);
  }, 30000);

  it("never replaces an existing private index using a truncated SDK read", async () => {
    const pod = await draft(model);
    await stored(pod);
    await typeIndex(pod).register(
      entities.Event.typeIri,
      { instance: otherEvent },
      { index: "private" },
    );
    pod.reset();
    const original = pod.get(indexes.index);
    pod.hooks.after = ({ method, url }, response) => {
      if (method === "GET" && url === indexes.index)
        response?.headers.set(
          "content-length",
          String(new TextEncoder().encode(original.body).length + 5),
        );
    };
    await expect(pod.access.register(pod.guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    expect(pod.get(indexes.index)).toEqual(original);
  }, 30000);

  it("reconciles lost registration responses without duplicating a pointer or consuming another event", async () => {
    const baseline = await draft(model);
    await stored(baseline);
    await baseline.access.register(baseline.guard);
    expect(baseline.writes.length).toBeGreaterThan(3);
    for (let lost = 1; lost <= baseline.writes.length; lost++) {
      const pod = await draft(model);
      await stored(pod);
      pod.hooks.after = ({ method }) => {
        if (method === "PUT" && pod.writes.length === lost) throw new Error("Lost");
      };
      await expect(pod.access.register(pod.guard), String(lost)).rejects.toThrow();
      pod.hooks.after = undefined;
      await createHostingAccess(pod.config, pod.paths.eventUrl).register(pod.guard);
      expect(await registrations(pod)).toEqual([
        { location: pod.paths.eventUrl, source: "private" },
      ]);
      expect(pod.writes.length).toEqual(baseline.writes.length);
      assertSteps(pod);
    }
  }, 60000);
});

const otherEvent = `${storageRoot}events/other/index.ttl`;
const bookmark = `${settings}event-hosting/${guestId}.ttl`;
const closed = new Map<(typeof models)[number], HostingPod["files"]>();
async function readyToDelete(model: (typeof models)[number]) {
  const pod = await draft(model);
  const { paths, access, guard } = pod;
  const { invitee, history, reply } = privateUrls(pod);
  const { brief, request, folder } = paths.assignment(idA);
  if (!closed.has(model)) {
    await stored(pod);
    pod.put(paths.log, "# Frozen deletion");
    await typeIndex(pod).register(
      entities.Event.typeIri,
      { instance: otherEvent },
      { index: "private" },
    );
    await access.register(guard);
    pod.put(`${settings}event-hosting/`);
    pod.put(bookmark, "Another person's bookmark");
    await access.preparePrivate(invitee, guard);
    await access.preparePrivate(history, guard);
    pod.put(history, "# Past decisions");
    pod.put(invitee, "# Known guest");
    pod.put(reply, "# A private answer");
    const pair = await access.prepareAssignment(idA, guard);
    await access.grantAssignment(idA, helperOne, pair, guard);
    await access.retireAssignment(idA, guard, pod.steps);
    closed.set(model, structuredClone(pod.files));
  } else pod.restore(closed.get(model) as HostingPod["files"]);
  const plan: HostedDeletion = {
    invitationEtag: pod.get(paths.eventUrl).etag,
    logEtag: pod.get(paths.log).etag,
    assignmentIds: [idA, idB], // An offer closed before its folder was created.
    inviteeUrls: [invitee],
    replyUrls: [reply],
    historyUrls: [history],
  };
  const order = [
    brief,
    request,
    folder,
    history,
    invitee,
    reply,
    paths.invitees,
    paths.replies,
    paths.eventUrl,
    indexes.index,
    paths.log,
    paths.hosting,
    paths.folder,
  ];
  pod.reset();
  return { ...pod, invitee, history, reply, brief, request, folder, plan, order };
}

async function assertDeleted(pod: HostingPod) {
  expect([...pod.files.keys()].filter((url) => url.startsWith(pod.paths.folder))).toEqual([]);
  expect(pod.files.has(pod.paths.base)).toBe(true);
  expect(pod.files.has(`${storageRoot}hosted/`)).toBe(true);
  expect(pod.get(bookmark).body).toBe("Another person's bookmark");
  expect(await registrations(pod)).toEqual([{ location: otherEvent, source: "private" }]);
  expect(
    pod.steps.every((step) => step.target === step.url && step.ifMatch !== null && !step.grant),
  ).toBe(true);
  assertSteps(pod);
}

describe.each(models)("%s hosted deletion", (model) => {
  it("deletes known children conditionally, invitation, private registration, log and finally empty folders", async () => {
    const pod = await readyToDelete(model);
    const { access, plan, guard, order, paths } = pod;
    const guarded = async (step: Parameters<typeof guard>[0]) => {
      if (step.url !== paths.hosting && step.url !== paths.folder)
        expect(pod.get(paths.log).etag).toBe(plan.logEtag);
      else expect(pod.files.has(paths.log)).toBe(false);
      if (step.url === indexes.index) expect(pod.files.has(paths.eventUrl)).toBe(false);
      if (step.url === paths.log) expect(pod.get(indexes.index).body).not.toContain(paths.eventUrl);
      guard(step);
    };
    await access.deleteHostedEvent(plan, guarded);
    expect(pod.writes.map((w) => w.url)).toEqual(order);
    expect(pod.writes.map((w) => w.method)).toEqual(
      order.map((url) => (url === indexes.index ? "PUT" : "DELETE")),
    );
    await assertDeleted(pod);
    pod.reset();
    await access.deleteHostedEvent(plan, guard);
    expect(pod.writes).toEqual([]);
    await assertDeleted(pod);
  }, 60000);

  it("recovers from a lost response at every delete and unregister without replaying a deletion or restoring access", async () => {
    const pod = await readyToDelete(model);
    const original = structuredClone(pod.files);
    const { paths, plan, guard, order } = pod;
    for (let lost = 1; lost <= order.length; lost++) {
      pod.reset();
      pod.restore(original);
      pod.hooks.after = ({ method }) => {
        if (["PUT", "DELETE"].includes(method) && pod.writes.length === lost)
          throw new Error("Lost response");
      };
      await expect(pod.access.deleteHostedEvent(plan, guard), order[lost - 1]).rejects.toThrow();
      expect(pod.writes.map((w) => w.url)).toEqual(order.slice(0, lost));
      expect(pod.files.has(paths.log)).toBe(lost <= order.indexOf(paths.log));
      pod.hooks.after = undefined;
      const again = createHostingAccess(pod.config, paths.eventUrl);
      await again.deleteHostedEvent(structuredClone(plan), guard);
      expect(pod.writes.map((w) => w.url)).toEqual(order);
      await assertDeleted(pod);
    }
  }, 180000);

  it("stops before deleting anything when any folder contains an unknown member or its listing is incomplete", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard, folder } = pod;
    const original = structuredClone(pod.files);
    for (const directory of [paths.folder, paths.invitees, paths.replies, paths.hosting, folder]) {
      pod.restore(original);
      const url = `${directory}unknown.ttl`;
      pod.put(url, "Keep me");
      await expect(access.deleteHostedEvent(plan, guard), directory).rejects.toThrow();
      expect(pod.get(url).body).toBe("Keep me");
      expect(pod.writes).toEqual([]);
    }
    pod.restore(original);
    for (const problem of [
      "paging",
      "content-range",
      "missing-member",
      "omitted",
      "weak",
      "redirection",
      "unreadable",
      "bad-type",
      "bad-graph",
    ]) {
      pod.hooks.after = ({ url, method }, response) => {
        if (url !== folder || method !== "GET" || !response) return;
        if (problem === "paging")
          response.headers.append("link", '<https://host.example/page/2>; rel="next"');
        if (problem === "content-range") response.headers.set("content-range", "bytes 0-20/100");
        if (problem === "weak") response.headers.set("etag", 'W/"weak"');
        if (problem === "unreadable") return new Response(null, { status: 403 });
        if (problem === "redirection")
          return new Response(null, { status: 302, headers: { location: root } });
        if (problem === "omitted") return new Response("", { headers: response.headers });
        if (problem === "missing-member") pod.remove(pod.request);
        if (problem === "bad-type") response.headers.set("content-type", "text/html");
        if (problem === "bad-graph")
          return new Response("Invalid Turtle", { headers: response.headers });
      };
      await expect(access.deleteHostedEvent(plan, guard), problem).rejects.toThrow();
      expect(pod.writes).toEqual([]);
      pod.restore(original);
    }
  }, 60000);

  it("refuses forged, duplicate or aliased plans before sending any write, even if the forged name really exists", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    const forged = `${paths.replies}../hosting/owner.ttl`;
    for (const changes of [
      { logEtag: null as unknown as string },
      { invitationEtag: 'W/"weak"' },
      { logEtag: '"changed"' },
      { invitationEtag: '"changed"' },
      { assignmentIds: [idA, "../"] },
      { assignmentIds: [idA, idA] },
      { assignmentIds: [] },
      { inviteeUrls: [otherEvent] },
      { inviteeUrls: [pod.invitee, pod.invitee] },
      { inviteeUrls: [pod.history] },
      { historyUrls: [pod.invitee] },
      { historyUrls: [paths.log] },
      { historyUrls: [bookmark] },
      { replyUrls: [forged] },
      { replyUrls: [`${paths.replies}%2e%2e/`] },
      { replyUrls: [pod.reply + pod.suffix] },
      { replyUrls: [`${pod.reply}?q`] },
      { replyUrls: [`${pod.reply}#it`] },
      { replyUrls: [paths.eventUrl] },
      { replyUrls: [`${paths.replies}nested/one.ttl`] },
      { replyUrls: [] },
    ])
      await expect(access.deleteHostedEvent({ ...plan, ...changes }, guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
    expect(pod.reads.some(({ url }) => [forged, bookmark, otherEvent].includes(url))).toBe(false);
  }, 60000);

  it("treats a live assignment, any residual rights, a non-empty sealed request, an inconsistent event or missing log as unfinished", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard, request, brief, invitee, reply, history } = pod;
    const original = structuredClone(pod.files);
    for (const file of [
      paths.eventUrl,
      paths.replies,
      paths.log,
      paths.hosting,
      paths.folder,
      paths.invitees,
      pod.folder,
      brief,
      request,
      invitee,
      reply,
      history,
      indexes.index,
    ]) {
      pod.restore(original);
      await pod.policy(
        file,
        rights(
          file === request ? helperOne : guest,
          file === paths.replies ? ["append"] : ["read"],
        ),
      );
      await expect(access.deleteHostedEvent(plan, guard), file).rejects.toThrow();
      expect(pod.writes).toEqual([]);
    }
    for (const file of [
      paths.log,
      paths.eventUrl,
      paths.replies,
      paths.hosting,
      paths.folder,
      request,
      brief,
      invitee,
      history,
      reply,
      indexes.index,
    ]) {
      pod.restore(original);
      pod.get(file).etag = 'W/"weak"';
      await expect(access.deleteHostedEvent(plan, guard), file).rejects.toThrow();
      expect(pod.writes).toEqual([]);
    }
    for (const lost of [paths.log, paths.eventUrl]) {
      pod.restore(original);
      pod.remove(lost);
      await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
    }
    for (const file of [request, brief]) {
      pod.restore(original);
      pod.put(file, "A late change");
      await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
      pod.restore(original);
      await pod.policy(file);
      await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
    }
    for (const invalid of [
      { publication: "published" as const },
      { organizer: helperOne },
      { guestListVisible: true },
    ]) {
      pod.restore(original);
      const tags = await stored(pod, invalid);
      await expect(access.deleteHostedEvent({ ...plan, ...tags }, guard)).rejects.toThrow();
    }
    pod.restore(original);
    await pod.policy(paths.base, rights("authenticated", ["read"], "members"));
    await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
    expect(pod.writes).toEqual([]);
  }, 90000);

  it("refuses a disappearing or truncated private index before the first delete", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    const before = structuredClone(pod.files);
    for (const fault of ["missing", "short"]) {
      pod.restore(before);
      pod.hooks.before = ({ url, method }) => {
        if (url !== indexes.index || method !== "GET") return;
        if (fault === "missing") return new Response(null, { status: 404 });
        const file = pod.get(url);
        return new Response(file.body, {
          headers: {
            "content-type": "text/turtle",
            "content-length": String(new TextEncoder().encode(file.body).length + 1),
            etag: file.etag,
          },
        });
      };
      await expect(access.deleteHostedEvent(plan, guard), fault).rejects.toThrow();
      expect(pod.writes).toEqual([]);
      expect(pod.get(indexes.index).body).toContain(paths.eventUrl);
      expect(pod.get(indexes.index).body).toContain(otherEvent);
    }
  }, 30000);

  it("does not confuse a hidden private index body with a successful unregister", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    pod.hooks.before = ({ url, method }) => {
      if (url === indexes.index && method === "GET" && !pod.files.has(paths.eventUrl))
        return new Response(null, { status: 404 });
    };
    await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
    expect(pod.files.has(paths.log)).toBe(true);
    expect(pod.get(indexes.index).body).toContain(paths.eventUrl);
    pod.hooks.before = undefined;
    await access.deleteHostedEvent(plan, guard);
    await assertDeleted(pod);
  }, 30000);

  it("keeps the invitation and log if a broken pointer hides the private registration", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    const original = structuredClone(pod.files);
    for (const url of [profile, indexes.prefs]) {
      pod.restore(original);
      pod.put(url, await profileCard());
      await expect(access.deleteHostedEvent(plan, guard), url).rejects.toThrow();
      expect(pod.writes).toEqual([]);
      expect(pod.get(indexes.index).body).toContain(paths.eventUrl);
      expect(pod.files.has(paths.log)).toBe(true);
    }
    pod.restore(original);
    await access.deleteHostedEvent(plan, guard);
    await assertDeleted(pod);
  }, 30000);

  it("keeps the log if the approved private index changes after deleting the invitation", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    const original = pod.get(profile).body;
    const replacement = await profileCard([SOLID.privateTypeIndex, `${settings}other.ttl`]);
    pod.hooks.after = ({ url, method }) => {
      if (url === paths.eventUrl && method === "DELETE") pod.put(profile, replacement);
    };
    await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
    expect(pod.get(indexes.index).body).toContain(paths.eventUrl);
    expect(pod.get(paths.log).etag).toBe(plan.logEtag);
    pod.hooks.after = undefined;
    const reopened = createHostingAccess(pod.config, paths.eventUrl);
    await expect(reopened.deleteHostedEvent(plan, guard)).rejects.toThrow();
    expect(pod.get(paths.log).etag).toBe(plan.logEtag);
    pod.put(profile, original);
    await access.deleteHostedEvent(plan, guard);
    await assertDeleted(pod);
  }, 30000);

  it("removes a reachable legacy private registration without creating an unused index", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    const custom = `${settings}legacy.ttl`;
    pod.put(profile, await profileCard([SOLID.privateTypeIndex, custom]));
    pod.remove(indexes.index);
    pod.remove(indexes.prefs);
    for (const instance of [paths.eventUrl, otherEvent])
      await typeIndex(pod).register(entities.Event.typeIri, { instance }, { index: "private" });
    pod.reset();
    await access.deleteHostedEvent(plan, guard);
    expect(pod.files.has(indexes.index)).toBe(false);
    expect(pod.writes.filter((write) => write.method === "PUT").map((w) => w.url)).toEqual([
      custom,
    ]);
    await assertDeleted(pod);
  }, 30000);

  it("keeps the log when unregister is refused and finishes without the invitation", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard } = pod;
    pod.hooks.before = ({ url, method }) =>
      url === indexes.index && method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await expect(access.deleteHostedEvent(plan, guard)).rejects.toThrow();
    expect(pod.files.has(paths.eventUrl)).toBe(false);
    expect(pod.get(paths.log).etag).toBe(plan.logEtag);
    expect(pod.get(indexes.index).body).toContain(paths.eventUrl);
    pod.hooks.before = undefined;
    await access.deleteHostedEvent(plan, guard);
    await assertDeleted(pod);
  }, 30000);

  it("stops on a concurrent edit, stale log, new membership, refused guard or a server that ignored DELETE", async () => {
    const pod = await readyToDelete(model);
    const { access, paths, plan, guard, request, history, brief, folder } = pod;
    const original = structuredClone(pod.files);
    const foreign = `${paths.hosting}another-document`;
    for (const race of [
      "changed",
      "concurrent",
      "ignored",
      "new",
      "log",
      "guard",
      "grant",
      "orphan",
    ]) {
      pod.restore(original);
      pod.reset();
      pod.hooks.before = ({ url, method }) => {
        if (url !== brief || method !== "DELETE") return;
        if (race === "changed") pod.put(history, "Edited after review");
        if (race === "concurrent") pod.put(brief, "Changed immediately before deletion");
        if (race === "ignored") return new Response(null, { status: 204 });
        if (race === "new") pod.put(foreign, "Keep");
        if (race === "log") pod.touch(paths.log);
      };
      pod.hooks.after = async ({ url, method }) => {
        if (url === brief && method === "DELETE") {
          if (race === "grant") await pod.policy(request, rights(helperOne, ["read", "write"]));
          if (race === "orphan") await pod.policy(brief, rights(helperOne, ["read"]));
        }
      };
      await expect(
        access.deleteHostedEvent(plan, (step) => {
          if (race === "guard" && step.url === folder) throw new Error("Signed out");
          guard(step);
        }),
        race,
      ).rejects.toThrow();
      if (race === "changed") expect(pod.get(history).body).toBe("Edited after review");
      if (race === "concurrent" || race === "ignored") expect(pod.files.has(brief)).toBe(true);
      if (race === "new") expect(pod.get(foreign).body).toBe("Keep");
      if (race === "grant" || race === "log") expect(pod.files.has(request)).toBe(true);
      expect(pod.files.has(paths.eventUrl)).toBe(true);
      expect(pod.files.has(paths.log)).toBe(true);
    }
  }, 90000);
});

const sdk = createRequire(import.meta.resolve("@jeswr/pod-access"));
const factory: DataFactory = sdk("n3").DataFactory;
async function profileCard(...links: [string, string][]) {
  const { Agent } = sdk("@solid/object");
  const { OptionalAs, NamedNodeFrom } = sdk("@rdfjs/wrapper");
  const graph = parseRdfSync("");
  const me = new Agent(host, graph, factory);
  me.pimStorage.add(storageRoot);
  for (const [property, value] of links)
    OptionalAs.object(me, property, value, NamedNodeFrom.string);
  return serialize(graph);
}

describe("server discovery and the precise scope of access evidence", () => {
  it("returns the verified CSS host on the exact assignment path, using only the public transport", async () => {
    const pod = await offer("wac");
    pod.put(profile, await profileCard());
    pod.reset();
    const signal = new AbortController().signal;
    const result = await verifyHostedOwner(pod.assignment.brief, pod.fetch, signal);
    expect(result).toEqual({ ...hostedTarget(pod.assignment.brief), owner: host });
    expect(pod.writes).toEqual([]);
    for (const call of pod.reads) {
      expect(call.init.credentials).toBe("omit");
      expect(call.headers.has("authorization")).toBe(false);
      expect(call.url).not.toBe(pod.assignment.request);
      expect(call.url).not.toBe(pod.assignment.brief);
    }
  });
  it("walks CSS ACP above a path pod to the origin and rejects a new top-level matcher or unknown ancestor", async () => {
    const pod = await hostingPod("acp");
    const paths = hostingPaths(root, eventId);
    for (const url of [
      root,
      `${root}hosted/`,
      paths.base,
      paths.folder,
      paths.hosting,
      paths.log,
    ]) {
      pod.put(url);
      await pod.policy(url);
    }
    const publicProbe = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      expect(String(input)).toMatch(/^https:\/\/host\.example\/alice\/[\da-f-]+$/);
      expect(init).toMatchObject({
        credentials: "omit",
        method: "HEAD",
        cache: "no-store",
        redirect: "manual",
      });
      return new Response(null, { status: 403 });
    });
    vi.stubGlobal("fetch", publicProbe);
    try {
      const nested = createHostingAccess({ ...pod.config, storageRoot: root }, paths.eventUrl);
      const native = `<${root}.acr>; rel="${ACP}accessControl", <http://www.w3.org/ns/pim/space#Storage>; rel="type", <http://www.w3.org/ns/ldp#Container>; rel="type"`;
      pod.hooks.after = ({ url, method }, response) => {
        if (url === root && method === "HEAD") response?.headers.set("link", native);
      };
      expect(await nested.checkPrivate(paths.log)).toBe(pod.get(paths.log).etag);
      expect(publicProbe).toHaveBeenCalled();
      expect(
        pod.reads.filter((r) => !r.url.startsWith(root)).map((r) => [r.method, r.url]),
      ).toEqual([
        ["HEAD", storageRoot],
        ["GET", `${storageRoot}.acr`],
      ]);
      await pod.policy(storageRoot, rights(stranger, ["read"], "members"));
      await expect(nested.checkPrivate(paths.log)).rejects.toThrow();
      await pod.policy(storageRoot, rights(guest, ["control"]));
      await expect(nested.checkPrivate(paths.log)).rejects.toThrow();
      pod.hooks.before = ({ url }) =>
        url === `${storageRoot}.acr` ? new Response(null, { status: 403 }) : undefined;
      await expect(nested.checkPrivate(paths.log)).rejects.toThrow();
      expect(pod.writes).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe.each(models)("%s evidence boundaries", (model) => {
  it("supports an older private profile pointer without preferences, refusing public aliases and unrelated destinations", async () => {
    const pod = await draft(model);
    await stored(pod);
    const pointer: [string, string] = [SOLID.privateTypeIndex, indexes.index];
    for (const links of [
      [pointer, [SOLID.publicTypeIndex, indexes.index]],
      [[SOLID.privateTypeIndex, pod.paths.log]],
      [[SOLID.privateTypeIndex, otherEvent]],
      [[SOLID.privateTypeIndex, indexes.index + pod.suffix]],
      [[SOLID.privateTypeIndex, `${settings}prefs.ttl/`]],
    ]) {
      pod.put(profile, await profileCard(...(links as [string, string][])));
      await expect(pod.access.register(pod.guard)).rejects.toThrow();
      expect(pod.writes).toEqual([]);
    }
    pod.put(profile, await profileCard(pointer));
    await pod.access.register(pod.guard);
    expect(pod.files.has(indexes.prefs)).toBe(false);
    expect(pod.writes.every((w) => [indexes.index, settings].includes(w.url))).toBe(true);
    expect(await registrations(pod)).toEqual([{ location: pod.paths.eventUrl, source: "private" }]);
  }, 30000);

  it("distinguishes actual zero-length responses from missing, partial or truncated data", async () => {
    const pod = await offer(model);
    const { access, assignment, paths } = pod;
    for (const problem of [
      "no-type",
      "partial",
      "truncated",
      "short",
      "oversized",
      "invalid-utf8",
    ]) {
      const fresh = await offer(model);
      fresh.hooks.after = ({ url, method }, response) => {
        if (url !== assignment.brief || method !== "GET" || !response) return;
        if (problem === "no-type") response.headers.delete("content-type");
        if (problem === "partial") response.headers.set("content-range", "bytes 0-0/5000");
        if (problem === "short") response.headers.set("content-length", "800");
        if (problem === "truncated") {
          response.headers.set("content-length", "42");
          return new Response(null, { headers: response.headers });
        }
        if (problem === "oversized")
          return new Response(" ".repeat(1025), { headers: response.headers });
        if (problem === "invalid-utf8")
          return new Response(new Uint8Array([255]), { headers: response.headers });
      };
      await expect(fresh.grant(), problem).rejects.toThrow();
      expect(fresh.writes).toEqual([]);
    }
    pod.hooks.after = ({ url, method }, response) => {
      if (url === assignment.brief && method === "GET") {
        response?.headers.set("content-length", "0");
        return new Response(null, { headers: response?.headers });
      }
    };
    await pod.grant();
    expect(await access.assignmentRights(idA, helperOne)).toMatchObject({
      brief: { url: paths.assignment(idA).brief },
    });
  }, 30000);

  it("accepts a complete listing without links or one with 'next' only inside a target address", async () => {
    const pod = await draft(model);
    const { access, paths, guard } = pod;
    pod.hooks.after = ({ url, method }, response) => {
      if (method !== "GET" || !url.endsWith("/")) return;
      if (url === paths.folder) response?.headers.delete("link");
      else response?.headers.append("link", '<https://host.example/next/page>; rel="describedby"');
    };
    await access.prepareEvent(guard);
    expect(pod.writes).toHaveLength(0);
  }, 30000);
});

describe.each(models)("%s damaged retirement evidence", (model) => {
  it("withdraws unexpected access even if a stale seal or securing mark remains, without reading the request", async () => {
    const pod = await offer(model);
    const {
      assignment: { brief, request },
      access,
      guard,
      suffix,
    } = pod;
    await pod.grant();
    pod.put(brief, "A private offer");
    pod.put(request, "Unsafe", "application/octet-stream");
    const options = {
      model,
      root: storageRoot,
      webId: host,
      fetch: pod.fetch,
      implementation: "css" as const,
    };
    await sealAccess(brief, options);
    const prior = await readGrants(request, options);
    const changed = await setGrants([request], prior.grants, {
      ...options,
      ownOnly: true,
      securing: true,
      expected: prior,
    });
    expect(changed.failed).toEqual([]);
    expect((await observed(pod, brief)).sealed).toBe(true);
    expect((await observed(pod, request)).securing).toBe(true);
    await expect(access.checkRetired(idA)).rejects.toThrow();
    await expect(access.assignmentRights(idA, helperOne)).rejects.toThrow();
    const compromised = structuredClone(pod.files);
    for (const interrupt of [false, true]) {
      pod.restore(compromised);
      pod.reset();
      pod.hooks.before = ({ url, method }) => {
        if (method === "GET" && url === request && pod.get(request).body)
          throw new Error("Read the request before clearing");
      };
      if (interrupt) {
        pod.hooks.after = ({ method, url }) => {
          if (method === "PUT" && url === brief + suffix && pod.writes.length === 1)
            throw new Error("Lost response");
        };
        await expect(access.retireAssignment(idA, guard)).rejects.toThrow();
        pod.hooks.after = undefined;
      }
      await access.retireAssignment(idA, guard);
      await ended(pod, idA);
      expect(pod.steps.every((step) => !step.grant)).toBe(true);
      assertSteps(pod);
    }
  }, 30000);
  it("keeps the seal intact and forces a new version if a pending grant could match a sealed policy again", async () => {
    const pod = await offer(model);
    const { access, guard } = pod;
    await pod.grant();
    const grant = pod.steps[0];
    if (!grant?.ifMatch) throw new Error("Missing original grant");
    await access.retireAssignment(idA, guard, [grant]);
    pod.get(grant.url).etag = grant.ifMatch;
    await expect(access.checkRetired(idA, [grant])).rejects.toThrow();
    pod.reset();
    await access.retireAssignment(idA, guard, [grant]);
    expect(pod.steps).toEqual([
      { method: "PUT", target: grant.target, url: grant.url, ifMatch: grant.ifMatch },
    ]);
    expect(pod.get(grant.url).etag).not.toBe(grant.ifMatch);
    await access.checkRetired(idA, [grant]);
    await ended(pod, idA);
  }, 30000);
});

describe.each(models)("%s last checks before widening", (model) => {
  it("blocks a replacement between confirmation and the role engine's final read before guest Read or Append", async () => {
    for (const stage of ["viewer", "commenter"] as const) {
      for (const target of ["eventUrl", "replies"] as const) {
        const pod = await draft(model);
        const { paths, access, guard } = pod;
        let confirmed = await access.guestRights();
        if (stage === "commenter")
          confirmed = await access.setGuestRights(guest, "viewer", confirmed, guard);
        pod.reset();
        let replaced = false;
        pod.hooks.after = ({ url, method }) => {
          if (!replaced && url === paths[target] && method === "HEAD") {
            // The decision and the first raw proof saw the old version. The
            // subsequent policy read sees unchanged ACLs on new content.
            replaced = true;
            pod.touch(url);
          }
        };
        await expect(
          access.setGuestRights(guest, stage, confirmed, guard),
          target,
        ).rejects.toThrow();
        expect(replaced).toBe(true);
        expect(pod.writes).toEqual([]);
        expect(pod.steps).toEqual([]);
      }
    }
  }, 30000);

  it("never exposes a replaced empty file while planning an offer, even with identical policy versions", async () => {
    for (const field of ["brief", "request"] as const) {
      const pod = await offer(model);
      const target = pod.assignment[field];
      let replaced = false;
      pod.hooks.after = ({ url, method }) => {
        if (!replaced && url === target && method === "GET") {
          replaced = true;
          pod.put(url, "Changed while granting");
        }
      };
      await expect(pod.grant()).rejects.toThrow();
      expect(replaced).toBe(true);
      expect(pod.writes).toEqual([]);
      expect(pod.steps).toEqual([]);
      expect(pod.get(target).body).toBe("Changed while granting");
    }
  }, 30000);

  it("rechecks the request and private folders before granting briefing access", async () => {
    for (const race of ["request", "folder", "policy"]) {
      const pod = await offer(model);
      const { brief, request, folder } = pod.assignment;
      let earlier = false,
        replaced = false;
      pod.hooks.after = async ({ url, method }) => {
        if (url === pod.empty.request.control && method === "PUT") earlier = true;
        if (earlier && !replaced && url === brief && method === "GET") {
          replaced = true;
          if (race === "request") pod.put(request, "Premature reply");
          if (race === "folder") await pod.policy(folder, rights(guest, ["read"]));
          if (race === "policy") await pod.policy(request, rights(stranger, ["read", "write"]));
        }
      };
      await expect(pod.grant(), race).rejects.toThrow();
      expect(replaced).toBe(true);
      expect(pod.steps.map((step) => step.target)).toEqual([request]);
      expect((await observed(pod, brief)).resource).toEqual([manager]);
    }
  }, 30000);
});
