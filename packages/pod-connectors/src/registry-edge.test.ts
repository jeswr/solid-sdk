// AUTHORED-BY Claude Fable 5.2
import { expect, it } from "vitest";
import { createRegistry, isLive } from "./registry.js";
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
