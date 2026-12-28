// AUTHORED-BY Claude Opus 5.6
import {
  createRegistry,
  fileAdapterById,
  MAX_ROWS,
  type ReplacementLoss,
} from "@jeswr/pod-connectors";
import { fileImport } from "@jeswr/pod-connectors/testing";
import { connectorEntries } from "@jeswr/solid-media-log";
import { describe, expect, it, vi } from "vitest";
import { PLAIN_SAMPLES } from "../../../packages/pod-connectors/test/export-samples";
import { appLinkFor, homeLink, resultLinks } from "../src/apps/home/lib/connect/app-links";
import { catalogue } from "../src/apps/home/lib/connect/catalogue";
import {
  type ConnectorConnection,
  connectionReducer,
  isConnected,
} from "../src/apps/home/lib/connect/connection-state";
import { replacementCopy } from "../src/apps/home/lib/connect/copy";
import { isDemoImport } from "../src/apps/home/lib/connect/demo";
import { openBookmarks } from "../src/apps/home/lib/connect/open-bookmarks";
import { setPendingFile, takePendingFile } from "../src/apps/home/lib/connect/pending-file";
import { importSavedLinks } from "../src/apps/home/lib/connect/saved-links";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/types";
import "./drive-ui-dom";

const never = new AbortController().signal;
const pocket = (text: string) => new File([text], "part_000000.csv");
const CSV = `title,url,time_added,tags,status
Growing ferns,https://example.org/ferns,1700000000,garden|shade,unread
Ferns again,https://example.org/ferns,1700000001,green,unread
,https://example.org/moss,,,archive
Plain,https://example.org/plain,,,
Bad,javascript:alert(1),1700000000,,unread
`;

describe("where imported data is shown", () => {
  it("puts the app first, then the Home pages, without naming a place twice", () => {
    const media = { id: "media", label: "Media" };
    expect(resultLinks("netflix", [media])).toEqual([{ href: "/media", label: "Media" }]);
    expect(resultLinks("spotify", [media])).toEqual([
      { href: "/music", label: "Music" },
      { href: "/home/media", label: "Media" },
    ]);
    // The app's own page for just this import, when it has one.
    expect(resultLinks("bank-statements", [], "/money/transactions?period=all")).toEqual([
      { href: "/money/transactions?period=all", label: "Money" },
    ]);
    expect(resultLinks("github", [media], "/elsewhere")).toEqual([
      { href: "/home/media", label: "Media" },
    ]);
    expect(resultLinks("github", [{ id: "work-study", label: "Work & Study" }])).toEqual([
      { href: "/home/work-study", label: "Work & Study" },
    ]);
    expect(homeLink({ id: "personal", label: "Personal" }).href).toBe("/home/personal");
    const ids = catalogue(createRegistry(), true).map(({ id }) => id);
    for (const id of ["bank-statements", "pocket", "google-photos", "steam"]) {
      expect(appLinkFor(id)).toBeDefined();
      expect(ids).toContain(id);
    }
  });
});

/** A link to an app is a promise. Media reads only some of what connectors write. */
describe("an app named for a service", () => {
  it.each(
    catalogue(createRegistry(), true)
      .filter(({ id, acceptsFile }) => acceptsFile && appLinkFor(id)?.href === "/media")
      .map(({ id }) => id),
  )("shows what a %s file adds", async (id) => {
    const adapter = fileAdapterById(id);
    const sample = PLAIN_SAMPLES.find(({ adapterId }) => adapterId === id);
    if (!adapter || !sample) throw new Error(`No ${id} sample`);
    const { pod, report } = await fileImport(
      adapter,
      new File([sample.content as BlobPart], sample.name),
    );
    const shown = report.written.flatMap(({ url }) => connectorEntries(pod.dataset(url)));
    expect(shown.length).toBeGreaterThan(0);
  });
});

describe("the file handed to a service's page", () => {
  it("is given once, and only to the service it is for", () => {
    const pending = { file: pocket(CSV), match: { adapterId: "pocket" } };
    expect(takePendingFile("pocket")).toBeUndefined();
    setPendingFile(pending);
    expect(takePendingFile("pocket")).toBe(pending);
    expect(takePendingFile("pocket")).toBeUndefined();
    setPendingFile(pending);
    expect(takePendingFile("netflix")).toBeUndefined();
    expect(takePendingFile("pocket")).toBeUndefined();
  });
});

describe("saved links", () => {
  async function session(): Promise<PodSession> {
    const pod = createDemoPod({
      root: DEMO_ROOT,
      seed: await buildDemoSeed(Date.parse("2026-11-01T12:00:00Z")),
    });
    return {
      webId: DEMO_WEBID,
      storageUrl: DEMO_ROOT,
      fetch: pod.fetch,
      mode: "demo",
    } as PodSession;
  }
  it("are bookmarks that Bookmarks itself lists, once each", async () => {
    const account = await session();
    const progress = vi.fn();
    const repository = await openBookmarks(account, never);
    expect(await importSavedLinks(repository, [pocket(CSV)], never, progress)).toEqual({
      added: 3,
      already: 0,
      skipped: 1,
    });
    expect(progress.mock.calls).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ]);
    const { items } = await (await openBookmarks(account, never)).list();
    const saved = (url: string) => items.find(({ data }) => data.url === url)?.data;
    expect(saved("https://example.org/ferns")).toMatchObject({
      title: "Growing ferns",
      archived: false,
      created: new Date(1_700_000_000_000),
    });
    expect([...(saved("https://example.org/ferns")?.tags ?? [])].sort()).toEqual([
      "garden",
      "green",
      "shade",
    ]);
    expect(saved("https://example.org/moss")?.archived).toBe(true);
    expect(saved("https://example.org/plain")?.title).toBe("Plain");
    // The same export again adds nothing.
    expect(await importSavedLinks(repository, [pocket(CSV)], never, progress)).toEqual({
      added: 0,
      already: 3,
      skipped: 1,
    });
  });
  it("are refused, unwritten, when a real pod cannot show that only the owner can read them", async () => {
    const account = await session();
    const writes: string[] = [];
    const real = {
      ...account,
      mode: "solid",
      fetch: (async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.endsWith(".acl")) return new Response(null, { status: 403 });
        if (init?.method === "PUT") writes.push(url);
        return account.fetch(input, init);
      }) as typeof fetch,
    } as unknown as PodSession;
    const repository = await openBookmarks(real, never);
    await expect(
      importSavedLinks(repository, [pocket(CSV)], never, () => {}),
    ).rejects.toMatchObject({
      name: "BookmarkPrivacyError",
    });
    expect(writes).toEqual([]);
  });
  it("explains a file with none, and one with too many", async () => {
    const repository = { list: vi.fn(), create: vi.fn() };
    await expect(
      importSavedLinks(repository, [pocket("title,url\nBad,data:text/html\n")], never, () => {}),
    ).rejects.toThrow("no saved links");
    await expect(
      importSavedLinks(
        repository,
        [pocket(`title,url\n${"a,https://example.org/a\n".repeat(MAX_ROWS + 1)}`)],
        never,
        () => {},
      ),
    ).rejects.toThrow("too many links");
    expect(repository.list).not.toHaveBeenCalled();
  });
  it("are read from every list in one download", async () => {
    const repository = await openBookmarks(await session(), never);
    const second =
      "title,url,time_added,tags,status\nFerns,https://example.org/ferns,,late,\nNew,https://example.org/new,,,\n";
    expect(
      await importSavedLinks(repository, [pocket(CSV), pocket(second)], never, () => {}),
    ).toMatchObject({ added: 4, already: 0 });
  });
  it.each([
    "rate-limited",
    "network",
    "server",
    "forbidden",
    "unknown",
  ])("are not added a second time when some bookmarks could not be checked (%s)", async (reason) => {
    const create = vi.fn();
    const list = async () => ({ items: [], skipped: [{ url: "https://pod.example/b", reason }] });
    const repository = { list, create } as unknown as Parameters<typeof importSavedLinks>[0];
    await expect(importSavedLinks(repository, [pocket(CSV)], never, () => {})).rejects.toThrow(
      "Wait a minute, then try again",
    );
    expect(create).not.toHaveBeenCalled();
  });
  it("are added beside a file that is not a bookmark", async () => {
    const create = vi.fn();
    const list = async () => ({
      items: [],
      skipped: [{ url: "https://pod.example/photo", reason: "not-rdf" as const }],
    });
    expect((await importSavedLinks({ list, create }, [pocket(CSV)], never, () => {})).added).toBe(
      3,
    );
  });
  it("use the remembered folder of a pod that names its own, as Bookmarks does", async () => {
    const create = vi.fn();
    vi.resetModules();
    vi.doMock("@jeswr/solid-bookmark/pod", () => ({ createBookmarkRepository: create }));
    const fresh = await import("../src/apps/home/lib/connect/open-bookmarks");
    await fresh.openBookmarks(await session(), never);
    vi.doUnmock("@jeswr/solid-bookmark/pod");
    const { collectionStorage } = create.mock.calls[0]?.[0] ?? {};
    collectionStorage.setItem("folder", "https://pod.example/x/");
    expect(collectionStorage.getItem("folder")).toBe("https://pod.example/x/");
    expect(window.localStorage.getItem("folder")).toBe("https://pod.example/x/");
  });
});

describe("what counts as connected", () => {
  const at = "2026-12-01T00:00:00.000Z";
  const start = (mode: ConnectorConnection["mode"]) =>
    connectionReducer(undefined, { type: "start", at, mode });
  const success = { type: "success", at, added: 1, skipped: 0 } as const;
  const written = (url: string) => ({ type: "written", url }) as const;
  it("needs something in the pod, not only an attempt", () => {
    expect(isConnected(start("file"))).toBe(false);
    expect(isConnected(connectionReducer(start("file"), success))).toBe(true);
    expect(isConnected(connectionReducer(start("file"), written("https://pod.example/a")))).toBe(
      true,
    );
  });
  it("forgets sample data once it is removed, and keeps what was the person's", () => {
    let sample = connectionReducer(start("demo"), written("https://pod.example/a"));
    sample = connectionReducer(sample, written("https://pod.example/b"));
    sample = connectionReducer(sample, success);
    expect(isConnected(sample)).toBe(true);
    sample = connectionReducer(sample, { type: "sample-removed", urls: ["https://pod.example/a"] });
    expect(sample.demoResourceUrls).toEqual(["https://pod.example/b"]);
    sample = connectionReducer(sample, { type: "sample-removed", urls: ["https://pod.example/b"] });
    expect(isConnected(sample)).toBe(false);

    const legacy: ConnectorConnection = {
      connectedAt: at,
      lastSync: at,
      lastOutcome: "ok",
      added: 1,
      skipped: 0,
      mode: "demo",
      resourceUrls: ["https://pod.example/old"],
    };
    expect(
      isConnected(
        connectionReducer(legacy, { type: "sample-removed", urls: ["https://pod.example/old"] }),
      ),
    ).toBe(false);

    const mixed = connectionReducer(
      {
        ...legacy,
        resourceUrls: ["https://pod.example/mine"],
        demoResourceUrls: ["https://pod.example/old"],
      },
      { type: "sample-removed", urls: ["https://pod.example/old"] },
    );
    expect(mixed.resourceUrls).toEqual(["https://pod.example/mine"]);
    expect(isConnected(mixed)).toBe(true);
  });
});

describe("sample data that stays beside the person's own", () => {
  const url = "https://pod.example/a";
  const at = "2026-12-01T00:00:00.000Z";
  const begin = (current: ConnectorConnection | undefined, mode: ConnectorConnection["mode"]) =>
    connectionReducer(current, { type: "start", at, mode });
  it("can still be removed afterwards, and never counts as unedited", () => {
    let state = connectionReducer(begin(undefined, "demo"), { type: "written", url, etag: '"1"' });
    // A real import used to take the file off this list, so its examples could not go again.
    state = connectionReducer(begin(state, "file"), {
      type: "written",
      url,
      etag: '"2"',
      sample: true,
    });
    expect(state).toMatchObject({ resourceUrls: [url], demoResourceUrls: [url], demoVersions: {} });
    expect(isDemoImport(url, { netflix: state })).toBe(false);
    state = connectionReducer(state, { type: "sample-removed", urls: [url] });
    expect(state).toMatchObject({ resourceUrls: [url], demoResourceUrls: [] });
  });
});

describe("the question before stored items are replaced", () => {
  const loss = { url: "https://pod.example/a.ttl", category: "media", stored: 9, incoming: 2 };
  const day = (value: string) => new Date(`${value}T12:00:00Z`);
  it("says how many would go, some of them by name, and from when", () => {
    expect(
      replacementCopy(
        {
          ...loss,
          items: 1204,
          names: ["One", "Two", "Three"],
          from: day("2020-01-02"),
          to: day("2026-03-04"),
        },
        "Netflix",
      ),
    ).toEqual({
      heading: "Keep what you already have from Netflix?",
      details: [
        "Your pod has 1,204 items from Netflix that aren't in what you're adding now: “One”, “Two”, “Three” and 1,201 more.",
        "They have dates from 2 January 2020 to 4 March 2026.",
        "If you remove them, you can't get them back here.",
      ],
      keep: "Keep them",
      remove: "Remove 1,204 items",
    });
  });
  it("suggests removing invented examples that may have been edited", () => {
    const question = replacementCopy({ ...loss, sample: true, items: 2, names: ["One"] }, "Steam");
    expect(question.heading).toBe("Remove the invented examples first?");
    expect(question.details[0]).toContain("such as “One”");
    expect(
      replacementCopy({ ...loss, sample: true, items: 2, names: [] }, "Steam").details[0],
    ).toBe("Your pod has sample data for Steam in it. None of it is about you.");
    expect(question.details[0]).toBe(
      "Your pod has sample data for Steam in it, such as “One”. None of it is about you.",
    );
    expect(question.details.join()).toContain("your changes go with them");
    expect([question.keep, question.remove]).toEqual(["Keep the examples", "Remove the examples"]);
  });
  it("reads well for one item, one day and no names", () => {
    const details = (more: Partial<ReplacementLoss>) =>
      replacementCopy({ ...loss, items: 1, names: [], ...more }, "Steam").details;
    const [from, to] = [day("2026-01-02"), day("2026-01-03")];
    expect(details({})).toEqual([
      "Your pod has 1 item from Steam that isn't in what you're adding now.",
      "If you remove it, you can't get it back here.",
    ]);
    expect(details({ from, to: from })[1]).toBe("It is from 2 January 2026.");
    expect(details({ from, to })[1]).toBe("It has dates from 2 January 2026 to 3 January 2026.");
    expect(details({ items: 2, from, to: from })[1]).toBe("They are from 2 January 2026.");
  });
});
