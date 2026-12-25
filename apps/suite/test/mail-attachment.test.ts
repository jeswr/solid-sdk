// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { unzipSync } from "fflate";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const { client, session, toast, saveBlob } = vi.hoisted(() => ({
  client: { binaryFetch: vi.fn() },
  session: { fetch: globalThis.fetch, storageUrl: "https://pod.example/", webId: "" },
  toast: { success: vi.fn(), error: vi.fn() },
  saveBlob: vi.fn(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast,
}));
vi.mock("../src/lib/native/save-file", () => ({ saveBlob }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("../src/apps/mail/state/mail-context", () => ({
  useMail: () => ({ client, session }),
}));

import { MailAttachment } from "../src/apps/mail/components/attachment";
import { MailAttachments } from "../src/apps/mail/components/attachments";
import { mailErrorMessage } from "../src/apps/mail/lib/client";
import { downloadMessage } from "../src/apps/mail/state/files";

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

it.each([
  ["invoice.html", "text/html"],
  ["diagram.svg", "image/svg+xml"],
  ["photo.png", "image/png"],
])("offers %s as a file to save, never as a page", async (name, contentType) => {
  const published = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:${published.size}`;
    published.set(url, blob as Blob);
    return url;
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  client.binaryFetch.mockResolvedValue(
    new Response("bytes", { headers: { "content-type": contentType } }),
  );
  const attachment = {
    url: `https://pod.example/mail/${name}`,
    name,
    contentType,
    size: 5,
  } as Parameters<typeof MailAttachment>[0]["attachment"];
  const view = await mount(h(MailAttachment, { attachment }));
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() => {
    const links = [...document.querySelectorAll<HTMLAnchorElement>("a[download]")];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.download).toBe(name);
      expect(published.get(link.getAttribute("href") ?? "")?.type).toBe(
        contentType === "image/png" ? contentType : "application/octet-stream",
      );
    }
  });
  for (const blob of published.values()) expect(blob.type).not.toMatch(/html|svg/);
  await view.unmount();
});

type File = Parameters<typeof MailAttachment>[0]["attachment"];
const file = (name: string, contentType = "text/plain", size = 5): File => ({
  url: `https://pod.example/mail/${name}`,
  name,
  contentType,
  size,
});
const named = (name: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLElement;
const status = () => document.querySelector('[role="status"]')?.textContent;
/** Answers with each file's own name, but for the files that are to fail. */
const serve = (...broken: string[]) =>
  client.binaryFetch.mockImplementation(async (url: string) => {
    const name = url.split("/").at(-1) as string;
    return broken.includes(name)
      ? new Response(null, { status: 500 })
      : new Response(name, { headers: { "content-type": "text/plain" } });
  });

it("saves all of a message's files to Drive once, and then only what is missing", async () => {
  const pod = createDemoPod({ root: "https://pod.example/" });
  Object.assign(session, { fetch: pod.fetch, webId: `${pod.root}profile/card#me` });
  const stored = async (name: string) =>
    (await pod.fetch(`${pod.root}drive/Mail%20attachments/${name}`)).status;
  const attachments = ["a.txt", "b.txt", "c.txt"].map((name) => file(name));
  serve("b.txt");
  const view = await mount(h(MailAttachments, { attachments, subject: "Plans" }));
  const save = named("Save all to Drive");
  await act(() => {
    // Two presses before the page has changed.
    save.click();
    save.click();
  });
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
  expect(client.binaryFetch).toHaveBeenCalledTimes(3);
  expect(toast.error.mock.calls[0]?.[0]).toBe("Saved 2 of 3 files. “b.txt” couldn't be saved.");
  expect([await stored("a.txt"), await stored("b.txt"), await stored("c.txt")]).toEqual([
    200, 404, 200,
  ]);
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(status()).toBe("");
  serve();
  client.binaryFetch.mockClear();
  await click(named("Save the rest to Drive"));
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalled());
  expect(client.binaryFetch).toHaveBeenCalledOnce();
  expect(toast.success.mock.calls[0]?.[0]).toBe("1 file saved");
  expect(await stored("b.txt")).toBe(200);
  // Nothing at all could be read: no success is claimed.
  serve("a.txt", "b.txt", "c.txt");
  toast.error.mockClear();
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await click(named("Save all to Drive"));
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(toast.error.mock.calls[0]?.[0]).toMatch(/^No files were saved\./);
  await view.unmount();
});

it("downloads all files as one archive, says how far it is and names what is missing", async () => {
  let archive: Blob | undefined;
  saveBlob.mockImplementation(async (blob: Blob) => {
    archive = blob;
    return true;
  });
  const names = () => archive?.arrayBuffer().then((b) => Object.keys(unzipSync(new Uint8Array(b))));
  serve();
  const slow = deferred<Response>();
  client.binaryFetch.mockImplementationOnce(() => slow.promise);
  // Two files with one name both arrive.
  const attachments = [file("a.txt"), { ...file("b.txt"), name: "a.txt" }];
  const view = await mount(h(MailAttachments, { attachments, subject: "Plans: May" }));
  await click(named("Download all"));
  await click(named("Download all"));
  expect(status()).toBe("Preparing 1 of 2…");
  slow.resolve(new Response("one"));
  await vi.waitFor(() => expect(saveBlob).toHaveBeenCalledOnce());
  expect(saveBlob.mock.calls[0]?.[1]).toMatch(/^Plans.*May\.zip$/);
  expect(await names()).toEqual(["a.txt", "a (1).txt"]);
  expect(toast.error).not.toHaveBeenCalled();
  serve("b.txt");
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await click(named("Download all"));
  await vi.waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  expect(toast.error.mock.calls[0]?.[0]).toBe(
    "Downloaded 1 of 2 files. “a (1).txt” couldn't be downloaded.",
  );
  serve("a.txt", "b.txt");
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await click(named("Download all"));
  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenLastCalledWith("The files couldn't be downloaded. Try again."),
  );
  await view.render(h(MailAttachments, { attachments: [file("a.txt")], subject: "Plans" }));
  expect(named("Download all")).toBeUndefined();
  await view.unmount();
});

it("explains access refusals for a file and its original message without offering a download", async () => {
  client.binaryFetch.mockImplementation(async () => new Response(null, { status: 403 }));
  const attachment = file("private.txt");
  const view = await mount(h(MailAttachment, { attachment }));
  await click(view.host.querySelector("button") as HTMLButtonElement);
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "You don't have access",
    ),
  );
  expect(document.querySelector("a[download]")).toBeNull();
  await expect(downloadMessage(client, "https://pod.example/mail/m.eml")).rejects.toMatchObject({
    code: "forbidden",
    status: 403,
  });
  expect(mailErrorMessage({ status: 403, message: "private details" })).toBe(
    "You don't have access to this",
  );
  await view.unmount();
});

it("names inaccessible files while keeping the other copies and never downloads an empty archive", async () => {
  const pod = createDemoPod({ root: "https://pod.example/" });
  Object.assign(session, { fetch: pod.fetch, webId: `${pod.root}profile/card#me` });
  const attachments = [file("plans.txt"), file("private.txt")];
  let allDenied = false;
  client.binaryFetch.mockImplementation(async (url: string) =>
    allDenied || url.endsWith("private.txt")
      ? new Response(null, { status: 403 })
      : new Response("Plans"),
  );
  saveBlob.mockResolvedValue(true);
  const view = await mount(h(MailAttachments, { attachments, subject: "Rota" }));
  await click(named("Save all to Drive"));
  await vi.waitFor(() =>
    expect(toast.error.mock.calls[0]?.[0]).toBe(
      "Saved 1 of 2 files. “private.txt” couldn't be saved. You don't have access.",
    ),
  );
  await click(named("Download all"));
  await vi.waitFor(() =>
    expect(toast.error.mock.calls[1]?.[0]).toBe(
      "Downloaded 1 of 2 files. “private.txt” couldn't be downloaded. You don't have access.",
    ),
  );
  const archive = saveBlob.mock.calls[0]?.[0] as Blob;
  expect(Object.keys(unzipSync(new Uint8Array(await archive.arrayBuffer())))).toEqual([
    "plans.txt",
  ]);
  allDenied = true;
  await click(named("Download all"));
  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenLastCalledWith("You don't have access to these files."),
  );
  expect(saveBlob).toHaveBeenCalledOnce();
  await click(named("Save the rest to Drive"));
  await vi.waitFor(() =>
    expect(toast.error).toHaveBeenLastCalledWith(
      "No files were saved. You don't have access to this",
    ),
  );
  expect(toast.success).not.toHaveBeenCalled();
  await view.unmount();
});

it("shows a small picture once its button is near the screen, and lets go of it", async () => {
  const watched: { near: (is: boolean) => void }[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(done: (entries: { isIntersecting: boolean }[]) => void) {
        watched.push({ near: (isIntersecting) => done([{ isIntersecting }]) });
      }
      observe() {}
      disconnect() {}
    },
  );
  const created = vi.spyOn(URL, "createObjectURL").mockImplementation(() => "blob:picture");
  const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const show = (attachment: File, type: string) => {
    client.binaryFetch.mockImplementation(
      async () => new Response("x", { headers: { "content-type": type } }),
    );
    return mount(h(MailAttachment, { attachment }));
  };
  // Neither a drawing that could hold code nor a big photo is loaded unasked.
  for (const attachment of [
    file("a.svg", "image/svg+xml"),
    file("big.png", "image/png", 5 * 1024 * 1024 + 1),
  ])
    await (await show(attachment, attachment.contentType)).unmount();
  expect(watched).toHaveLength(0);
  const view = await show(file("photo.png", "image/png"), "image/png");
  await act(() => watched[0]?.near(false));
  expect(client.binaryFetch).not.toHaveBeenCalled();
  await act(() => watched[0]?.near(true));
  await vi.waitFor(() =>
    expect(view.host.querySelector("img")?.getAttribute("src")).toBe("blob:picture"),
  );
  expect(view.host.textContent).toContain("photo.png");
  // Opening it doesn't read the file again.
  await click(view.host.querySelector("button") as Element);
  expect(client.binaryFetch).toHaveBeenCalledOnce();
  // A picture the browser can't draw gives its place back to the icon.
  await act(() => view.host.querySelector("img")?.dispatchEvent(new Event("error")));
  expect(view.host.querySelector("img")).toBeNull();
  const made = created.mock.calls.length;
  await view.unmount();
  expect(revoked).toHaveBeenCalledTimes(made);
  // The storage says it is a page after all: the icon stays.
  const page = await show(file("page.png", "image/png"), "text/html");
  await act(() => watched[1]?.near(true));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(client.binaryFetch).toHaveBeenCalledTimes(2);
  expect(page.host.querySelector("img")).toBeNull();
  await page.unmount();
  vi.stubGlobal("IntersectionObserver", undefined);
});
