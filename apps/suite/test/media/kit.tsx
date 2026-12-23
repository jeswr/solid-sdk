// AUTHORED-BY Claude Opus 5.6
/** What Media's parts need around them in a test. */
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { MediaContext, type MediaContextValue } from "../../src/apps/media/state/media-context";

export const record = (data: Partial<MediaEntry> = {}, id = "1"): MediaRecord => ({
  id: `https://pod.example/media/${id}`,
  url: `https://pod.example/media/${id}`,
  etag: '"1"',
  data: { title: "The Copper Shore", year: 2025, kind: "film", status: "want", ...data },
});
export function mediaContext(value: Partial<MediaContextValue> = {}): MediaContextValue {
  return {
    records: [],
    offline: false,
    files: vi.fn(async () => {
      throw new Error("No files in this test");
    }),
    storageUrl: "https://pod.example/",
    allowed: new Set(),
    allowCover: vi.fn(),
    change: vi.fn(async () => {}),
    update: vi.fn(),
    finish: vi.fn(),
    shelfAddress: "/media",
    ...value,
  };
}
export const within = (value: MediaContextValue, children: ReactNode) => (
  <MediaContext value={value}>{children}</MediaContext>
);
