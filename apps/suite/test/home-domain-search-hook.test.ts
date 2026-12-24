// AUTHORED-BY Claude Opus 5.5
import type { StorageClient } from "@jeswr/storage-client";
import { DataFactory, Store } from "n3";
import { afterEach, expect, it, vi } from "vitest";
import type { DomainItem } from "../src/apps/home/lib/model/discovery";
import { DOMAINS } from "../src/apps/home/lib/model/domains";
import {
  type DomainSearch,
  SEARCH_DEBOUNCE_MS,
  useDomainSearch,
} from "../src/apps/home/state/use-domain-search";
import { act, h, mount } from "./drive-ui-dom";

const storageUrl = "https://pod.test/";
const media = DOMAINS.find((domain) => domain.id === "media") as (typeof DOMAINS)[number];
const music = media.dataTypes.find((type) => type.id === "music");
function item(name: string, title: string): DomainItem {
  const url = `${storageUrl}media/${name}.ttl`;
  return {
    url,
    subject: DataFactory.namedNode(`${url}#it`),
    title,
    containerUrl: `${storageUrl}media/`,
    dataset: new Store(),
    etag: null,
    domain: media,
    ...(music ? { dataType: music } : {}),
  };
}
const items = [item("a", "Blue Monday"), item("b", "Red Rain")];
const storage = {
  root: storageUrl,
  features: {
    serverSearch: {
      state: "available",
      detail: { endpoint: `${storageUrl}search` },
      evidence: "description",
    },
  },
} as unknown as StorageClient;

let latest: DomainSearch | undefined;
function Probe(props: { query: string; serverSearch: boolean; fetch: typeof fetch }) {
  latest = useDomainSearch({
    domain: media,
    items,
    views: new Map(),
    query: props.query,
    serverSearch: props.serverSearch,
    storage,
    storageUrl,
    fetch: props.fetch,
  });
  return null;
}
function rows(...urls: [string, string][]) {
  return new Response(
    JSON.stringify({
      head: { vars: ["s", "title"] },
      results: {
        bindings: urls.map(([url, title]) => ({
          s: { type: "uri", value: url },
          title: { type: "literal", value: title },
        })),
      },
    }),
    { headers: { "content-type": "application/sparql-results+json" } },
  );
}
afterEach(() => {
  vi.useRealTimers();
  latest = undefined;
});

it("filters loaded cards locally without a search service", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const view = await mount(h(Probe, { query: "blue", serverSearch: false, fetch }));
  expect(latest?.mode).toBe("filter");
  expect(latest?.items.map((entry) => entry.title)).toEqual(["Blue Monday"]);
  expect(fetch).not.toHaveBeenCalled();
  await view.unmount();
});

it("searches the server after the debounce and lists matches Home hasn't loaded", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    rows(
      [`${storageUrl}media/b.ttl#it`, "Red Rain"],
      [`${storageUrl}media/c.ttl#it`, "Rainy"],
      [`${storageUrl}media/.progress.ttl#it`, "Rain check"],
    ),
  );
  const view = await mount(h(Probe, { query: "rain", serverSearch: true, fetch }));
  expect(latest?.mode).toBe("server");
  expect(latest?.searching).toBe(true);
  expect(latest?.items.map((entry) => entry.title)).toEqual(["Red Rain"]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  const [, init] = fetch.mock.calls[0] as [RequestInfo | URL, RequestInit];
  expect(String(init.body)).toContain("MusicRecording");
  expect(latest?.searching).toBe(false);
  expect(latest?.items.map((entry) => entry.title)).toEqual(["Red Rain"]);
  expect(latest?.unloaded).toEqual([{ url: `${storageUrl}media/c.ttl`, title: "Rainy" }]);
  await view.unmount();
});

it("falls back to filtering when the search service fails", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 500 }));
  const view = await mount(h(Probe, { query: "monday", serverSearch: true, fetch }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS);
  });
  expect(latest?.failed).toBe(true);
  expect(latest?.searching).toBe(false);
  expect(latest?.items.map((entry) => entry.title)).toEqual(["Blue Monday"]);
  await view.unmount();
});
