// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import type { StoredPage, StoredSite } from "@jeswr/solid-publish";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { PageHistory } from "../src/apps/publish/components/page-history";
import { loadPicture } from "../src/apps/publish/components/private-pictures";
import type { PodSession } from "../src/lib/session/pod-session";

const pod = vi.hoisted(() => ({
  repository: {
    listVersions: vi.fn(),
    publicUrl: () => "https://storage.example/public/sites/test/",
  },
  session: { fetch: vi.fn() },
}));
vi.mock("../src/apps/publish/state/publish-context", () => ({ usePublish: () => pod }));

const when = new Date("2026-11-05T09:00:00Z");
const site: StoredSite = {
  url: "https://storage.example/publish/test/site.ttl",
  etag: '"1"',
  data: {
    name: "Winter",
    description: "",
    author: "Author",
    inLanguage: "en",
    theme: "paper",
    created: when,
    modified: when,
  },
};
const stored: StoredPage = {
  url: new URL("pages/first.ttl", site.url).href,
  etag: '"2"',
  data: {
    title: "Now",
    slug: "winter",
    summary: "",
    kind: "post",
    status: "published",
    published: when,
    modified: when,
    body: "Today's words",
    position: 0,
  },
};
const old: StoredPage = {
  ...stored,
  url: new URL("versions/first.ttl", site.url).href,
  data: { ...stored.data, title: "Earlier", body: "Last week" },
};
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function show() {
  const restore = vi.fn().mockResolvedValue(false);
  const close = vi.fn();
  render(
    <PageHistory page={stored} site={site} restore={restore} close={close} returnFocus={vi.fn()} />,
  );
  return { restore, close };
}

it("shows a saved page privately before restoring and can retry without losing the selection", async () => {
  pod.repository.listVersions.mockResolvedValue({ items: [old], invalid: [] });
  const { restore, close } = show();
  expect(screen.getByRole("button", { name: "Restore as draft" }).hasAttribute("disabled")).toBe(
    true,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Earlier/ }));
  const frame = screen.getByTitle("Selected version");
  expect(frame.getAttribute("srcdoc")).toContain("Last week");
  expect(frame.getAttribute("sandbox")).not.toContain("allow-scripts");
  expect(frame.getAttribute("srcdoc")).toContain("img-src data:");
  fireEvent.click(screen.getByRole("button", { name: "Restore as draft" }));
  await screen.findByText(/Couldn't restore/);
  expect(restore).toHaveBeenCalledWith(old.data);
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /Earlier/ }).getAttribute("aria-pressed")).toBe("true");
  restore.mockResolvedValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Restore as draft" }));
  await waitFor(() => expect(restore).toHaveBeenCalledTimes(2));
});

it("can retry an older group without replacing the more recent versions", async () => {
  const oldest = {
    ...old,
    url: new URL("versions/oldest.ttl", site.url).href,
    data: { ...old.data, title: "First" },
  };
  pod.repository.listVersions
    .mockResolvedValueOnce({ items: [old], invalid: [{ url: "bad" }], more: "cursor" })
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ items: [oldest], invalid: [] });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Show older versions" }));
  expect(screen.getByText(/Some versions/)).toBeDefined();
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByRole("button", { name: /First/ });
  expect(screen.getByRole("button", { name: /Earlier/ })).toBeDefined();
  expect(pod.repository.listVersions).toHaveBeenLastCalledWith(site, stored, "cursor");
});

it("explains where to find versions as the page changes", async () => {
  pod.repository.listVersions.mockResolvedValue({ items: [], invalid: [] });
  show();
  await screen.findByText(/No earlier versions/);
});

it("requests a private picture without following a redirect", async () => {
  const session = {
    fetch: vi.fn().mockResolvedValue(new Response(null, { status: 302 })),
  } as unknown as PodSession;
  const url = new URL("images/one.png", site.url).href;
  await expect(loadPicture(session, url)).rejects.toThrow();
  expect(session.fetch).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "error" }));
});
