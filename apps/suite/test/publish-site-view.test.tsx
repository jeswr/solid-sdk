// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import type { StoredPage, StoredSite } from "@jeswr/solid-publish";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SiteView } from "../src/apps/publish/components/site-view";

const seam = vi.hoisted(() => ({
  revisit: vi.fn(),
  subscribe: vi.fn(() => () => {}),
  reorder: vi.fn(),
  updatePublic: vi.fn(),
  savePage: vi.fn(),
  outdated: [] as string[],
  closed: [] as string[],
  reopen: vi.fn(async () => true),
  pending: 0,
}));
vi.mock("../src/apps/publish/state/publish-context", () => ({
  usePublish: () => ({
    workspace: {
      revisit: seam.revisit,
      reorder: seam.reorder,
      updatePublic: seam.updatePublic,
      reopen: seam.reopen,
      savePage: seam.savePage,
    },
    repository: { publicUrl: () => "https://pod.example/public/sites/site/" },
    snapshot: { sites: [], outdated: seam.outdated, closed: seam.closed, pending: seam.pending },
    session: { displayName: "Writer", subscribe: seam.subscribe },
  }),
}));
vi.mock("@/shell/app-frame", () => ({
  AppHeading: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("@/shell/sync/requires-online", () => ({
  RequiresOnline: ({ children }: { children: ReactNode }) => children,
  useNeedsConnection: () => ({ disabled: false, reason: "" }),
}));
vi.mock("../src/apps/publish/components/site-preview", () => ({
  SiteThumbnail: () => null,
  PreviewDialog: () => null,
}));

it("moves only pages and disables the first/last page controls despite interleaved posts", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = new Date();
  const site: StoredSite = {
    url: "https://pod.example/publish/site/site.ttl",
    etag: '"1"',
    data: {
      name: "Site",
      description: "",
      author: "Writer",
      theme: "paper",
      inLanguage: "en",
      created: at,
      modified: at,
    },
  };
  const pages: StoredPage[] = ["post", "page", "post", "page", "post"].map((kind, position) => ({
    url: `https://pod.example/publish/site/pages/item-${position}.ttl`,
    etag: '"1"',
    data: {
      title: `Item ${position}`,
      slug: `item-${position}`,
      kind: kind as "page" | "post",
      position,
      status: "published",
      published: at,
      body: "",
      summary: "",
      modified: at,
    },
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SiteView site={site} pages={pages} />));
    const button = (label: string) =>
      host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button("Move Item 1 up")?.getAttribute("aria-disabled")).toBe("true");
    expect(button("Move Item 3 down")?.getAttribute("aria-disabled")).toBe("true");
    expect(button("Move Item 1 down")?.getAttribute("aria-disabled")).toBeNull();
    await act(async () => button("Move Item 1 down")?.click());
    expect(seam.reorder).toHaveBeenCalledWith(site.url, [pages[3]?.url, pages[1]?.url]);
    expect(button("Move Item 0 up")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

// Readers normally get every change without a click; these are the times that failed.
it.each([
  ["nothing when readers see everything", { publicUrl: true }, null, null],
  ["progress while it updates", { publicUrl: true, outdated: true, pending: 1 }, "Updating", null],
  ["a retry", { publicUrl: true, outdated: true }, "haven't reached", "Update now"],
  [
    "to open a site that was made private elsewhere",
    { publicUrl: true, closed: true },
    "Readers can't open this site",
    "Make it public again",
  ],
  [
    "to open a site that came out of Trash",
    { publicUrl: false, closed: true },
    "Nobody else can read this site now",
    "Make it public again",
  ],
  ["to make it private", { publicUrl: false }, "didn't finish", "Make it private"],
])("offers %s", async (_name, state, notice, action) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = new Date();
  const site: StoredSite = {
    url: "https://pod.example/publish/site/site.ttl",
    etag: '"1"',
    data: {
      name: "Site",
      description: "",
      author: "Writer",
      theme: "paper",
      inLanguage: "en",
      created: at,
      modified: at,
      ...(state.publicUrl ? { publicUrl: "https://pod.example/public/sites/site/" } : {}),
    },
  };
  const page: StoredPage = {
    url: "https://pod.example/publish/site/pages/a.ttl",
    etag: '"1"',
    data: {
      title: "A",
      slug: "a",
      kind: "post",
      position: 0,
      status: "published",
      published: at,
      body: "",
      summary: "",
      modified: at,
    },
  };
  const {
    outdated = false,
    closed = false,
    pending = 0,
  } = state as {
    outdated?: boolean;
    closed?: boolean;
    pending?: number;
  };
  seam.closed.splice(0, seam.closed.length, ...(closed ? [site.url] : []));
  seam.outdated.splice(0, seam.outdated.length, ...(outdated ? [site.url] : []));
  seam.pending = pending;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<SiteView site={site} pages={[page]} />));
    const shown = host.querySelector(".pub-notice");
    if (notice) expect(shown?.textContent).toContain(notice);
    else expect(shown).toBeNull();
    const button = shown?.querySelector("button");
    expect(button?.textContent ?? null).toBe(action);
    await act(async () => button?.click());
    if (action === "Update now") expect(seam.updatePublic).toHaveBeenLastCalledWith(site.url);
    if (closed) expect(seam.reopen).toHaveBeenLastCalledWith(site.url);
    if (action === "Make it private")
      expect(seam.savePage).toHaveBeenLastCalledWith(site.url, page.url, page.data, "unpublish");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

// It used to move to "Drafts: Only you can see these" while readers could still open it.
it("keeps a page out of the drafts until readers can't open it", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const at = new Date();
  const site: StoredSite = {
    url: "https://pod.example/publish/site/site.ttl",
    etag: '"1"',
    data: {
      name: "Site",
      description: "",
      author: "Writer",
      theme: "paper",
      inLanguage: "en",
      created: at,
      modified: at,
      publicUrl: "https://pod.example/public/sites/site/",
    },
  };
  const page: StoredPage = {
    url: "https://pod.example/publish/site/pages/a.ttl",
    etag: '"1"',
    data: {
      title: "A",
      slug: "a",
      kind: "post",
      position: 0,
      status: "published",
      published: at,
      body: "",
      summary: "",
      modified: at,
    },
  };
  const draft: StoredPage = { ...page, data: { ...page.data, status: "draft" } };
  let finish = (_worked: boolean) => {};
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = (one: StoredPage) =>
    act(async () => root.render(<SiteView site={site} pages={[one]} />));
  seam.savePage.mockImplementation(() => {
    void draw(draft);
    return new Promise<boolean>((resolve) => {
      finish = resolve;
    });
  });
  const item = async (name: string) => {
    const found = [...document.querySelectorAll<HTMLElement>("[role=menuitem], button")].find(
      (one) => one.textContent === name,
    );
    await act(async () => found?.click());
  };
  try {
    await draw(page);
    const more = host.querySelector<HTMLButtonElement>('button[aria-label="More for A"]');
    await act(async () => {
      more?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await item("Unpublish");
    await item("Unpublish");
    expect(seam.savePage).toHaveBeenCalled();
    await draw(draft);
    expect(host.textContent).toContain("Unpublishing…");
    expect(host.textContent).not.toContain("Only you can see");
    await act(async () => finish(true));
    expect(host.textContent).not.toContain("Unpublishing…");
    expect(host.textContent).toContain("Only you can see these");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
