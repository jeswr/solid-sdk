// AUTHORED-BY Claude Opus 5.5
import type { SearchResult } from "@jeswr/suite-sdk/search";
import { describe, expect, it, vi } from "vitest";
import { recentFromSearch } from "../src/apps/drive/lib/operations/recent-search";

const DRIVE = "https://pod.example/drive/";
const row = (path: string, minutes: number, extra: Partial<SearchResult> = {}): SearchResult => ({
  url: `${DRIVE}${path}`,
  title: "",
  parent: `${DRIVE}${path.includes("/") ? `${path.slice(0, path.lastIndexOf("/"))}/` : ""}`,
  modified: new Date(Date.UTC(2026, 11, 1, 10, minutes)),
  ...extra,
});

describe("recentFromSearch", () => {
  it("asks the service for the Drive root and keeps visible files, newest first", async () => {
    const recent = vi.fn(async () => ({
      source: "server" as const,
      results: [
        row("notes.md", 1, { contentType: "text/markdown" }),
        row("Work/Report.pdf", 5, { title: "Quarterly report" }),
        row("Work/", 9),
        row(".trash/1/old.txt", 8),
        row("Work/.versions/a", 7),
        row("data.ttl#me", 6),
        { ...row("undated.txt", 0), modified: undefined } as unknown as SearchResult,
        { ...row("x", 4), url: "https://elsewhere.example/x" },
      ],
    }));
    const signal = new AbortController().signal;
    const files = await recentFromSearch({ recent }, [DRIVE], { signal });
    expect(recent).toHaveBeenCalledWith({ within: [DRIVE], limit: 100 }, { signal });
    expect(files).toEqual([
      {
        url: `${DRIVE}Work/Report.pdf`,
        name: "Quarterly report",
        kind: "file",
        folder: `${DRIVE}Work/`,
        modified: new Date(Date.UTC(2026, 11, 1, 10, 5)),
      },
      {
        url: `${DRIVE}notes.md`,
        name: "notes.md",
        kind: "file",
        folder: DRIVE,
        contentType: "text/markdown",
        modified: new Date(Date.UTC(2026, 11, 1, 10, 1)),
      },
    ]);
  });

  it("limits the rows and passes no options without a signal", async () => {
    const recent = vi.fn(async () => ({
      source: "local" as const,
      results: [row("a.txt", 1), row("b.txt", 2), row("c.txt", 3)],
    }));
    const files = await recentFromSearch({ recent }, [DRIVE], { limit: 2 });
    expect(files.map((file) => file.name)).toEqual(["c.txt", "b.txt"]);
    expect(recent).toHaveBeenCalledWith({ within: [DRIVE], limit: 100 }, undefined);
    expect(await recentFromSearch({ recent }, [DRIVE])).toHaveLength(3);
  });
});
