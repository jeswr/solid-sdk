// AUTHORED-BY Codex GPT-6.3-Astra
import { type AuthFetch, StorageError } from "@jeswr/storage-client";
import { createLwsBackend } from "@jeswr/storage-client/lws";
import { describe, expect, it, vi } from "vitest";
import { lwsSetup } from "../../test/lws-roles-helpers.js";
import { required } from "../../test/roles-helpers.js";
import { createAccessClient } from "../index.js";
import {
  decideLwsRequest,
  listLwsRequests,
  MAX_LWS_REQUESTS,
  readLwsGrants,
  setLwsGrants,
} from "./index.js";

const bob = "https://id.example/bob";
const carol = "https://id.example/carol";
const allowPartial = { allowPartial: true } as const;

// Memory storage picks random member names. Pin the service order for boundary tests.
function listGrantsInOrder(s: Awaited<ReturnType<typeof lwsSetup>>, ids: string[]) {
  s.storage.listAll.mockImplementation(async function* () {
    for (const url of ids)
      yield { url, kind: "resource", contentType: null, size: null, modified: null, types: [] };
  });
}

describe("explicit partial LWS listings", () => {
  it("preserves both sides of a malformed request and flags containers without granting from them", async () => {
    const s = await lwsSetup();
    const client = createAccessClient(s.options);
    const ask = (access: unknown[]) => s.seed(s.doc(access, "AccessRequest"), s.requests);
    const first = await ask([s.policy(bob, [s.target, s.other])]);
    const bad = await ask([s.policy(), s.policy(carol, [s.other], ["unknown"])]);
    const box = (await s.memory.create(s.requests, null, { kind: "container" })).url;
    const last = await ask([s.policy(carol, [s.other], ["modify"])]);
    await expect(client.requests()).rejects.toBeInstanceOf(StorageError);
    const listing = await client.requests(allowPartial);
    expect(listing.partial).toBe(true);
    expect(listing.truncated).toBe(false);
    expect(listing.requests).toHaveLength(3);
    expect(listing.requests).toEqual(
      expect.arrayContaining([
        { id: first, target: s.target, agent: bob, modes: ["read"] },
        { id: first, target: s.other, agent: bob, modes: ["read"] },
        { id: last, target: s.other, agent: carol, modes: ["write"] },
      ]),
    );
    expect(listing.issues).toHaveLength(2);
    expect(listing.issues).toEqual(
      expect.arrayContaining([
        { id: bad, reason: "unreadable" },
        { id: box, reason: "container" },
      ]),
    );
    const roles = await listLwsRequests(s.options);
    expect(roles.partial).toBe(true);
    expect(roles.issues).toEqual(listing.issues);
    expect(roles.requests).toContainEqual(
      expect.objectContaining({ id: bad, status: "unreadable" }),
    );
    expect(s.storage.create).not.toHaveBeenCalled();
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  it("caps the opt-in raw listing and reports the omitted records", async () => {
    const s = await lwsSetup();
    for (let i = 0; i <= MAX_LWS_REQUESTS; i++)
      await s.seed(s.doc([s.policy()], "AccessRequest"), s.requests);
    const listing = await createAccessClient(s.options).requests(allowPartial);
    expect(listing).toMatchObject({ partial: true, truncated: true, issues: [] });
    expect(listing.requests).toHaveLength(MAX_LWS_REQUESTS);
    expect(s.storage.read).toHaveBeenCalledTimes(MAX_LWS_REQUESTS);
  });

  it("caps the grant display without limiting a strict read or accepting a truncated baseline", async () => {
    const s = await lwsSetup();
    for (let i = 0; i <= MAX_LWS_REQUESTS; i++) await s.seed();
    const snapshot = await readLwsGrants(s.target, { ...s.options, ...allowPartial });
    expect(snapshot).toMatchObject({ partial: true, truncated: true, issues: [] });
    expect(snapshot.grants).toHaveLength(MAX_LWS_REQUESTS);
    // The first omitted record has to be decoded to establish that it is relevant.
    expect(s.storage.read).toHaveBeenCalledTimes(MAX_LWS_REQUESTS + 1);
    const strict = await readLwsGrants(s.target, s.options);
    expect(strict.grants).toHaveLength(MAX_LWS_REQUESTS + 1);
    expect(strict.version).not.toBe(snapshot.version);
    const result = await setLwsGrants([s.target], [], { ...s.options, expected: snapshot });
    expect(result.failed).toMatchObject([{ error: { code: "conflict" } }]);
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  it("finds the resource and its comments after more than 100 unrelated grants", async () => {
    const s = await lwsSetup();
    const ids = [];
    for (let i = 0; i < 105; i++) ids.push(await s.seed(s.doc([s.policy(bob, [s.other])])));
    const source = await s.seed(s.doc([s.policy(bob, [s.other, s.target])]));
    const comments = await s.seed(
      s.doc([s.policy(bob, [s.comments], ["create"]), s.policy(carol, [s.comments], ["create"])]),
    );
    listGrantsInOrder(s, [...ids, source, comments]);
    const options = { ...s.options, commentsContainer: s.comments, kind: "document" as const };
    const display = { ...options, ...allowPartial };
    const pending = readLwsGrants(s.target, display);
    display.commentsContainer = s.other;
    const snapshot = await pending;
    expect(snapshot).toMatchObject({
      partial: false,
      truncated: false,
      issues: [],
      grants: [{ source, role: "commenter", agent: { type: "webid", id: bob } }],
      unshown: [{ agent: { type: "webid", id: carol }, reason: "comments-only" }],
    });
    expect(snapshot).toEqual({
      ...(await readLwsGrants(s.target, options)),
      partial: false,
      truncated: false,
      issues: [],
    });
  });

  it("counts a matching envelope once and truncates only on a further relevant grant", async () => {
    const s = await lwsSetup();
    const ids = [await s.seed(s.doc([s.policy(bob, [s.target, s.comments])]))];
    for (let i = 1; i < 100; i++) ids.push(await s.seed());
    ids.push(await s.seed(s.doc([s.policy(bob, [s.other])])));
    const options = { ...s.options, commentsContainer: s.comments, ...allowPartial };
    listGrantsInOrder(s, ids);
    const atLimit = await readLwsGrants(s.target, options);
    expect(atLimit.grants).toHaveLength(100);
    expect(atLimit).toMatchObject({
      partial: false,
      truncated: false,
      issues: [],
      unshown: [{ agent: { type: "webid", id: bob }, reason: "comments-only" }],
    });
    const bad = await s.seed({ bad: true });
    ids.unshift(bad);
    const incomplete = await readLwsGrants(s.target, options);
    expect(incomplete.grants).toEqual(atLimit.grants);
    expect(incomplete).toMatchObject({
      partial: true,
      truncated: false,
      issues: [{ id: bad, reason: "unreadable" }],
    });
    ids.push(await s.seed(s.doc([s.policy(carol, [s.comments], ["create"])])));
    const over = await readLwsGrants(s.target, options);
    expect(over).toMatchObject({ partial: true, truncated: true });
    expect(over.unshown).toEqual(atLimit.unshown);
    expect(over.grants).toEqual(atLimit.grants);
  });

  it("bounds a stream of distinct unrelated grants and marks the empty result unknown", async () => {
    const s = await lwsSetup();
    const ids = [];
    const unrelated = s.doc([s.policy(bob, [s.other])]);
    for (let i = 0; i < 1_001; i++) ids.push(await s.seed(unrelated));
    listGrantsInOrder(s, ids);
    const snapshot = await readLwsGrants(s.target, { ...s.options, ...allowPartial });
    expect(snapshot).toMatchObject({
      grants: [],
      issues: [],
      truncated: true,
      partial: true,
      version: "partial",
    });
    expect(s.storage.read).toHaveBeenCalledTimes(1_000);
  });

  it("retains partial-read evidence when a page fails after only unrelated grants", async () => {
    const s = await lwsSetup();
    await s.seed(s.doc([s.policy(bob, [s.other])]));
    s.storage.listAll.mockImplementation(async function* (url) {
      yield* s.memory.listAll(url);
      throw new Error("page failed");
    });
    const snapshot = await readLwsGrants(s.target, { ...s.options, ...allowPartial });
    expect(snapshot).toMatchObject({
      grants: [],
      issues: [{ reason: "listing-failed" }],
      truncated: false,
      partial: true,
    });
  });

  it("stops a stream of duplicate grants at the issue limit and preserves the known role", async () => {
    const s = await lwsSetup();
    const id = await s.seed();
    let yielded = 0;
    s.storage.listAll.mockImplementation(async function* (url) {
      for await (const entry of s.memory.listAll(url)) {
        for (let i = 0; i < MAX_LWS_REQUESTS + 5; i++) {
          yielded++;
          yield entry;
        }
      }
    });
    const snapshot = await readLwsGrants(s.target, { ...s.options, ...allowPartial });
    expect(snapshot).toMatchObject({
      partial: true,
      truncated: true,
      grants: [{ source: id, role: "viewer" }],
    });
    expect(snapshot.issues).toHaveLength(MAX_LWS_REQUESTS);
    expect(snapshot.issues[0]).toEqual({ id, reason: "duplicate" });
    expect(yielded).toBe(MAX_LWS_REQUESTS + 2);
    expect(s.storage.read).toHaveBeenCalledTimes(1);
  });

  it("distinguishes a duplicate at the record limit from another unread request", async () => {
    const s = await lwsSetup();
    for (let i = 0; i < MAX_LWS_REQUESTS; i++)
      await s.seed(s.doc([s.policy()], "AccessRequest"), s.requests);
    s.storage.listAll.mockImplementation(async function* (url) {
      yield* s.memory.listAll(url);
      for await (const entry of s.memory.listAll(url)) {
        yield entry;
        break;
      }
    });
    const listing = await listLwsRequests(s.options);
    expect(listing.requests).toHaveLength(MAX_LWS_REQUESTS);
    expect(listing).toMatchObject({
      partial: true,
      truncated: false,
      issues: [{ id: listing.requests[0]?.id, reason: "duplicate" }],
    });
    expect(s.storage.read).toHaveBeenCalledTimes(MAX_LWS_REQUESTS);
  });

  it("reports truncation if a page fails just as the issue budget is exhausted", async () => {
    const s = await lwsSetup();
    await s.seed();
    s.storage.listAll.mockImplementation(async function* (url) {
      for await (const entry of s.memory.listAll(url))
        for (let i = 0; i <= MAX_LWS_REQUESTS; i++) yield entry;
      throw new Error("page failed");
    });
    const snapshot = await readLwsGrants(s.target, { ...s.options, ...allowPartial });
    expect(snapshot).toMatchObject({
      partial: true,
      truncated: true,
      grants: [{ role: "viewer" }],
    });
    expect(snapshot.issues).toHaveLength(MAX_LWS_REQUESTS);
  });

  it("bounds invalid members even when they would never consume the read budget", async () => {
    const s = await lwsSetup();
    await s.seed(s.doc([s.policy()], "AccessRequest"), s.requests);
    s.storage.listAll.mockImplementation(async function* (url) {
      for await (const entry of s.memory.listAll(url)) {
        for (let i = 0; i < MAX_LWS_REQUESTS; i++) yield { ...entry, url };
        yield entry;
      }
    });
    const listing = await listLwsRequests(s.options);
    expect(listing).toMatchObject({ partial: true, truncated: true, requests: [] });
    expect(listing.issues).toHaveLength(MAX_LWS_REQUESTS);
    expect(s.storage.read).not.toHaveBeenCalled();
  });

  it("does not fetch invalid members or repeat reads, and never echoes an unsafe URL", async () => {
    const s = await lwsSetup();
    const good = await s.seed(s.doc([s.policy()], "AccessRequest"), s.requests);
    const foreign = "https://elsewhere.example/foreign";
    s.storage.listAll.mockImplementation(async function* (url) {
      for await (const entry of s.memory.listAll(url)) {
        yield { ...entry, url: foreign };
        yield { ...entry, url };
        yield entry;
        yield entry;
      }
    });
    const listing = await listLwsRequests(s.options);
    expect(listing.requests).toMatchObject([{ id: good, status: "pending" }]);
    expect(listing).toMatchObject({
      partial: true,
      truncated: false,
      issues: [
        { reason: "invalid-member" },
        { reason: "invalid-member" },
        { id: good, reason: "duplicate" },
      ],
    });
    expect(JSON.stringify(listing)).not.toContain(foreign);
    expect(s.storage.read.mock.calls.map(([url]) => url)).toEqual([good]);
    await expect(createAccessClient(s.options).requests()).rejects.toMatchObject({ code: "scope" });
  });

  it("keeps earlier pages when a real backend rejects a malformed next page", async () => {
    const s = await lwsSetup();
    const member = `${s.requests}valid`;
    const next = `${s.requests}?page=2`;
    const fetch = vi.fn<AuthFetch>(async (input) => {
      const url = String(input);
      const headers = new Headers({ "content-type": "application/lws+json" });
      if (url === member) return Response.json(s.doc([s.policy()], "AccessRequest"), { headers });
      if (url === s.requests) headers.set("link", `<${next}>; rel="next"`);
      return Response.json(
        { type: "Container", items: url === next ? [{ id: 3 }] : [{ id: member }] },
        { headers },
      );
    });
    const storage = createLwsBackend({
      root: s.storage.root,
      storage: s.options.storageId,
      features: s.storage.features,
      fetch,
    });
    const options = { ...s.options, storage };
    const listing = await listLwsRequests(options);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([s.requests, member, next]);
    expect(listing).toMatchObject({
      requests: [{ id: member, status: "pending" }],
      partial: true,
      truncated: false,
      issues: [{ reason: "listing-failed" }],
    });
    await expect(createAccessClient(options).requests()).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  it("propagates failure to open the service even for a display read", async () => {
    const s = await lwsSetup();
    s.storage.listAll.mockImplementation(() => {
      throw new Error("service offline");
    });
    await expect(listLwsRequests(s.options)).rejects.toThrow("service offline");
    await expect(readLwsGrants(s.target, { ...s.options, ...allowPartial })).rejects.toThrow(
      "service offline",
    );
  });

  it("keeps known roles and unshown agents, but never uses an incomplete grant listing to edit", async () => {
    const s = await lwsSetup();
    const good = await s.seed();
    const bad = await s.seed({ bad: true });
    await s.seed(s.doc([s.policy(carol, [s.comments], ["create"])]));
    const options = { ...s.options, commentsContainer: s.comments };
    const client = createAccessClient({ ...options, identity: () => bob });
    await expect(readLwsGrants(s.target, options)).rejects.toBeInstanceOf(StorageError);
    const snapshot = await readLwsGrants(s.target, { ...options, ...allowPartial });
    expect(snapshot).toMatchObject({
      partial: true,
      issues: [{ id: bad, reason: "unreadable" }],
      grants: [{ source: good, role: "viewer", agent: { type: "webid", id: bob } }],
      unshown: [{ agent: { type: "webid", id: carol }, reason: "comments-only" }],
    });
    await expect(client.effective(s.target)).rejects.toBeInstanceOf(StorageError);
    await expect(client.revoke(s.target, bob)).rejects.toBeInstanceOf(StorageError);
    expect((await setLwsGrants([s.target], [], options)).failed).toHaveLength(1);
    await s.seed(s.doc([s.policy()], "AccessRequest"), s.requests);
    const [request] = (await listLwsRequests(options)).requests;
    await expect(
      decideLwsRequest(required(request), { approve: true }, options),
    ).rejects.toBeInstanceOf(StorageError);
    expect(s.storage.create).not.toHaveBeenCalled();
    expect(s.storage.delete).not.toHaveBeenCalled();

    // A fresh complete read can have exactly the same relevant validators as the partial one.
    await s.memory.delete(bad, { ifMatch: required((await s.memory.read(bad)).etag ?? undefined) });
    const full = await readLwsGrants(s.target, { ...options, ...allowPartial });
    expect(full).toMatchObject({
      partial: false,
      issues: [],
      grants: snapshot.grants,
      unshown: snapshot.unshown,
    });
    expect(full.version).toBe((await readLwsGrants(s.target, options)).version);
    expect(snapshot.version).not.toBe(full.version);
    for (const expected of [snapshot, { [s.target]: snapshot.version }]) {
      const write = await setLwsGrants([s.target], [], { ...options, expected });
      expect(write.failed).toMatchObject([{ error: { code: "conflict" } }]);
    }
    expect(s.storage.delete).not.toHaveBeenCalled();
  });

  it("marks an empty projection unknown when the only grant record could not be read", async () => {
    const s = await lwsSetup();
    const id = await s.seed();
    s.storage.read.mockRejectedValueOnce(new Error("offline"));
    expect(await readLwsGrants(s.target, { ...s.options, ...allowPartial })).toMatchObject({
      partial: true,
      grants: [],
      unshown: [],
      issues: [{ id, reason: "unreadable" }],
    });
  });
});
