// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import type { StoredSite } from "@jeswr/solid-publish";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { preparePicture } from "../src/apps/publish/components/prepare-picture";
import { SiteCard } from "../src/apps/publish/components/publish-app";
import { lookValue, startLook } from "../src/apps/publish/components/site-look";
import { SiteDialog } from "../src/apps/publish/components/site-settings";
import { TrashView } from "../src/apps/publish/components/trash-view";
import { formatDay } from "../src/lib/dates";

const pod = vi.hoisted(() => ({
  repository: { publicUrl: () => "https://storage.example/public/sites/test/" },
  session: { displayName: "Author", storageUrl: "https://storage.example/", fetch: vi.fn() },
  snapshot: { closed: [], sites: [], trash: { sites: [] as StoredSite[] } },
  workspace: { settings: vi.fn(), addPicture: vi.fn(), createSite: vi.fn() },
}));
vi.mock("../src/apps/publish/state/publish-context", () => ({ usePublish: () => pod }));
vi.mock("../src/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("../src/apps/publish/components/site-preview", () => ({
  SiteThumbnail: () => <div />,
  PreviewDialog: () => null,
}));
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
afterEach(() => {
  cleanup();
  pod.snapshot.trash.sites = [];
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows the recorded deletion and the minimum stay when the device was a month behind", () => {
  const deleted = new Date(Date.now() - 31 * 86_400_000);
  pod.snapshot.trash.sites = [{ ...site, data: { ...site.data, deleted } }];
  render(<TrashView />);
  const trash = screen.getByRole("list", { name: "Trash" });
  expect(trash.textContent).toContain(`Site · Deleted ${formatDay(deleted)}`);
  expect(trash.textContent).not.toContain("Kept until");
  expect(screen.getByText(/at least 30 days/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Restore Winter" })).toBeTruthy();
});

it("shows completed links during editing and accepts ordinary web, email and phone addresses", () => {
  const blank = startLook();
  expect(lookValue(blank).look.footerLinks).toBeUndefined();
  const draft = startLook({
    modified: when,
    accent: "orange",
    footerLinks: "[One](https://example.org/)",
  });
  draft.links.push(
    { id: 1, label: "Two", href: "hello@example.org" },
    { id: 2, label: "Three", href: "+44 1234 56" },
    { id: 3, label: "Four", href: "http://test.example" },
  );
  const ready = lookValue(draft);
  expect(ready.look).toEqual({
    modified: when,
    accent: "orange",
    footerLinks:
      "[One](https://example.org/)\n[Two](mailto:hello@example.org)\n[Three](tel:+44123456)",
  });
  expect(ready.problem).toBe("pub-link-3-href");
  draft.links[3] = { id: 3, label: "", href: "example.org" };
  expect(lookValue(draft).problem).toBe("pub-link-3-label");
});

it("opens a new site only at the reserved address and keeps the name through a retry", async () => {
  const created = vi.fn();
  const result = Promise.withResolvers<boolean>();
  const reserved = { url: site.url, saved: result.promise };
  pod.workspace.createSite
    .mockReturnValueOnce({ url: site.url, saved: Promise.resolve(false) })
    .mockReturnValueOnce(reserved);
  render(<SiteDialog created={created} open close={vi.fn()} />);
  const name = screen.getByLabelText("Site name") as HTMLInputElement;
  fireEvent.change(name, { target: { value: "Winter" } });
  fireEvent.click(screen.getByRole("button", { name: "Create site" }));
  await screen.findByText(/Couldn't create the site/);
  expect(name.value).toBe("Winter");
  fireEvent.click(screen.getByRole("button", { name: "Create site" }));
  expect(created).not.toHaveBeenCalled();
  reserved.url = new URL("../winter-2/site.ttl", site.url).href;
  result.resolve(true);
  await waitFor(() => expect(created).toHaveBeenCalledWith(reserved.url));
});

it("keeps all the author's settings on a failed save and retries the same appearance", async () => {
  const close = vi.fn();
  pod.workspace.settings.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(<SiteDialog site={site} open close={close} />);
  fireEvent.change(screen.getByLabelText("Site name"), { target: { value: "Morning" } });
  fireEvent.click(screen.getByText("Accent, header and footer"));
  fireEvent.click(screen.getByRole("radio", { name: "Pink" }));
  fireEvent.click(screen.getByRole("button", { name: "Add a footer link" }));
  fireEvent.change(screen.getByLabelText("Link text"), { target: { value: "About us" } });
  const save = screen.getByRole("button", { name: "Save settings" });
  fireEvent.click(save);
  expect(document.activeElement).toBe(screen.getByLabelText("Address"));
  expect(pod.workspace.settings).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Address"), { target: { value: "example.org" } });
  fireEvent.click(save);
  await screen.findByText(/Couldn't save all/);
  expect(close).not.toHaveBeenCalled();
  expect((screen.getByLabelText("Site name") as HTMLInputElement).value).toBe("Morning");
  const look = pod.workspace.settings.mock.calls[0]?.[2].look;
  expect(look).toMatchObject({ accent: "pink", footerLinks: "[About us](https://example.org/)" });
  fireEvent.click(save);
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(pod.workspace.settings.mock.calls[1]?.[2].look).toEqual(look);
});

it("keeps appearance controls out of a site whose look could not be read", () => {
  render(<SiteDialog site={{ ...site, look: null }} open close={vi.fn()} />);
  expect(screen.queryByText("Accent, header and footer")).toBeNull();
  expect(screen.getByText(/appearance couldn/)).toBeTruthy();
});

it("dates the site card from the latest change to either the site or its look", () => {
  const edited = new Date("2026-11-08T11:00:00Z");
  const look = {
    data: { modified: edited, accent: "green" as const },
    url: new URL("look.ttl", site.url).href,
    etag: '"1"',
  };
  const view = render(<SiteCard site={{ ...site, look }} pages={[]} />);
  const stamp = () => view.container.querySelector("time")?.dateTime;
  expect(stamp()).toBe(edited.toISOString());
  view.rerender(<SiteCard site={site} pages={[]} />);
  expect(stamp()).toBe(when.toISOString());
  const newer = new Date("2026-11-10T11:00:00Z");
  view.rerender(
    <SiteCard site={{ ...site, look, data: { ...site.data, modified: newer } }} pages={[]} />,
  );
  expect(stamp()).toBe(newer.toISOString());
});

it("checks the picture can be decoded before saving an animated header", async () => {
  const file = new File(["text"], "test.gif", { type: "image/gif" });
  const close = vi.fn();
  const decode = vi
    .fn()
    .mockRejectedValueOnce(new Error("bad data"))
    .mockResolvedValueOnce({ width: 24000, height: 200, close })
    .mockResolvedValueOnce({ width: 480, height: 320, close });
  vi.stubGlobal("createImageBitmap", decode);
  await expect(preparePicture(file)).rejects.toThrow(/couldn't be read/);
  await expect(preparePicture(file)).rejects.toThrow(/too large/);
  expect(await preparePicture(file)).toBe(file);
  expect(close).toHaveBeenCalledTimes(2);
});

it("keeps the original picture when there is no room to resize it", async () => {
  const file = new File(["picture"], "cover.png", { type: "image/png" });
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 12, height: 16, close })),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const encode = vi
    .spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementation((send) => send(new Blob(["empty"])));
  await expect(preparePicture(file)).rejects.toThrow(/couldn't be read/);
  expect(encode).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});
