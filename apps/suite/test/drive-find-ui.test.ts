// AUTHORED-BY Claude Opus 5.6
/** Search in Drive, by name and inside files, and finding a folder in Move. */
import { Fragment } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  query: "",
  source: null as import("../src/shell/lib/search-results").SearchSource | null,
  documents: [] as object[],
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("../src/apps/docs/lib/model/type-index", () => ({
  discoverProfileRegistrations: vi.fn(async () => []),
  ensureTypeRegistrations: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/drive/search",
  useSearchParams: () => new URLSearchParams(mocks.query ? { q: mocks.query } : {}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/shell/search/search-context", () => ({
  useOptionalShellSearchSource: () => mocks.source,
}));
vi.mock("../src/apps/drive/lib/documents/documents", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  listDocuments: async () => ({ items: mocks.documents, failed: [] }),
}));

import { DriveDialogs } from "../src/apps/drive/components/dialogs";
import { SearchView } from "../src/apps/drive/components/views";
import { nameOf } from "../src/apps/drive/lib/client/client";
import { DriveProvider, useDrive } from "../src/apps/drive/state/drive-context";
import { leavingOf } from "../src/apps/drive/state/leaving";
import { DriveUiProvider, useDriveActions, useDriveUi } from "../src/apps/drive/state/ui";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const STORAGE = "https://find.test/";
const ROOT = `${STORAGE}drive/`;
let session: PodSession;
let drive: ReturnType<typeof useDrive>;
let ui: ReturnType<typeof useDriveUi>;
let actions: ReturnType<typeof useDriveActions>;
let reads: string[];
let refuse: (url: string) => Promise<Response | undefined>;
function Probe() {
  drive = useDrive();
  ui = useDriveUi();
  actions = useDriveActions();
  return null;
}
const tree = (view: ReturnType<typeof h> | null = null) =>
  h(DriveProvider, {
    session,
    children: h(DriveUiProvider, null, h(Fragment, null, h(Probe), view, h(DriveDialogs))),
  });

function pod(files: Record<string, string>) {
  const made = createDemoPod({
    root: STORAGE,
    seed: Object.entries(files).map(([path, body]) => ({
      path: `drive/${path}`,
      body,
      contentType: path.endsWith(".png") ? "image/png" : "text/plain",
    })),
  });
  session = {
    mode: "demo",
    webId: `${STORAGE}profile#me`,
    displayName: "Me",
    storageUrl: STORAGE,
    fetch: async (input, init) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "GET") reads.push(url);
      return (await refuse(url)) ?? made.fetch(input, init);
    },
    subscribe: made.subscribe,
    reset: vi.fn(),
  };
}
const type = async (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  localStorage.clear();
  mocks.query = "";
  mocks.source = null;
  mocks.documents = [];
  reads = [];
  refuse = async () => undefined;
});

describe("search", () => {
  const search = async (query: string) => {
    mocks.query = query;
    return mount(tree(h(SearchView)));
  };
  const rows = () =>
    [...document.querySelectorAll<HTMLElement>("[data-url]")].map((row) =>
      nameOf(row.dataset.url as string),
    );
  const said = () => document.querySelector(".drv-footnote")?.textContent ?? "";
  const settled = () =>
    vi.waitFor(async () => {
      await act(async () => {});
      expect(drive.driveRoot).toBe(ROOT);
      expect(document.querySelector('[aria-busy="true"]')).toBeNull();
      expect(said()).not.toContain("Still");
    });

  it("lists matches by name first, then files with the words inside, marked", async () => {
    pod({
      "Work/Budget for the harbour.txt": "numbers",
      "Work/letter.txt": "Dear Dana, the harbour has a new budget this year.",
      "Work/other.txt": "The harbour only",
      "harbour budget.png": "not read",
    });
    await search("harbour budget");
    await settled();
    expect(rows().sort()).toEqual([
      "Budget for the harbour.txt",
      "harbour budget.png",
      "letter.txt",
    ]);
    expect(rows().at(-1)).toBe("letter.txt");
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Names")).toBeLessThan(text.indexOf("Inside files"));
    const line = document.querySelector(".drv-match");
    expect(line?.textContent).toBe("Dear Dana, the harbour has a new budget this year.");
    expect([...(line?.querySelectorAll("mark") ?? [])].map((mark) => mark.textContent)).toEqual([
      "harbour",
      "budget",
    ]);
    expect(reads.filter((url) => url.endsWith(".png"))).toEqual([]);
  });

  it("has no headings when every match is a name", async () => {
    pod({ "notes.txt": "x" });
    await search("notes");
    await settled();
    expect(rows()).toEqual(["notes.txt"]);
    expect(document.body.textContent).not.toContain("Inside files");
  });

  it("shows names while it still looks inside, and doesn't say that nothing was found", async () => {
    pod({ "lantern.txt": "x", "slow.txt": "a lantern inside" });
    const wait = deferred<void>();
    refuse = async (url) => {
      if (url.endsWith("slow.txt")) await wait.promise;
      return undefined;
    };
    const page = await search("lantern");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(rows()).toEqual(["lantern.txt"]);
    });
    expect(said()).toContain("Still looking inside your files.");
    mocks.query = "inside";
    await page.render(tree(h(SearchView)));
    expect(document.body.textContent).not.toContain("No results");
    await act(async () => wait.resolve());
    await settled();
    expect(rows()).toEqual(["slow.txt"]);
  });

  it("says when nothing was found, and when some files couldn't be searched", async () => {
    pod({ "a.txt": "x", "b.txt": "y" });
    refuse = async (url) =>
      url.endsWith("b.txt") ? new Response(null, { status: 403 }) : undefined;
    await search("lantern");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.body.textContent).toContain("No results");
    });
    expect(document.body.textContent).toContain("Try other words, or fewer of them");
    await settled();
    expect(said()).toContain("Some files couldn't be searched, or not all of them");
    expect(document.querySelector(".drv-footnote a")?.getAttribute("href")).toBe(
      "/search?q=lantern",
    );
  });

  it("asks for words when there are none, and reads nothing", async () => {
    pod({ "a.txt": "x" });
    await search("   ");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.body.textContent).toContain("words from inside a file");
    });
    expect(reads.filter((url) => url.endsWith("a.txt"))).toEqual([]);
  });

  it("finds words in the documents of other apps through the suite's search", async () => {
    pod({ "a.txt": "x" });
    const doc = (name: string) => ({
      url: `${STORAGE}docs/${name}.ttl`,
      name,
      kind: "file",
      app: "docs",
      folder: `${STORAGE}docs/`,
      modified: new Date("2026-12-01T10:00:00Z"),
    });
    mocks.documents = [doc("Plan"), doc("Lantern list"), doc("Silent")];
    const signals: AbortSignal[] = [];
    let answer = { indexing: true, found: false };
    mocks.source = {
      search: vi.fn(async (_query: string, { signal }: { signal: AbortSignal }) => {
        signals.push(signal);
        const { indexing, found } = answer;
        answer = { indexing: false, found: true };
        const row = (id: string, detail?: string) => ({
          id,
          title: id,
          type: "document" as const,
          href: "/docs",
          app: "docs" as const,
          ...(detail ? { detail } : {}),
        });
        return {
          results: found
            ? [
                row(`${STORAGE}docs/Plan.ttl#it`, "Hang a lantern by the gate"),
                row(`${STORAGE}docs/Silent.ttl`),
                row(`${STORAGE}elsewhere.ttl`, "lantern"),
              ]
            : [],
          source: "local" as const,
          serverSearch: false,
          indexing,
          partial: found,
        };
      }),
    };
    const page = await search("lantern");
    await vi.waitFor(async () => {
      await settled();
      expect(document.body.textContent).toContain("Lantern list");
    });
    expect(document.querySelector(".drv-match")?.textContent).toBe("Hang a lantern by the gate");
    expect(document.querySelectorAll(".drv-match")).toHaveLength(1);
    expect(document.body.textContent).not.toContain("Silent");
    expect(said()).toContain("too large, scanned or locked");
    await page.unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("still searches Drive when the suite's search fails", async () => {
    pod({ "a.txt": "lantern" });
    mocks.source = { search: vi.fn(async () => Promise.reject(new Error("no index"))) };
    await search("lantern");
    await settled();
    expect(rows()).toEqual(["a.txt"]);
  });
});

describe("finding a folder in Move", () => {
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  const field = () => dialog().querySelector('input[type="search"]') as HTMLInputElement;
  const button = (name: string) =>
    [...dialog().querySelectorAll("button")].find(
      (node) => node.textContent?.trim() === name,
    ) as HTMLButtonElement;
  const node = (path: string) =>
    dialog().querySelector<HTMLElement>(`[data-node="${ROOT}${path}"]`);
  const options = () =>
    [...dialog().querySelectorAll('[role="option"]')].map((option) => option.textContent);
  const chosen = () => dialog().querySelector('[role="option"][aria-selected="true"]')?.textContent;
  const open = async (path: string) => {
    await mount(tree());
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(drive.driveRoot).toBe(ROOT);
    });
    const item = await drive.client.stat(`${ROOT}${path}`);
    await act(async () => ui.openDialog({ kind: "move", items: [item] }));
  };
  const find = async (query: string) => {
    await type(field(), query);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(dialog().querySelector(".drv-found-note")?.textContent).not.toContain("Looking");
    });
  };
  const files = {
    "Work/Plans/2026/deep.txt": "x",
    "Work/Old plans/a.txt": "x",
    "Archive/b.txt": "x",
    "top.txt": "x",
  };

  // It used to open at My Drive, however deep the file was.
  it("opens where the file is, with the keyboard there", async () => {
    pod(files);
    await open("Work/Plans/2026/deep.txt");
    await vi.waitFor(() => expect(document.activeElement).toBe(node("Work/Plans/2026/")));
    expect(node("Work/Plans/2026/")?.getAttribute("aria-selected")).toBe("true");
    expect(node("Work/Old%20plans/")).not.toBeNull();
    expect(button("Move").disabled).toBe(true);
    expect(dialog().textContent).toContain("It's in this folder now.");
    await key(document.activeElement as HTMLElement, "ArrowUp");
    await vi.waitFor(() => expect(document.activeElement).toBe(node("Work/Plans/")));
    expect(button("Move").disabled).toBe(false);
  });

  it("finds folders at any depth by the words of their names, each with its path", async () => {
    pod(files);
    await open("top.txt");
    await find("plans");
    expect(options()).toEqual(["PlansMy Drive / Work", "Old plansMy Drive / Work"]);
    expect(field().getAttribute("aria-expanded")).toBe("true");
    await find("PLANS old");
    expect(options()).toEqual(["Old plansMy Drive / Work"]);
    await find("nowhere");
    expect(options()).toEqual([]);
    expect(dialog().textContent).toContain('No folder matches "nowhere"');
  });

  it("moves there from the keyboard: arrows or Enter choose, Enter moves", async () => {
    pod(files);
    await open("top.txt");
    await find("plans");
    await key(field(), "ArrowDown");
    expect(chosen()).toContain("Plans");
    await key(field(), "ArrowDown");
    await key(field(), "ArrowDown");
    expect(chosen()).toContain("Old plans");
    expect(field().getAttribute("aria-activedescendant")).toBe(
      dialog().querySelector('[aria-selected="true"]')?.id,
    );
    await key(field(), "ArrowUp");
    expect(chosen()).toBe("PlansMy Drive / Work");
    await find("archive");
    expect(chosen()).toBeUndefined();
    await key(field(), "Enter");
    expect(chosen()).toContain("Archive");
    expect(dialog()).not.toBeNull();
    await key(field(), "Enter");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(dialog()).toBeNull();
    });
    expect(await drive.client.stat(`${ROOT}Archive/top.txt`)).toBeDefined();
  });

  // Enter moved the file to a folder that was no longer to be seen.
  it("forgets a folder that other words no longer find", async () => {
    pod(files);
    await open("top.txt");
    await find("old");
    await click(dialog().querySelector('[role="option"]') as HTMLElement);
    expect(dialog().textContent).toContain("To Old plans");
    await find("archive");
    expect(button("Move").disabled).toBe(true);
    expect(dialog().textContent).not.toContain("To Old plans");
    await key(field(), "Enter");
    expect(dialog()).not.toBeNull();
    expect(chosen()).toContain("Archive");
    expect(await drive.client.stat(`${ROOT}top.txt`)).toBeDefined();
  });

  it("goes back to the tree at the folder that was found", async () => {
    pod(files);
    await open("top.txt");
    await find("old");
    await click(dialog().querySelector('[role="option"]') as HTMLElement);
    expect(button("Move").disabled).toBe(false);
    await key(field(), "Escape");
    expect(field().value).toBe("");
    await vi.waitFor(() =>
      expect(node("Work/Old%20plans/")?.getAttribute("aria-selected")).toBe("true"),
    );
    await find("old");
    await type(field(), "");
    expect(dialog().querySelector('[role="listbox"]')).toBeNull();
    expect(node("Work/Old%20plans/")).not.toBeNull();
    await key(field(), "Enter");
    expect(dialog()).not.toBeNull();
  });

  it("makes a new folder inside the one that was found", async () => {
    pod(files);
    await open("top.txt");
    await find("2026");
    await click(dialog().querySelector('[role="option"]') as HTMLElement);
    await click(button("New folder"));
    expect(field()).toBeNull();
    expect(dialog().textContent).toContain("New folder in 2026");
    expect(node("Work/Plans/")).not.toBeNull();
  });

  it("doesn't offer to put a folder into itself, or let Enter do it", async () => {
    pod(files);
    await open("Work/Plans/");
    await find("2026");
    const option = dialog().querySelector('[role="option"]') as HTMLElement;
    expect(option.getAttribute("aria-disabled")).toBe("true");
    await key(field(), "Enter");
    expect(chosen()).toBeUndefined();
    await click(option);
    expect(button("Move").disabled).toBe(true);
    await key(field(), "Enter");
    expect(dialog()).not.toBeNull();
  });

  it("typing in the tree goes to the field, and says when a folder couldn't be read", async () => {
    pod(files);
    refuse = async (url) =>
      url === `${ROOT}Archive/` ? new Response(null, { status: 403 }) : undefined;
    await open("top.txt");
    await vi.waitFor(() => expect(document.activeElement).toBe(node("")));
    await key(document.activeElement as HTMLElement, "p");
    expect(document.activeElement).toBe(field());
    await find("plans");
    expect(dialog().textContent).toContain("Some folders couldn't be searched");
  });
});

// The new one was hidden for a while, because an item with its address had just gone.
it("shows a folder made again right after the old one was deleted", async () => {
  pod({ "Work/a.txt": "x", "b.txt": "x" });
  await mount(tree());
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(drive.driveRoot).toBe(ROOT);
  });
  const url = `${ROOT}Work/`;
  const item = await drive.client.stat(url);
  await act(async () => void (await actions.trash([item])));
  const hidden = () => leavingOf(drive.client).snapshot().has(url);
  expect(hidden()).toBe(true);
  await act(async () => void (await actions.newFolder(ROOT, "Work", vi.fn())));
  expect(hidden()).toBe(false);
});
