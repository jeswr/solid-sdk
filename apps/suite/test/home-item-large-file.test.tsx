// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import type { ItemRead } from "../src/apps/home/components/item/data";
import type { HomeSession } from "../src/apps/home/state/use-domain-items";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ save: vi.fn(async () => true), error: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/home",
}));
vi.mock("../src/lib/native/save-file", async (original) => ({
  ...(await original<typeof import("../src/lib/native/save-file")>()),
  saveBlob: mocks.save,
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: mocks.error },
}));

import { LargeFile, largeFileSize } from "../src/apps/home/components/item/large-file";

const root = "https://pod.example/alice/";
const url = `${root}drive/my%20film.mp4`;
const fetch = vi.fn<typeof globalThis.fetch>();
const session = { fetch, storageUrl: root } as unknown as HomeSession;
const read = (size?: number) =>
  ({ item: { url }, binary: true, contentType: "video/mp4", size }) as ItemRead;
const show = async (size?: number, online = true) => {
  const view = await mount(h(LargeFile, { read: read(size), session, online }));
  const button = [...view.host.querySelectorAll("button")].find((entry) =>
    /^Download/.test(entry.textContent ?? ""),
  ) as HTMLButtonElement;
  return { ...view, button };
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

it("says why the file isn't shown, links to Drive and asks for nothing by itself", async () => {
  const { host, unmount } = await show(48_000_000);
  expect(host.textContent).toContain(
    `too large to show here (${largeFileSize({ size: 48_000_000 })})`,
  );
  expect(host.querySelector("a")?.getAttribute("href")).toBe(`/drive/p/${encodeRef(url)}`);
  expect(host.querySelector("a")?.textContent).toBe("Open in Drive");
  expect(largeFileSize({})).toMatch(/^More than 2\d(\.\d)? MB$/);
  expect(fetch).not.toHaveBeenCalled();
  await unmount();
});

it("downloads once, under the file's name, and says so when it fails", async () => {
  let answer: (response: Response) => void = () => {};
  fetch.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const { host, button, unmount } = await show(48_000_000);
  await click(button);
  expect(button.textContent).toBe("Downloading…");
  expect(host.querySelector('[role="status"]')?.textContent).toBe("Downloading the file");
  await click(button);
  expect(fetch).toHaveBeenCalledOnce();
  await act(async () => answer(new Response("film")));
  await vi.waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(expect.any(Blob), "my film.mp4", "video/mp4"),
  );
  await act(async () => {});
  expect(button.textContent).toBe("Download");
  fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
  await click(button);
  await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
  expect(mocks.save).toHaveBeenCalledOnce();
  await unmount();
});

it("doesn't start a download offline, or one that a phone app can't save", async () => {
  const offline = await show(48_000_000, false);
  expect(offline.button.getAttribute("aria-disabled")).toBe("true");
  await click(offline.button);
  await offline.unmount();
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  for (const size of [undefined, 200_000_000]) {
    const { button, unmount } = await show(size);
    await click(button);
    await unmount();
  }
  expect(mocks.error).toHaveBeenCalledTimes(2);
  expect(fetch).not.toHaveBeenCalled();
});
