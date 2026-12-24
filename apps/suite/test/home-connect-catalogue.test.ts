// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2
// AUTHORED-BY Claude Opus 5.6
import { createRegistry, IntegrationError, PrivateDestinationError } from "@jeswr/pod-connectors";
import { describe, expect, it } from "vitest";

import {
  catalogue,
  destinationsFor,
  filterCatalogue,
  worksNow,
} from "../src/apps/home/lib/connect/catalogue";
import {
  connectorErrorCopy,
  listCopy,
  progressCopy,
  relativeSync,
  restCopy,
  resultCopy,
  scopeLabel,
  sizeCopy,
  skippedCopy,
  stepCopy,
  warningCopy,
} from "../src/apps/home/lib/connect/copy";
import { summaryFor } from "../src/apps/home/lib/connect/service-copy";

describe("connector catalogue", () => {
  it("offers what works on this site, and says honestly what does not", () => {
    const entries = catalogue(createRegistry());
    const entry = (id: string) => entries.find((candidate) => candidate.id === id);
    // An export file works anywhere, so it wins over a sign-in that is not set up.
    for (const id of ["spotify", "strava", "reddit", "whoop", "garmin", "netflix"])
      expect(entry(id)).toMatchObject({ status: "import", acceptsFile: true });
    expect(entry("github")).toMatchObject({ status: "token", acceptsFile: false, hasSample: true });
    for (const id of ["discord", "twitch", "notion", "dropbox"])
      expect(entry(id)).toMatchObject({ status: "setup", acceptsFile: false, hasSample: true });
    expect(entry("vesync")).toMatchObject({ status: "elsewhere", hasSample: false });
    expect(entry("netflix")?.hasSample).toBe(false);
    expect(entries.some(({ status }) => status === "soon")).toBe(false);
    expect(entries.filter(worksNow).map(({ id }) => id)).not.toContain("discord");
    expect(
      catalogue(createRegistry(), true)
        .filter(({ status }) => status === "soon")
        .map(({ id }) => id),
    ).toContain("gmail");
    const configured = catalogue(
      createRegistry({
        spotify: { clientId: "public" },
        github: { clientId: "public", tokenProxyUrl: "https://proxy.example/token" },
      }),
    );
    for (const id of ["spotify", "github"])
      expect(configured.find((candidate) => candidate.id === id)).toMatchObject({
        status: "connect",
        hasSample: false,
      });
    // Without its proxy, GitHub cannot be signed in to from a browser.
    expect(
      catalogue(createRegistry({ github: { clientId: "public" } })).find(
        ({ id }) => id === "github",
      )?.status,
    ).toBe("token");
  });
  it("describes every service in plain words, in order of name", () => {
    const entries = catalogue(createRegistry(), true);
    for (const { id, whatYouGet } of entries) {
      expect(summaryFor(id), id).toBe(whatYouGet);
      expect(whatYouGet).toMatch(/^[A-Z].*\.$/);
      expect(whatYouGet).not.toMatch(/\b(?:OAuth|API|RDF|CLI|metadata|scope|WebID)\b/i);
    }
    const names = entries.map(({ name }) => name.replace(/^The /, ""));
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en")));
  });
  it("keeps the package's description for a service this app has no words for", () => {
    const registry = createRegistry();
    const unknown = {
      id: "new-file-adapter",
      name: "New file adapter",
      whatYouGet: "New data",
      tier: "C" as const,
      authKind: "export-file" as const,
      scopes: [],
      categories: [],
      requirements: [],
    };
    expect(catalogue({ ...registry, allCatalogEntries: () => [unknown] })[0]).toMatchObject({
      domains: ["other"],
      whatYouGet: "New data",
      status: "soon",
    });
  });
  it("maps written classes, including categories that changed in Home", () => {
    const entries = catalogue(createRegistry());
    expect(entries.find((entry) => entry.id === "goodreads")?.domains).toEqual(["media"]);
    expect(entries.find((entry) => entry.id === "strava")?.domains).toEqual([
      "body-health",
      "mobility",
    ]);
    expect(entries.find((entry) => entry.id === "activity-files")).toMatchObject({
      status: "import",
      domains: ["body-health", "mobility"],
    });
    expect(entries.find((entry) => entry.id === "bank-statements")?.domains).toEqual(["financial"]);
    expect(entries.find((entry) => entry.id === "whoop")?.domains).toEqual(["body-health"]);
    expect(destinationsFor("netflix")).toEqual([{ domain: "media", label: "Media › Streaming" }]);
    expect(destinationsFor("future-adapter")).toEqual([{ domain: "other", label: "Other" }]);
    expect(scopeLabel("read:recovery")).toBe("Recovery and daily vitals");
    expect(scopeLabel("read:sleep")).toBe("Sleep and stages");
  });
  it("shows Google Health under Body & Health when coming-soon entries are visible", () => {
    const entries = catalogue(createRegistry(), true);
    expect(filterCatalogue(entries, ["body-health"], "Google Health")).toEqual([
      expect.objectContaining({ id: "google-health", status: "soon" }),
    ]);
    expect(destinationsFor("google-health")).toContainEqual({
      domain: "body-health",
      label: "Body & Health › Activity",
    });
  });
  it.each(["gmail", "google-takeout"])("includes imported orders for %s", (id) => {
    expect(destinationsFor(id)).toContainEqual({
      domain: "financial",
      label: "Financial › Transactions",
    });
    expect(
      filterCatalogue(catalogue(createRegistry(), true), ["financial"], "").map((e) => e.id),
    ).toContain(id);
  });
  // AUTHORED-BY Claude Opus 5.5
  it("lists the Letterboxd, Pocket, StoryGraph and Telegram file imports", () => {
    const entries = catalogue(createRegistry());
    for (const id of ["letterboxd", "pocket", "storygraph", "telegram"])
      expect(entries.find((entry) => entry.id === id)).toMatchObject({
        status: "import",
        acceptsFile: true,
      });
    expect(entries.find((entry) => entry.id === "storygraph")?.name).toBe("The StoryGraph");
    expect(destinationsFor("letterboxd")).toEqual([
      { domain: "media", label: "Media › Streaming" },
    ]);
    expect(destinationsFor("pocket")).toEqual([
      { domain: "documents", label: "Documents › Bookmarks" },
    ]);
    expect(destinationsFor("storygraph")).toEqual(destinationsFor("goodreads"));
    expect(destinationsFor("telegram")).toEqual(destinationsFor("whatsapp"));
    expect(destinationsFor("telegram")).toEqual([
      { domain: "socials", label: "Socials › Following" },
    ]);
    expect(filterCatalogue(entries, ["documents"], "pocket").map((entry) => entry.id)).toEqual([
      "pocket",
    ]);
  });
  it("uses source-aware destinations for Discord and Steam, retaining GitHub in Work", () => {
    expect(destinationsFor("discord")).toEqual([
      { domain: "socials", label: "Socials › Following" },
    ]);
    expect(destinationsFor("steam")).toEqual([
      { domain: "media", label: "Media › Streaming" },
      { domain: "socials", label: "Socials › Following" },
    ]);
    expect(destinationsFor("github")).toEqual([
      { domain: "work-study", label: "Work & Study › Work experience" },
    ]);
    expect(catalogue(createRegistry()).find((entry) => entry.id === "discord")?.domains).toEqual([
      "socials",
    ]);
  });
  it("filters by domain and by name or description without case sensitivity", () => {
    const entries = catalogue(createRegistry());
    expect(filterCatalogue(entries, ["media"], "SPOTIFY").map((entry) => entry.id)).toEqual([
      "spotify",
    ]);
    expect(
      filterCatalogue(entries, [], "  episode you have watched  ").map((entry) => entry.id),
    ).toEqual(["netflix"]);
    expect(filterCatalogue(entries, ["mobility"], "spotify")).toEqual([]);
    expect(filterCatalogue(entries, [], "")).toEqual(entries);
  });
});

describe("plain connect copy", () => {
  it.each([
    [[1, 0, 0], "Added 1 item to Media", []],
    [[20_000, 0, 0], "Added 20,000 items to Media", []],
    [
      [3, 1, 2],
      "Added 3 items to Media",
      ["1 item you already had was updated", "2 items were already there"],
    ],
    [[0, 2, 1], "Updated 2 items in Media", ["1 item was already there"]],
    [[1, 2, 0], "Added 1 item to Media", ["2 items you already had were updated"]],
    [[0, 0, 4], "You already have all of this", []],
    [[0, 0, 0], "There was nothing to add", []],
  ] as const)("says what an import of %j did", ([added, updated, already], first, rest) => {
    const counts = { added, updated, already };
    expect(resultCopy(counts, "Media")).toBe(first);
    expect(restCopy(counts)).toEqual(rest);
  });
  it("handles singular, plural and progress without inventing totals", () => {
    expect(skippedCopy(0)).toBe("");
    expect(skippedCopy(1)).toBe("1 item couldn't be read and was skipped");
    expect(skippedCopy(2)).toBe("2 items couldn't be read and were skipped");
    expect(progressCopy(2)).toBe("Imported 2 items");
    expect(progressCopy(1, 3, "tracks")).toBe("Imported 1 of 3 tracks");
    // Adapter totals count steps: name the current one, never a number of collections.
    expect(stepCopy(0, 4)).toBe("Step 1 of 4");
    expect(stepCopy(1, 4)).toBe("Step 2 of 4");
    expect(stepCopy(3, 4)).toBe("Step 4 of 4");
    expect(stepCopy(-1, 1)).toBe("Step 1 of 1");
    // A finished run, or an item-counting adapter's final report, never reads as a step.
    expect(stepCopy(4, 4)).toBe("Finishing…");
    expect(stepCopy(9, 4)).toBe("Finishing…");
    expect(stepCopy(5000, 5000)).toBe("Finishing…");
    expect(stepCopy(0, 0)).toBe("Finishing…");
    expect(stepCopy(0, Number.NaN)).toBe("Finishing…");
    expect(scopeLabel("user-follow-read")).toBe("Artists you follow");
    expect(scopeLabel("new-scope")).toBe("Service data");
    expect(
      connectorErrorCopy(
        new IntegrationError("netflix", "No importable records were found."),
        "Netflix",
      ),
    ).toBe("No importable records were found.");
    expect(
      connectorErrorCopy(
        new IntegrationError("spotify", "Error at https://private.example/"),
        "Spotify",
      ),
    ).toBe("Couldn't import your Spotify data. Please try again.");
    expect(connectorErrorCopy(new Error("private information"), "Spotify")).toBe(
      "Couldn't import your Spotify data. Please try again.",
    );
  });
  it("passes on a refusal to save where others could read", () => {
    const refusal = Object.assign(new Error("Your Money folder is not private."), {
      name: "PrivateContainerError",
    });
    expect(connectorErrorCopy(refusal, "Bank statements")).toBe(
      "Your Money folder is not private.",
    );
  });
  it("keeps a privacy refusal a warning, and says what to do", () => {
    const written = (removed: boolean) =>
      new PrivateDestinationError("netflix", { url: "https://pod.example/x", removed });
    expect(connectorErrorCopy(new PrivateDestinationError("netflix"), "Netflix")).toMatch(
      /^We stopped, because we couldn't make sure that only you would see this data\. Open Permissions/,
    );
    expect(connectorErrorCopy(written(false), "Netflix")).toContain("may be visible");
    expect(connectorErrorCopy(written(false), "Netflix", true)).toMatch(
      /^The connection was lost .+ It may be visible to other people\. Add your data again/,
    );
    // Already gone again: the connection has nothing to do with it.
    expect(connectorErrorCopy(written(true), "Netflix", true)).toContain("The file was removed.");
  });
  it("turns limits and sizes into words", () => {
    expect(warningCopy("row-cap")).toMatch(/more than we can add in one go/);
    expect(warningCopy("archive-byte-cap-exceeded")).toBe(
      "Some of this file was too large to add.",
    );
    expect(warningCopy("invalid-activity-file")).toMatch(/^A file couldn't be read\./);
    expect(warningCopy("some-new-code")).toBe("Some of this file couldn't be added.");
    expect(warningCopy("Only the first 5 records were added.")).toBe(
      "Only the first 5 records were added.",
    );
    expect([1, 900, 1024, 1536, 20 * 1024, 5 * 1024 ** 2, 3 * 1024 ** 4].map(sizeCopy)).toEqual([
      "1 byte",
      "900 bytes",
      "1 KB",
      "1.5 KB",
      "20 KB",
      "5 MB",
      "3072 GB",
    ]);
    expect([[], ["Health"], ["Health", "Mobility"], ["A", "B", "C"]].map(listCopy)).toEqual([
      "",
      "Health",
      "Health and Mobility",
      "A, B and C",
    ]);
  });
  it("formats relative sync times", () => {
    const now = Date.parse("2026-11-01T12:00:00Z");
    expect(relativeSync(undefined, now)).toBe("Not synced yet");
    expect(relativeSync("invalid", now)).toBe("Not synced yet");
    expect(relativeSync("2026-11-01T12:00:00Z", now)).toBe("Synced just now");
    expect(relativeSync("2026-11-01T11:59:00Z", now)).toBe("Synced 1 minute ago");
    expect(relativeSync("2026-11-01T11:58:00Z", now)).toBe("Synced 2 minutes ago");
    expect(relativeSync("2026-11-01T11:00:00Z", now)).toBe("Synced 1 hour ago");
    expect(relativeSync("2026-11-01T10:00:00Z", now)).toBe("Synced 2 hours ago");
    expect(relativeSync("2026-10-31T12:00:00Z", now)).toBe("Synced 1 day ago");
    expect(relativeSync("2026-10-30T12:00:00Z", now)).toBe("Synced 2 days ago");
  });
});
