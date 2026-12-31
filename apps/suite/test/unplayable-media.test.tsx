// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before loading the UI.
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { afterEach, expect, it, vi } from "vitest";
import { getByRole, queryByRole } from "@testing-library/dom";
import { type MediaOriginal, UnplayableMedia } from "../src/components/unplayable-media";
import { saveBlob } from "../src/lib/native/save-file";

vi.mock("../src/lib/native/save-file", async (original) => ({
  ...(await original<typeof import("../src/lib/native/save-file")>()),
  saveBlob: vi.fn(async () => true),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  for (const key of ["share", "canShare", "userActivation"]) Reflect.deleteProperty(navigator, key);
});

const local = {
  blob: new Blob(["original sound"], { type: "audio/ogg" }),
  url: "blob:recording",
  name: "Voice.ogg",
};
const voice = () => new Response(local.blob);
const show = (original: MediaOriginal) =>
  mount(h(UnplayableMedia, { app: "Drive", kind: "audio", original }));
const open = (host: HTMLElement) => getByRole(host, "button", { name: "Open in another app" });
const download = (host: HTMLElement) => getByRole(host, "button", { name: "Download audio" });
function picker(supported = (_data: ShareData) => true, active = true) {
  const share = vi.fn(async (_data: ShareData) => {});
  Object.defineProperties(navigator, {
    share: { value: share, configurable: true },
    canShare: { value: supported, configurable: true },
    userActivation: { value: { isActive: active }, configurable: true },
  });
  return share;
}
it.each([
  "missing",
  "throws",
  "declines",
])("explains how to use Downloads when the system picker %s", async (how) => {
  if (how !== "missing")
    picker(() => {
      if (how === "throws") throw new Error("Unsupported operation");
      return false;
    });
  const { host } = await show(local);
  expect(getByRole(host, "alert").textContent).toBe("This browser can't play this audio file.");
  const link = getByRole(host, "link", { name: "Download audio" }) as HTMLAnchorElement;
  expect(link.href).toBe(local.url);
  expect(link.download).toBe(local.name);
  const summary = host.querySelector("summary") as HTMLElement;
  expect(summary.textContent).toBe("Open in another app");
  await click(summary);
  expect(host.querySelector("details[open]")?.textContent).toContain("In Downloads");
  expect(saveBlob).not.toHaveBeenCalled();
});
it("doesn't call a refused start an unsupported format", async () => {
  const { host } = await mount(
    h(UnplayableMedia, { app: "Music", kind: "song", original: local, startFailed: true }),
  );
  expect(getByRole(host, "alert").textContent).toBe(
    "This browser can't play this song. If playback was blocked, try again.",
  );
  expect(getByRole(host, "link", { name: "Download song" })).toBeTruthy();
});
it("handing off an in-memory file can be cancelled without saving or claiming an error", async () => {
  const share = picker().mockRejectedValueOnce(new DOMException("", "AbortError"));
  const { host } = await show(local);
  await click(open(host));
  expect(queryByRole(host, "status")).toBeNull();
  expect(saveBlob).not.toHaveBeenCalled();
  await click(open(host));
  const [data] = share.mock.calls[1] ?? [];
  expect(data).toEqual({ files: [expect.any(File)] });
  const [file] = data?.files ?? [];
  expect(file).toMatchObject({ name: local.name, type: local.blob.type });
  expect(await file?.text()).toBe("original sound");
});
it("does not fetch until asked and lets a second gesture open a file once the first tap expires", async () => {
  const share = picker(undefined, false);
  const read = vi.fn(async () => voice());
  const { host } = await show({ name: "A/B\\C.ogg", read });
  expect(read).not.toHaveBeenCalled();
  await click(open(host));
  expect(share).not.toHaveBeenCalled();
  expect(getByRole(host, "status").textContent).toContain("File ready");
  await click(open(host));
  expect(share).toHaveBeenCalledOnce();
  const file = share.mock.calls[0]?.[0].files?.[0];
  expect(file?.name).toBe("A_B_C.ogg");
  expect(await file?.text()).toBe("original sound");
  await click(download(host));
  expect(saveBlob).toHaveBeenCalledWith(file, file?.name, file?.type);
  expect(read).toHaveBeenCalledOnce();
});
it("offers the downloaded copy after the system rejects a file type", async () => {
  const share = picker(() => false);
  const read = vi.fn(async () => voice());
  const { host } = await show({ name: local.name, read });
  await click(open(host));
  expect(share).not.toHaveBeenCalled();
  expect(getByRole(host, "status").textContent).toContain("Download the file");
  expect(host.querySelector("summary")).not.toBeNull();
  await click(download(host));
  expect(saveBlob).toHaveBeenCalledOnce();
  expect(read).toHaveBeenCalledOnce();
});
it("keeps the download available after an app picker error", async () => {
  picker().mockRejectedValue(new DOMException("not allowed", "NotAllowedError"));
  const { host } = await show(local);
  await click(open(host));
  expect(getByRole(host, "status").textContent).toContain("Try downloading");
  expect(getByRole(host, "link", { name: "Download audio" })).toBeDefined();
});
it("opens a freshly read video on the first tap when activation is still available", async () => {
  const share = picker();
  const video = new Blob(["the movie"], { type: "video/mp4" });
  const original = { name: "Movie.mp4", read: async () => new Response(video) };
  const { host } = await mount(h(UnplayableMedia, { app: "Photos", kind: "video", original }));
  await click(open(host));
  expect(share).toHaveBeenCalledExactlyOnceWith({ files: [expect.any(File)] });
  const file = share.mock.calls[0]?.[0].files?.[0];
  expect(file).toMatchObject({ name: original.name, type: video.type });
  expect(await file?.text()).toBe("the movie");
});
it("rejects an untyped body even if the transport fails to release it", async () => {
  const cancel = vi.fn().mockRejectedValue(new Error("Offline"));
  const read = async () => new Response(new ReadableStream({ cancel }));
  const { host } = await show({ name: local.name, read });
  await click(download(host));
  expect(cancel).toHaveBeenCalledOnce();
  expect(saveBlob).not.toHaveBeenCalled();
  expect(getByRole(host, "status").textContent).toContain("Couldn’t download");
});
it("leaves a normal download to the browser and cancels the same link after sign-out", async () => {
  let active = true;
  const { host } = await show({ ...local, active: () => active });
  const link = getByRole(host, "link", { name: "Download audio" });
  const follow = async () => {
    let prevented: boolean | undefined;
    // Observe what React allowed, then keep jsdom from trying to navigate.
    document.addEventListener(
      "click",
      (event) => {
        prevented = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    await act(() =>
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
    );
    return prevented;
  };
  expect(await follow()).toBe(false);
  active = false;
  expect(await follow()).toBe(true);
  expect(getByRole(host, "status").textContent).toContain("no longer available");
  expect(saveBlob).not.toHaveBeenCalled();
});
it("reports a stalled or interrupted transfer and lets the user try again", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const pending = deferred<Response>();
  const read = vi
    .fn((_signal: AbortSignal) => pending.promise)
    .mockRejectedValueOnce(new DOMException("Connection lost", "AbortError"));
  const { host } = await show({ name: local.name, read });
  await click(download(host));
  expect(getByRole(host, "status").textContent).toContain("Couldn’t download");
  await click(download(host));
  await act(() => vi.advanceTimersByTimeAsync(120_000));
  expect(read.mock.calls[1]?.[0].aborted).toBe(true);
  expect(getByRole(host, "status").textContent).toContain("Couldn’t download");
  const late = voice();
  await act(() => pending.resolve(late));
  expect(late.bodyUsed).toBe(true);
  expect(saveBlob).not.toHaveBeenCalled();
  read.mockResolvedValueOnce(voice());
  await click(download(host));
  expect(saveBlob).toHaveBeenCalledOnce();
});
it.each([
  [401, "audio/ogg", "denied", "access"],
  [403, "audio/ogg", "denied", "access"],
  [404, "text/plain", "gone", "Couldn’t download"],
  [206, "audio/ogg", "a fragment", "Couldn’t download"],
  [200, "text/html", "<html>", "Couldn’t download"],
  [200, "video/mp4", "movie", "Couldn’t download"],
  [200, "audio/ogg", "", "Couldn’t download"],
] as const)("refuses %s %s %s and allows another attempt", async (status, type, body, message) => {
  const read = vi
    .fn(async () => voice())
    .mockResolvedValueOnce(new Response(body, { status, headers: { "content-type": type } }));
  const { host } = await show({ name: local.name, read });
  await click(download(host));
  expect(getByRole(host, "status").textContent).toContain(message);
  expect(saveBlob).not.toHaveBeenCalled();
  await click(download(host));
  expect(saveBlob).toHaveBeenCalledOnce();
  expect(queryByRole(host, "status")).toBeNull();
});
it.each(["stop", "leave", "sign out"])("does not pass on a late read after %s", async (how) => {
  const share = picker();
  const pending = deferred<Response>();
  const read = vi.fn((_signal: AbortSignal) => pending.promise);
  let active = true;
  const view = await show({ name: local.name, read, active: () => active });
  await click(open(view.host));
  await click(download(view.host));
  expect(read).toHaveBeenCalledOnce();
  expect(getByRole(view.host, "status").textContent).toContain("Getting the file");
  if (how === "leave") await view.unmount();
  else if (how === "stop") await click(getByRole(view.host, "button", { name: "Stop" }));
  else active = false;
  await act(() => pending.resolve(voice()));
  expect(read.mock.calls[0]?.[0].aborted).toBe(true);
  expect(share).not.toHaveBeenCalled();
  expect(saveBlob).not.toHaveBeenCalled();
  if (how === "stop") {
    expect(getByRole(view.host, "status").textContent).toContain("Stopped");
    read.mockResolvedValueOnce(voice());
    await click(download(view.host));
    expect(saveBlob).toHaveBeenCalledOnce();
  }
  if (how === "sign out") {
    expect(getByRole(view.host, "status").textContent).toContain("no longer available");
    await click(open(view.host));
    expect(read).toHaveBeenCalledOnce();
    expect(share).not.toHaveBeenCalled();
  }
});
it("uses the native sheet for both actions instead of navigating to a blob", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  const { host } = await show(local);
  expect(getByRole(host, "alert").textContent).toContain("Drive can't play");
  const link = getByRole(host, "link", { name: "Download audio" });
  const event = new MouseEvent("click", { bubbles: true, cancelable: true });
  await act(() => link.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  await click(open(host));
  expect(saveBlob).toHaveBeenCalledTimes(2);
  expect(saveBlob).toHaveBeenCalledWith(expect.any(File), local.name, local.blob.type);
});
