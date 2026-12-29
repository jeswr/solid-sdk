// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { createAccessClient } from "@jeswr/pod-access";
import { addGrant, readGrants, removeGrant } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { container, text } from "./case-helpers.js";
import type { ConformanceCase, RunningTarget } from "./types.js";

async function readStatus(fetcher: typeof fetch, url: string): Promise<Response> {
  const response = await fetcher(url, { redirect: "manual" });
  await response.body?.cancel();
  return response;
}

/** `WAC-Allow: user="read write"` → the modes the requesting user holds. */
export function wacAllowUser(header: string | null): Set<string> {
  const match = /(?:^|,)\s*user\s*=\s*"([^"]*)"/i.exec(header ?? "");
  return new Set((match?.[1] ?? "").split(/\s+/).filter(Boolean));
}

function roleOptions(target: RunningTarget) {
  return {
    fetch: target.fetch,
    root: target.root,
    webId: target.webId,
    kind: "document" as const,
  };
}

/**
 * Solid: grant viewer to a real second principal, who can then read; WAC-Allow and the grant
 * listing reflect it; revocation removes both the listing row and the principal's access.
 */
export async function solidShareRevoke(target: RunningTarget, url: string): Promise<void> {
  const bob = await (target.secondIdentity as NonNullable<RunningTarget["secondIdentity"]>)();
  assert.notEqual(bob.webId, target.webId);
  const before = await readStatus(bob.fetch, url);
  assert([401, 403].includes(before.status), "An unshared resource must refuse the grantee");
  const agent = { type: "webid" as const, id: bob.webId };
  const opts = roleOptions(target);
  const added = await addGrant(
    [url],
    { agent, role: "viewer", inherited: false, source: "" },
    opts,
  );
  assert.deepEqual(added.failed, []);
  const listed = await readGrants(url, opts);
  assert(
    listed.grants.some(
      (entry) =>
        entry.agent.type === "webid" && entry.agent.id === bob.webId && entry.role === "viewer",
    ),
  );
  const shared = await readStatus(bob.fetch, url);
  assert.equal(shared.status, 200);
  const allowed = wacAllowUser(shared.headers.get("wac-allow"));
  if (shared.headers.has("wac-allow")) {
    assert(allowed.has("read"), "WAC-Allow must reflect the grantee's read access");
    assert(!allowed.has("write"), "A viewer must not be told it can write");
  }
  const removed = await removeGrant([url], agent, opts);
  assert.deepEqual(removed.failed, []);
  assert(
    !(await readGrants(url, opts)).grants.some(
      (entry) => entry.agent.type === "webid" && entry.agent.id === bob.webId,
    ),
  );
  const after = await readStatus(bob.fetch, url);
  assert([401, 403].includes(after.status), "Revocation must remove the grantee's access");
}

/** LWS: the grantee requests access, the owner sees the request and grants, then revokes. */
async function lwsRequestGrantRevoke(target: RunningTarget, url: string): Promise<void> {
  const bob = await (target.secondIdentity as NonNullable<RunningTarget["secondIdentity"]>)();
  const owner = createAccessClient({
    storage: target.storage,
    storageId: target.root,
    identity: () => target.webId,
  });
  assert.equal(owner.model(), "odrl-grants");
  const { storage: bobStorage } = await createPodClient({
    fetch: bob.fetch,
    storage: target.root,
    capabilities: createMemoryCache(),
  });
  const requester = createAccessClient({
    storage: bobStorage,
    storageId: target.root,
    identity: () => bob.webId,
  });
  await requester.request({ agent: bob.webId, modes: ["read"], target: url });
  assert(
    (await owner.requests()).some(
      (request) => request.agent === bob.webId && request.target === url,
    ),
    "The owner must see the grantee's access request",
  );
  const grant = await owner.share(url, { agent: bob.webId, modes: ["read"] }, {});
  assert(grant.id);
  assert.equal((await readStatus(bob.fetch, url)).status, 200);
  assert.deepEqual((await requester.effective(url))?.me, ["read"]);
  await owner.revoke(url, grant.id);
  assert(!(await owner.grants(url)).some((entry) => entry.agent === bob.webId));
  assert(
    [401, 403].includes((await readStatus(bob.fetch, url)).status),
    "Revocation must remove the grantee's access",
  );
}

export const accessCases: readonly ConformanceCase[] = [
  {
    id: "SC-ACCESS-share-revoke",
    requires: [],
    needs: ["secondIdentity"],
    async run(target) {
      const parent = await container(target, "access-share");
      const item = await text(target.storage, parent);
      if (target.storage.protocol === "lws") await lwsRequestGrantRevoke(target, item.url);
      else await solidShareRevoke(target, item.url);
    },
  },
];
