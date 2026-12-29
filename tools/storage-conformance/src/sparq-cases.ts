// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { createAccessClient } from "@jeswr/pod-access";
import { createNotifications } from "@jeswr/pod-notifications";
import { createLwsSseChannel } from "@jeswr/pod-notifications/channels/lws-sse";
import { capabilities, resolveStorageDescription } from "@jeswr/storage-capabilities";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { createSolidPod } from "@sparq-org/solid-server";
import { solidShareRevoke } from "./access-cases.js";
import { authRoundtrip } from "./auth-cases.js";
import { container, etag, text } from "./case-helpers.js";
import { storageCases } from "./cases.js";
import { ConformanceGap } from "./harness.js";
import { exerciseLive, readOnlyLive } from "./live-sync.js";
import { live, type NotificationsFactory, notifyProbe, observe } from "./notify-cases.js";
import { within } from "./observe.js";
import { serviceAbsent, sq8Cases } from "./optional-cases.js";
import { realtimeProbe, syncCases } from "./sync-cases.js";
import { podFetch } from "./targets/sparq-solid.js";
import type { ConformanceCase, RunningTarget, SupportProbe } from "./types.js";

/** The headers ADR-008 A9 requires LWS mode to expose to browser origins. */
export const EXPOSED_HEADERS = [
  "link",
  "etag",
  "location",
  "www-authenticate",
  "accept-patch",
  "allow",
] as const;
const SUITE_ORIGIN = "https://suite.jeswr.org";
const GRAPHS_QUERY = "SELECT ?g WHERE { GRAPH ?g {} }";

/** A SPARQL query against the trusted route; only 404/405/410/501 establish absence. */
export const sparqlProbe: SupportProbe = async (target) => {
  const endpoint = target.serviceEndpoints?.sparql;
  assert(endpoint && target.storage.isWithinStorage(endpoint), "Missing SPARQL probe route");
  const response = await target.fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/sparql-query",
      Accept: "application/sparql-results+json",
    },
    body: GRAPHS_QUERY,
  });
  await response.body?.cancel();
  return response.ok ? true : serviceAbsent(response.status);
};

/** An access-control document link on the root is the witness that access control exists. */
export const accessControlProbe: SupportProbe = async (target) => {
  const head = await target.storage.head(target.root);
  return head.links.has("acl");
};

/** Named graphs visible to `fetcher`, from SPARQL JSON results. */
export async function visibleGraphs(fetcher: typeof fetch, endpoint: string): Promise<Set<string>> {
  const response = await fetcher(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/sparql-query",
      Accept: "application/sparql-results+json",
    },
    body: GRAPHS_QUERY,
  });
  assert.equal(response.status, 200);
  const results = (await response.json()) as {
    results: { bindings: { g?: { type: string; value: string } }[] };
  };
  return new Set(
    results.results.bindings.flatMap((row) => (row.g?.type === "uri" ? [row.g.value] : [])),
  );
}

/** Lower-cased comma-separated header tokens. */
export function headerTokens(value: string | null): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((token) => token.trim().toLowerCase())
      .filter(Boolean),
  );
}

function second(target: RunningTarget) {
  return (target.secondIdentity as NonNullable<RunningTarget["secondIdentity"]>)();
}

const durable: ConformanceCase = {
  id: "SQ-1-durable-restart",
  tags: ["@sparq"],
  requires: [],
  needs: ["restart"],
  async run(target) {
    const parent = await container(target, "sq1-durable");
    const before = new Map<string, { bytes: string; etag: string }>();
    for (let index = 0; index < 4; index++) {
      const created =
        index % 2
          ? await target.storage.create(parent, new Uint8Array([index, 0, 255]), {
              name: `blob-${index}.bin`,
              contentType: "application/octet-stream",
            })
          : await text(target.storage, parent, `note-${index}.ttl`, `<#s${index}> <#p> <#o> .`);
      const read = await target.storage.read(created.url);
      before.set(created.url, {
        bytes: Buffer.from(await read.bytes()).toString("base64"),
        etag: await etag(target.storage, created.url),
      });
    }
    await (target.restart as NonNullable<RunningTarget["restart"]>)();
    for (const [url, expected] of before) {
      const read = await target.storage.read(url);
      assert.equal(Buffer.from(await read.bytes()).toString("base64"), expected.bytes);
      assert.equal(read.etag, expected.etag, "ETags must survive a restart");
      assert.equal(await target.storage.parentOf(url), parent);
    }
  },
};

const deployment: ConformanceCase = {
  id: "SQ-2-deployment",
  tags: ["@sparq"],
  requires: [],
  needs: ["deployment"],
  async run(target) {
    const health = (target.deployment as NonNullable<RunningTarget["deployment"]>).health;
    const response = await target.fetch(health, { redirect: "manual" });
    await response.body?.cancel();
    assert.equal(response.status, 200);
    const description = await resolveStorageDescription(target.root, {
      fetch: target.fetch,
      cache: createMemoryCache(),
    });
    assert(description.descriptionUrl, "A deployed host must serve its storage description");
  },
};

const advertisement: ConformanceCase = {
  id: "SQ-3-advertisement",
  tags: ["@sparq"],
  requires: ["serverSearch", "liveUpdates", "realtimeCollab"],
  checks: {
    serverSearch: sparqlProbe,
    liveUpdates: notifyProbe,
    realtimeCollab: realtimeProbe,
  },
  async run(target) {
    const methods: string[] = [];
    const counting: typeof fetch = (input, init) => {
      methods.push(new Request(input, init).method);
      return target.fetch(input, init);
    };
    const features = await capabilities(target.root, {
      fetch: counting,
      cache: createMemoryCache(),
    });
    assert(!methods.includes("OPTIONS"), "An advertised description needs zero probes");
    assert(Object.keys(features.patch.detail?.formats ?? {}).length > 0);
    assert.equal(features.move.state, "available");
  },
};

/**
 * SQ-4a: a grantee's SSE stream ends when its grant is revoked. The subscription must close
 * with reason `forbidden`, and no change made after the revoke may reach the grantee.
 */
function sseRevokeCase(factory: NotificationsFactory): ConformanceCase {
  return {
    id: "SQ-4a-sse-revoke",
    appliesTo: ["lws"],
    channel: "sse",
    tags: ["@sparq"],
    requires: ["liveUpdates"],
    checks: { liveUpdates: notifyProbe },
    needs: ["secondIdentity"],
    async run(target) {
      const parent = await container(target, "sq4a-sse");
      const bob = await second(target);
      const owner = createAccessClient({
        storage: target.storage,
        storageId: target.root,
        identity: () => target.webId,
      });
      const grant = await owner.share(parent, { agent: bob.webId, modes: ["read"] }, {});
      const { storage } = await createPodClient({
        fetch: bob.fetch,
        storage: target.root,
        capabilities: createMemoryCache(),
      });
      const deps = { fetch: bob.fetch, storage, allowInsecureLoopback: true };
      const client = factory(deps);
      // A mixed LWS service may prefer WebSocket. SQ-4a specifically measures SSE.
      const subscription =
        client.plan().channel === "sse"
          ? await client.subscribe([parent], { depth: "members", pollIntervalMs: 0 })
          : createLwsSseChannel({ ...deps, topics: [parent] });
      try {
        await live(subscription, 10_000);
        assert.equal(subscription.channel, "sse");
        await observe(
          subscription,
          async () => (await text(target.storage, parent)).url,
          ["Create", "Add"],
          2_000,
        );
        let unsubscribe!: () => void;
        const closed = new Promise<string | undefined>((resolve) => {
          unsubscribe = subscription.on("state", (state, reason) => {
            if (state === "closed") resolve(reason);
          });
        });
        const leaked: string[] = [];
        const stop = subscription.on("change", (change) => leaked.push(change.object));
        try {
          await owner.revoke(parent, grant.id as string);
          const after = await text(target.storage, parent, "after-revoke.txt");
          assert.equal(
            await within(closed, 30_000, "notify-failed:revoke"),
            "forbidden",
            "Revocation must close the stream as forbidden",
          );
          assert(!leaked.includes(after.url), "No change after the revoke may reach the grantee");
        } finally {
          unsubscribe();
          stop();
        }
      } finally {
        await subscription.close();
      }
    },
  };
}

const sparqlGrants: ConformanceCase = {
  id: "SQ-4b-sparql-grants",
  tags: ["@sparq"],
  requires: ["serverSearch"],
  checks: { serverSearch: sparqlProbe },
  needs: ["secondIdentity"],
  async run(target) {
    const endpoint = target.storage.features.serverSearch.detail?.endpoint;
    assert(endpoint, "An available serverSearch feature must name its endpoint");
    const parent = await container(target, "sq4b-sparql");
    const shared = await text(target.storage, parent, "shared.txt");
    const hidden = await text(target.storage, parent, "hidden.txt");
    const bob = await second(target);
    const owner = createAccessClient({
      storage: target.storage,
      storageId: target.root,
      identity: () => target.webId,
    });
    await owner.share(shared.url, { agent: bob.webId, modes: ["read"] }, {});
    const mine = await visibleGraphs(target.fetch, endpoint);
    assert(mine.has(shared.url) && mine.has(hidden.url));
    const theirs = await visibleGraphs(bob.fetch, endpoint);
    assert(theirs.has(shared.url), "A grantee must see the graph it can read");
    assert(!theirs.has(hidden.url), "A grantee must not see an unshared graph");
  },
};

const rfc9728: ConformanceCase = {
  id: "SQ-6-rfc9728",
  tags: ["@sparq"],
  requires: [],
  needs: ["authentication"],
  // RFC 9728 discovery is the LWS authorization surface; Solid mode uses Solid-OIDC.
  appliesTo: ["lws"],
  async run(target) {
    const auth = target.auth as NonNullable<RunningTarget["auth"]>;
    const challenge = await auth.anonymousFetch(target.root, { redirect: "manual" });
    await challenge.body?.cancel();
    assert.equal(challenge.status, 401);
    const header = challenge.headers.get("www-authenticate") ?? "";
    const metadata = /resource_metadata="([^"]+)"/.exec(header)?.[1];
    assert(metadata, "The challenge must carry RFC 9728 resource_metadata");
    const document = await auth.anonymousFetch(new URL(metadata, target.root), {
      redirect: "manual",
    });
    const body = (await document.json()) as { authorization_servers?: unknown };
    assert(Array.isArray(body.authorization_servers) && body.authorization_servers.length > 0);
    await authRoundtrip(target.root, auth, auth.transport);
  },
};

const npmLwsFlag: ConformanceCase = {
  id: "SQ-7-npm-lws-flag",
  tags: ["@sparq"],
  requires: [],
  async run() {
    // The published wasm server must start in LWS mode without a Rust toolchain (A7).
    const options = {
      baseUrl: "http://sq7-lws.example/",
      ownerWebid: "https://identity.example/alice#me",
      oidc: false,
      protocol: "lws",
    };
    const pod = await createSolidPod(options);
    try {
      const response = await podFetch(pod)(options.baseUrl, { method: "HEAD" });
      if (!/rel="?https:\/\/www\.w3\.org\/ns\/lws#storage/.test(response.headers.get("link") ?? ""))
        throw new ConformanceGap("sparq-gap:npm-lws-flag");
    } finally {
      pod.free();
    }
  },
};

const cors: ConformanceCase = {
  id: "SQ-9-cors",
  tags: ["@sparq"],
  requires: [],
  async run(target) {
    const read = await target.fetch(target.root, {
      redirect: "manual",
      headers: { Origin: SUITE_ORIGIN },
    });
    await read.body?.cancel();
    const exposed = headerTokens(read.headers.get("access-control-expose-headers"));
    if (
      read.headers.get("access-control-allow-origin") !== SUITE_ORIGIN ||
      EXPOSED_HEADERS.some((name) => !exposed.has(name))
    )
      throw new ConformanceGap("sparq-gap:cors");
    const preflight = await target.fetch(target.root, {
      method: "OPTIONS",
      redirect: "manual",
      headers: {
        Origin: SUITE_ORIGIN,
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "content-type, if-match",
      },
    });
    await preflight.body?.cancel();
    assert(preflight.ok, "Preflight must succeed");
    assert(headerTokens(preflight.headers.get("access-control-allow-methods")).has("put"));
  },
};

const acp: ConformanceCase = {
  id: "SQ-10-acp",
  tags: ["@sparq"],
  requires: ["accessControl"],
  checks: { accessControl: accessControlProbe },
  needs: ["secondIdentity"],
  // ACP is a Solid access model; LWS servers use ODRL grants (SC-ACCESS covers those).
  appliesTo: ["solid"],
  async run(target) {
    if (target.storage.features.accessControl.detail?.model !== "acp")
      throw new ConformanceGap("sparq-gap:acp-in-solid-mode");
    const parent = await container(target, "sq10-acp");
    const item = await text(target.storage, parent);
    await solidShareRevoke(target, item.url);
  },
};

const yjsLive = syncCases.find((scenario) => scenario.id === "SC-SYNC-live") as ConformanceCase;

/**
 * ADR-008 SQ-1..SQ-10 acceptance tests, tagged `@sparq` (ADR-009 D4): selected only for sparq
 * targets. Each declares the feature or facility its ask delivers, so until an ask lands the
 * case skips with `target-lacks:<x>` after an absence witness, or fails with its gap reason.
 * `factory` is the notifications client SQ-4a uses (tests may script one).
 */
export function sparqScenarios(
  factory: NotificationsFactory = createNotifications,
): readonly ConformanceCase[] {
  return [
    durable,
    deployment,
    advertisement,
    sseRevokeCase(factory),
    sparqlGrants,
    {
      ...yjsLive,
      id: "SQ-5-yjs-live",
      tags: ["@sparq"],
      run: (target) => exerciseLive(target, true),
    },
    {
      ...yjsLive,
      id: "SQ-5-read-only",
      tags: ["@sparq"],
      needs: ["secondIdentity"],
      run: readOnlyLive,
    },
    rfc9728,
    npmLwsFlag,
    ...sq8Cases.map((scenario) => ({ ...scenario, tags: ["@sparq"] as const })),
    cors,
    acp,
  ];
}

export const sparqCases: readonly ConformanceCase[] = sparqScenarios();

/** Every target runs the shared storage cases; `@sparq` cases run only on sparq targets. */
export function casesFor(targetName: string): readonly ConformanceCase[] {
  return targetName.startsWith("sparq-") ? [...storageCases, ...sparqCases] : storageCases;
}
