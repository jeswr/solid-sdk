// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";
import { createAccessClient } from "@jeswr/pod-access";
import { addGrant, readGrants, removeGrant } from "@jeswr/pod-access/roles";
import { container, text } from "./case-helpers.js";
import { serviceAbsent } from "./optional-cases.js";
import { expectStorageError } from "./testing.js";
import type { ConformanceCase, RunningTarget, SupportProbe } from "./types.js";

const FRIEND = "https://identity.example/bob#me";
const PURPOSE = "https://purpose.example/collaboration";

function lwsAccess(target: RunningTarget, identity = target.webId) {
  return createAccessClient({
    storage: target.storage,
    storageId: target.root,
    identity: () => identity,
  });
}

function roleOptions(target: RunningTarget) {
  return { fetch: target.fetch, root: target.root, webId: target.webId, kind: "resource" as const };
}

/** Share read with one agent through the model the storage uses; returns the matching revoke. */
async function shareRead(target: RunningTarget, url: string, agent: string) {
  if (target.storage.protocol === "lws") {
    const client = lwsAccess(target);
    const shared = await client.share(url, { agent, modes: ["read"] }, {});
    assert(shared.id, "An LWS grant must have a server-assigned identifier");
    return () => client.revoke(url, shared.id as string);
  }
  const options = roleOptions(target);
  const who = { type: "webid" as const, id: agent };
  const added = await addGrant(
    [url],
    { agent: who, role: "viewer", inherited: false, source: "" },
    options,
  );
  assert.deepEqual(added.failed, []);
  return async () => {
    assert.deepEqual((await removeGrant([url], who, options)).failed, []);
  };
}

/** Whether the storage lists a read grant for the agent on exactly this resource. */
async function listed(target: RunningTarget, url: string, agent: string): Promise<boolean> {
  if (target.storage.protocol === "lws")
    return (await lwsAccess(target).grants(url)).some(
      (entry) => entry.agent === agent && entry.modes.length === 1 && entry.modes[0] === "read",
    );
  return (await readGrants(url, roleOptions(target))).grants.some(
    (entry) =>
      entry.agent.type === "webid" &&
      entry.agent.id === agent &&
      entry.role === "viewer" &&
      !entry.inherited,
  );
}

const shareRevoke: ConformanceCase = {
  id: "SC-ACCESS-share-listing-revoke",
  requires: [],
  async run(target) {
    const parent = await container(target, "access-share");
    const item = await text(target.storage, parent);
    const other = await text(target.storage, parent, "other.txt");
    assert.equal(await listed(target, item.url, FRIEND), false);
    const revoke = await shareRead(target, item.url, FRIEND);
    assert.equal(await listed(target, item.url, FRIEND), true);
    // The grant is for one resource: neither its sibling nor its container gains it.
    assert.equal(await listed(target, other.url, FRIEND), false);
    if (target.storage.protocol === "lws") {
      // Effective access is derived from the listing, for the grantee and for nobody else.
      assert.deepEqual(await lwsAccess(target, FRIEND).effective(item.url), {
        me: ["read"],
        public: [],
      });
      assert.deepEqual(await lwsAccess(target).effective(item.url), { me: [], public: [] });
    } else {
      // WAC-Allow still reports the owner's full control after sharing.
      const allow = (await target.storage.head(item.url)).allow;
      assert(allow?.read && allow.write && allow.control, "The owner must keep control");
    }
    await revoke();
    assert.equal(await listed(target, item.url, FRIEND), false);
    if (target.storage.protocol === "lws")
      assert.deepEqual(await lwsAccess(target, FRIEND).effective(item.url), {
        me: [],
        public: [],
      });
    assert.equal(await (await target.storage.read(item.url)).text(), "first draft");
  },
};

async function attempt(fetcher: typeof fetch, url: string, init?: RequestInit) {
  const response = await fetcher(url, { redirect: "manual", ...init });
  const allow = response.headers.get("wac-allow");
  const body = response.ok ? await response.text() : "";
  if (!response.ok) await response.body?.cancel();
  return { status: response.status, allow, body };
}

const secondIdentity: ConformanceCase = {
  id: "SC-ACCESS-second-identity",
  requires: [],
  needs: ["second-identity"],
  async run(target) {
    const friend = target.secondIdentity?.webId;
    assert(friend && friend !== target.webId, "A second identity must be a different principal");
    const other = await target.authFetchFor(friend);
    const parent = await container(target, "access-second-identity");
    const item = await text(target.storage, parent);
    const sibling = await text(target.storage, parent, "sibling.txt");
    assert.equal((await attempt(other, item.url)).status, 403);
    const revoke = await shareRead(target, item.url, friend);
    const read = await attempt(other, item.url);
    assert.equal(read.status, 200);
    assert.equal(read.body, "first draft");
    if (target.storage.protocol === "solid") {
      // WAC-Allow reflects exactly the shared mode for the grantee.
      const user = /user="([^"]*)"/.exec(read.allow ?? "")?.[1]?.split(/\s+/) ?? [];
      assert.deepEqual(user.filter(Boolean), ["read"]);
    }
    // Read was shared: writing, and reading anything else, stay refused.
    assert.equal(
      (
        await attempt(other, item.url, {
          method: "PUT",
          headers: { "Content-Type": "text/plain" },
          body: "overwritten",
        })
      ).status,
      403,
    );
    assert.equal((await attempt(other, sibling.url)).status, 403);
    assert.equal((await attempt(other, parent)).status, 403);
    assert.equal(await (await target.storage.read(item.url)).text(), "first draft");
    await revoke();
    assert.equal((await attempt(other, item.url)).status, 403);
  },
};

/** The LWS request service is a different protocol from Solid's inbox-based requests. */
export const accessRequestsProbe: SupportProbe = async (target) => {
  if (target.storage.protocol === "solid") return false;
  const endpoint = target.serviceEndpoints?.accessRequests;
  assert(endpoint && target.storage.isWithinStorage(endpoint), "Missing access-request route");
  const response = await target.fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/lws+json" },
    body: JSON.stringify({ "@context": "https://www.w3.org/ns/lws/v1", type: "AccessRequest" }),
  });
  await response.body?.cancel();
  // A validation refusal still proves the service exists.
  return response.ok || [400, 422].includes(response.status)
    ? true
    : serviceAbsent(response.status);
};

const requestGrant: ConformanceCase = {
  id: "SC-ACCESS-request-grant",
  requires: ["accessRequests"],
  checks: { accessRequests: accessRequestsProbe },
  async run(target) {
    const parent = await container(target, "access-request");
    const item = await text(target.storage, parent);
    const client = lwsAccess(target);
    const expires = new Date(Date.now() + 86_400_000);
    expires.setMilliseconds(0);
    const before = (await client.requests()).length;
    const submitted = await client.request({
      target: item.url,
      agent: FRIEND,
      modes: ["read"],
      purpose: PURPOSE,
      expires,
    });
    assert(target.storage.isWithinStorage(submitted.url));
    const requests = await client.requests();
    assert.equal(requests.length, before + 1);
    const request = requests.find((entry) => entry.id === submitted.url);
    assert(request, "The submitted request must be listed");
    assert.equal(request.target, item.url);
    assert.equal(request.agent, FRIEND);
    assert.deepEqual(request.modes, ["read"]);
    assert.equal(request.purpose, PURPOSE);
    assert.equal(request.expires?.getTime(), expires.getTime());
    // A request grants nothing until the controller decides.
    assert.equal((await client.grants(item.url)).length, 0);
    const grant = await client.share(
      item.url,
      {
        agent: request.agent,
        modes: request.modes,
        purpose: request.purpose,
        expires: request.expires,
      },
      {},
    );
    assert(grant.id);
    const grants = await client.grants(item.url);
    assert.equal(grants.length, 1);
    assert.equal(grants[0]?.agent, FRIEND);
    assert.equal(grants[0]?.purpose, PURPOSE);
    assert.equal(grants[0]?.expires?.getTime(), expires.getTime());
    // A purpose-bound grant is not unconditional access.
    assert.deepEqual(await lwsAccess(target, FRIEND).effective(item.url), { me: [], public: [] });
    // Control cannot be requested through the access profile.
    await expectStorageError(
      client.request({ target: item.url, agent: FRIEND, modes: ["control"] }),
      "unsupported",
    );
    await client.revoke(item.url, grant.id);
    assert.equal((await client.grants(item.url)).length, 0);
  },
};

/** Sharing, enforcement for a second principal, and the LWS request → grant flow. */
export const accessCases: readonly ConformanceCase[] = [shareRevoke, secondIdentity, requestGrant];
