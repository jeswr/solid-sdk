// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { MediaListItem } from "@jeswr/solid-media-log";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  renderHook,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

const mocks = vi.hoisted(() => ({ items: vi.fn() }));
vi.mock("@/shell/search/search-context", () => ({ useAppSearchItems: mocks.items }));

import { listItemOf } from "../../src/apps/media/lib/lists";
import { useMediaSearchItems } from "../../src/apps/media/state/use-search-items";
import { record } from "./kit";

afterEach(cleanup);

it("lets the header find titles and lists, and never a private note", () => {
  const item = record({ title: "Tide", status: "finished", privateNote: "zebra", review: "Calm" });
  const url = "https://pod.example/media/lists/1";
  const items: MediaListItem[] = [listItemOf(url, item)];
  const list = {
    url,
    etag: null,
    data: { title: "With Sam", purpose: "collection" as const, items },
  };
  const next = { ...list, url: `${url}0`, data: { ...list.data, purpose: "up-next" as const } };
  const { rerender } = renderHook(
    ({ records }) => useMediaSearchItems("me", records, [list, next]),
    {
      initialProps: { records: [item] as (typeof item)[] | undefined },
    },
  );
  const found = mocks.items.mock.lastCall?.[2];
  expect(found).toMatchObject([
    { title: "Tide", body: expect.stringContaining("Calm") },
    { title: "With Sam", parent: "List · 1 title · 1 finished", body: "Tide" },
  ]);
  expect(JSON.stringify(found)).not.toContain("zebra");
  rerender({ records: undefined });
  expect(mocks.items.mock.lastCall?.[2]).toBeUndefined();
});
