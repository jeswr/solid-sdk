// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6

import { createMediaRepository, type MediaRepository, validateEntry } from "@jeswr/solid-media-log";
import { describe, expect, it, vi } from "vitest";
import { ensureMediaSample, sampleMedia } from "../../src/apps/media/demo/sample";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed } from "../../src/lib/demo-pod/seed";
import { noLists } from "./kit";

const NOW = new Date(2026, 11, 23, 12);
const emptyRepository = (): MediaRepository => ({
  load: vi.fn(async () => ({ records: [], incomplete: false })),
  save: vi.fn(async (data) => ({ id: data.title, url: null, etag: null, data })),
  remove: vi.fn(async () => {}),
  ...noLists,
  createList: vi.fn(),
});

describe("demo samples", () => {
  it("uses realistic fictional works, all kinds and shelves, with valid data", () => {
    const entries = sampleMedia(NOW);
    expect(entries.every((entry) => validateEntry(entry))).toBe(true);
    expect(new Set(entries.map((entry) => entry.kind))).toEqual(
      new Set(["film", "tv", "book", "game"]),
    );
    expect(new Set(entries.map((entry) => entry.status))).toEqual(
      new Set(["want", "in-progress", "finished", "abandoned"]),
    );
  });
  it("tells the same story as the other apps, with dates that never go stale", () => {
    const entries = sampleMedia(NOW);
    const by = (title: string) => entries.find((entry) => entry.title === title);
    expect(by("Letters from the Moon")?.status).toBe("in-progress");
    expect(entries.some((entry) => `${entry.title} ${entry.review}`.includes("Lisbon"))).toBe(true);
    expect(by("Night Ferry")).toMatchObject({ kind: "game", status: "in-progress" });
    expect(entries.length).toBeGreaterThanOrEqual(25);
    const month = new Date(NOW.getTime() - 31 * 864e5).toISOString().slice(0, 10);
    const recent = entries.filter(({ finished }) => finished && finished >= month);
    expect(recent.length).toBeGreaterThanOrEqual(3);
    for (const { started, finished } of entries)
      expect((finished ?? started ?? "") <= "2026-12-23").toBe(true);
  });
  it("does nothing outside demo mode", async () => {
    const repo = emptyRepository();
    await ensureMediaSample(repo, "solid", NOW, "me");
    expect(repo.load).not.toHaveBeenCalled();
  });
  it("leaves a demo library from an earlier visit as it was, deleted samples included", async () => {
    const existing = sampleMedia(NOW)[0];
    if (!existing) throw new Error("Missing sample");
    const repo = emptyRepository();
    vi.mocked(repo.load).mockResolvedValue({
      records: [{ id: "one", url: null, etag: null, data: existing }],
      incomplete: false,
    });
    await ensureMediaSample(repo, "demo", NOW, "me");
    expect(repo.save).not.toHaveBeenCalled();
  });
  it("finishes its own interrupted seeding, writing only what is missing", async () => {
    const repo = emptyRepository();
    vi.mocked(repo.save).mockRejectedValueOnce(new Error("Offline"));
    await expect(ensureMediaSample(repo, "demo", NOW, "me")).rejects.toThrow("Offline");
    const [missing, ...written] = sampleMedia(NOW);
    vi.mocked(repo.load).mockResolvedValue({
      records: written.map((data) => ({ id: data.title, url: null, etag: null, data })),
      incomplete: false,
    });
    vi.mocked(repo.save).mockClear();
    const task = ensureMediaSample(repo, "demo", NOW, "me");
    expect(ensureMediaSample(emptyRepository(), "demo", NOW, "me")).toBe(task);
    await task;
    expect(vi.mocked(repo.save).mock.calls).toEqual([[missing]]);
    expect(repo.createList).toHaveBeenCalledOnce();
  });
  it("seeds the real demo pod, registers Media in its Type Index and survives a reload", async () => {
    const pod = createDemoPod({
      root: DEMO_ROOT,
      seed: await buildDemoSeed(Date.UTC(2026, 10, 11)),
    });
    const repo = await createMediaRepository({
      knownSolid: true,
      fetch: pod.fetch,
      storage: DEMO_ROOT,
      webId: DEMO_WEBID,
    });
    await ensureMediaSample(repo, "demo", NOW, "me");
    const loaded = await repo.load();
    expect(loaded.records).toHaveLength(sampleMedia(NOW).length);
    expect(loaded.records.every((record) => record.url?.startsWith(`${DEMO_ROOT}media/`))).toBe(
      true,
    );
    expect(loaded.lists?.map(({ data }) => [data.title, data.items.length])).toEqual([
      ["To watch with Bob", 3],
    ]);
    const next = await createMediaRepository({
      knownSolid: true,
      fetch: pod.fetch,
      storage: DEMO_ROOT,
      webId: DEMO_WEBID,
    });
    await ensureMediaSample(next, "demo", NOW, "me");
    const again = await next.load();
    expect(again.records).toHaveLength(sampleMedia(NOW).length);
    expect(again.lists).toHaveLength(1);
  });
});
