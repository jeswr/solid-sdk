// AUTHORED-BY Claude Fable 5.2
import { afterEach, expect, it, vi } from "vitest";
import type { IntegrationAdapter } from "./core/types.js";
import { catalogEntry, createRegistry, isLive } from "./registry.js";
import { twitchAdapter } from "./twitch/adapter.js";

it("never reports a deprecated adapter as live, however it is configured", () => {
  const configured = {
    ...twitchAdapter,
    oauth: {
      ...twitchAdapter.oauth,
      clientId: "public-client-id",
      tokenProxyUrl: "https://proxy.example.test/token",
    },
  } as typeof twitchAdapter;
  expect(isLive(configured)).toBe(true);
  expect(isLive({ ...configured, metadata: { ...configured.metadata, deprecated: true } })).toBe(
    false,
  );
});

it("sends an empty Twitch client-id header when the host configures no client id", () => {
  const registry = createRegistry({
    twitch: { tokenProxyUrl: "https://proxy.example.test/token" },
  });
  const twitch = registry.adapterById("twitch");
  expect(twitch?.apiHeaders?.["client-id"]).toBe("");
  expect(twitch?.oauth?.tokenProxyUrl).toBe("https://proxy.example.test/token");
  expect(
    registry.statusOf(registry.allCatalogEntries().find((e) => e.id === "twitch") as never),
  ).toBe("demo");
});

afterEach(() => {
  vi.doUnmock("./twitch/adapter.js");
  vi.resetModules();
});

it("reports empty write-back lists when an adapter's capability lists vanish between reads", () => {
  // Each list answers the capability probe once, then reads as absent.
  const once = (values: readonly string[]) => {
    let reads = 0;
    return () => (reads++ === 0 ? values : undefined);
  };
  const adapter = Object.defineProperties(
    {
      ...twitchAdapter,
      applyRemote: async () => undefined,
      findByIdempotencyKey: async () => undefined,
      deleteRemote: async () => undefined,
      toRemote: () => undefined,
      fieldsForHash: [],
    },
    {
      writeBackContainers: { get: once(["notes/"]), enumerable: true },
      requiredWriteScopes: { get: once(["write"]), enumerable: true },
    },
  ) as unknown as IntegrationAdapter;
  expect(catalogEntry(adapter).twoWay).toEqual({
    writeBackContainers: [],
    requiredWriteScopes: [],
  });
});

it("reports a shared Tier-A adapter as live once it carries a client id", async () => {
  const configured = {
    ...twitchAdapter,
    oauth: {
      ...twitchAdapter.oauth,
      clientId: "public-client-id",
      tokenProxyUrl: "https://proxy.example.test/token",
    },
  };
  vi.resetModules();
  vi.doMock("./twitch/adapter.js", () => ({ twitchAdapter: configured }));
  const registry = await import("./registry.js");
  const entry = (id: string) => {
    const found = registry.allCatalogEntries().find((candidate) => candidate.id === id);
    if (!found) throw new Error(`Missing catalog entry ${id}`);
    return found;
  };
  expect(registry.statusOf(entry("twitch"))).toBe("live");
  expect(registry.statusOf(entry("github"))).toBe("demo");
});
