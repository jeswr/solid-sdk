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
    pod.hooks.before = ({ url, method }) => {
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

  it("does not recreate a deleted request, accept an orphaned policy or mistake a missing briefing for retirement", async () => {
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
    const next = await offer(model);
    await next.grant();
    next.remove(brief);
    await expect(next.access.checkRetired(idA)).rejects.toThrow();
    await next.access.retireAssignment(idA, next.guard);
    expect(next.files.has(brief)).toBe(false);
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
