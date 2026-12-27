// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra

import { unzipSync } from "fflate";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const { client, session, toast, saveBlob } = vi.hoisted(() => ({
  client: { binaryFetch: vi.fn(), draft: vi.fn() },
  session: {
    fetch: globalThis.fetch,
    storageUrl: "https://pod.example/",
    webId: "",
    active: (): boolean => true,
  },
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
import { MailClient, mailErrorMessage } from "../src/apps/mail/lib/client";
import { MailError } from "../src/apps/mail/lib/model";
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

it.each([
  "plans.txt",
  "minutes.txt",
])("releases the preview when a draft reuses a file address for %s", async (name) => {
  const pod = createDemoPod({ root: session.storageUrl });
  const mail = new MailClient(pod.fetch, pod.root, `${pod.root}profile/card#me`, "demo");
  client.binaryFetch.mockImplementation(mail.binaryFetch);
  client.draft.mockImplementation(mail.draft.bind(mail));
  const published = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    const url = `blob:file${published.size}`;
    published.set(url, blob as Blob);
    return url;
  });
  const revoked = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const saved = await mail.saveDraft("personal", {
    to: ["bob@example.org"],
    cc: [],
    subject: "Plans",
    text: "Files",
  });
  const draft = await mail.attachToDraft(saved, new File(["first"], "plans.txt"));
  const {
    thread,
    attachments: [original],
  } = await mail.draft(draft.iri);
  const render = async () =>
    h(MailAttachments, {
      attachments: (await mail.thread(thread)).messages[0]?.attachments ?? [],
      subject: "Plans",
    });
  const view = await mount(await render());
  const open = async (filename: string) => {
    await click(view.host.querySelector("button") as Element);
    return vi.waitFor(() => {
      const href = document.querySelector(`a[download="${filename}"]`)?.getAttribute("href");
      expect(href).toBeTruthy();
      return href as string;
    });
  };
  const first = await open("plans.txt");
  expect(await published.get(first)?.text()).toBe("first");
  const empty = await mail.detachFromDraft(draft, original?.url as string);
  const updated = await mail.attachToDraft(empty, new File(["later"], name));
  expect((await mail.draft(updated.iri)).attachments[0]?.url).toBe(original?.url);
  await view.render(await render());
  expect(document.querySelector("a[download]")).toBeNull();
  expect(revoked).toHaveBeenCalledWith(first);
  expect(await published.get(await open(name))?.text()).toBe("later");
  expect(client.binaryFetch).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it("checks the draft again before publishing any preview or download of a reused address", async () => {
  const draft = { iri: "https://pod.example/mail/draft", etag: '"first"' };
  const checked = deferred<void>();
  client.draft.mockReturnValueOnce(checked.promise);
  client.binaryFetch.mockResolvedValueOnce(new Response("different data"));
  const publish = vi.spyOn(URL, "createObjectURL");
  const view = await mount(
    h(MailAttachments, {
      attachments: [{ ...file("agenda.txt"), draft }],
      subject: "Plans",
    }),
  );
  await click(view.host.querySelector("button") as Element);
  await vi.waitFor(() =>
    expect(client.draft).toHaveBeenCalledExactlyOnceWith(draft.iri, draft.etag),
  );
  expect(publish).not.toHaveBeenCalled();
  await act(() => checked.reject(new MailError("conflict", 412)));
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed elsewhere");
  expect(publish).not.toHaveBeenCalled();
  expect(document.querySelector("a[download]")).toBeNull();
  expect(named("Save to Drive").hasAttribute("disabled")).toBe(true);
  await view.unmount();
});

it("does not offer a preview or download after the reading session ends", async () => {
  const pending = deferred<Response>();
  const active = vi.spyOn(session, "active");
  const publish = vi.spyOn(URL, "createObjectURL");
  client.binaryFetch.mockReturnValueOnce(pending.promise);
  const view = await mount(h(MailAttachment, { attachment: file("letter.txt") }));
  await click(view.host.querySelector("button") as Element);
  expect(client.binaryFetch).toHaveBeenCalledOnce();
  active.mockReturnValue(false);
  await act(() => pending.resolve(new Response("Private letter")));
  expect(publish).not.toHaveBeenCalled();
  expect(document.querySelector("a[download]")).toBeNull();
});

it("shares the pending thumbnail request with the opened picture", async () => {
  const pending = deferred<Response>();
  let near = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(done: (entries: { isIntersecting: boolean }[]) => void) {
        near = () => done([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  client.binaryFetch.mockImplementation(() => pending.promise);
  const view = await mount(h(MailAttachment, { attachment: file("photo.png", "image/png") }));
  await act(() => near());
  expect(client.binaryFetch).toHaveBeenCalledOnce();
  await click(view.host.querySelector("button") as Element);
  await act(() =>
    pending.resolve(new Response("png", { headers: { "content-type": "image/png" } })),
  );
  await vi.waitFor(() => expect(document.querySelector("a[download]")).toBeTruthy());
  expect(client.binaryFetch).toHaveBeenCalledOnce();
  await view.unmount();
  vi.stubGlobal("IntersectionObserver", undefined);
});

it.each([
  "Download all",
  "Save all to Drive",
])("cancels %s without a download, more writes or notices after an account change", async (action) => {
  const pod = createDemoPod({ root: session.storageUrl });
  Object.assign(session, { fetch: pod.fetch, webId: `${pod.root}profile/card#me` });
  const end = deferred<Response>();
  client.binaryFetch
    .mockResolvedValueOnce(new Response("personal information"))
    .mockReturnValueOnce(end.promise);
  const attachments = [file("private.txt"), file("salary.txt")];
  const show = () => h(MailAttachments, { attachments, subject: "Private papers" });
  const view = await mount(show());
  await click(named(action));
  await vi.waitFor(() => expect(client.binaryFetch).toHaveBeenCalledTimes(2));
  const signal = client.binaryFetch.mock.calls[1]?.[1]?.signal;
  const owner = session.webId;
  session.webId = "https://other.example/profile#me";
  try {
    await view.render(show());
    expect(signal?.aborted).toBe(true);
    await act(() => {
      end.resolve(
        action === "Download all" ? new Response(null, { status: 403 }) : new Response("personal"),
      );
    });
    expect(saveBlob).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect((await pod.fetch(`${pod.root}drive/Mail%20attachments/salary.txt`)).status).toBe(404);
    expect(status()).toBe("");
  } finally {
    session.webId = owner;
    await view.unmount();
  }
});

it.each([
  "preparing",
  "saving",
])("checks the live account while %s the ZIP before the reader unmounts", async (stage) => {
  let active = true;
  vi.spyOn(session, "active").mockImplementation(() => active);
  const second = deferred<Response>();
  const saved = deferred<boolean>();
  client.binaryFetch
    .mockResolvedValueOnce(new Response("personal"))
    .mockReturnValueOnce(second.promise);
  saveBlob.mockImplementation(() => saved.promise);
  const view = await mount(
    h(MailAttachments, {
      attachments: [file("personal.txt"), file("private.txt")],
      subject: "Salary",
    }),
  );
  await click(named("Download all"));
  await vi.waitFor(() => expect(client.binaryFetch).toHaveBeenCalledTimes(2));
  if (stage === "preparing") active = false;
  await act(() => second.resolve(new Response(null, { status: 403 })));
  if (stage === "saving") {
    await vi.waitFor(() => expect(saveBlob).toHaveBeenCalledOnce());
    active = false;
  }
  await act(() => saved.resolve(true));
  await vi.waitFor(() => expect(client.binaryFetch.mock.calls[1]?.[1]?.signal.aborted).toBe(true));
  expect(saveBlob).toHaveBeenCalledTimes(stage === "preparing" ? 0 : 1);
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
  await view.unmount();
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

it.each([
  "saved",
  "cached miss for a renamed file",
  "unreadable",
  "replaced",
  "missing",
])("checks the exact Drive destination after a lost response (%s)", async (outcome) => {
  const pod = createDemoPod({ root: session.storageUrl });
  const folder = `${pod.root}drive/Mail%20attachments/`;
  const written: string[] = [];
  const renamed = outcome === "cached miss for a renamed file";
  if (renamed) await pod.fetch(`${folder}a.txt`, { method: "PUT", body: "older" });
  let denyRead = outcome === "unreadable";
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const cache = init?.cache ?? (input instanceof Request ? input.cache : undefined);
    if (renamed && method === "GET" && url === `${folder}a%20(1).txt` && cache !== "no-store")
      return new Response(null, { status: 404 });
    if (denyRead && method === "GET" && url === `${folder}a.txt` && written.length)
      return new Response(null, { status: 403 });
    const response = await pod.fetch(input, init);
    if (method === "PUT" && response.ok && url.startsWith(folder) && url !== folder) {
      written.push(decodeURIComponent(url.slice(folder.length)));
      if (written.length === 1) {
        if (outcome === "missing") await pod.fetch(url, { method: "DELETE" });
        if (outcome === "replaced") await pod.fetch(url, { method: "PUT", body: "other" });
        throw new TypeError("Lost answer");
      }
    }
    return response;
  };
  Object.assign(session, { fetch, webId: `${pod.root}profile/card#me` });
  serve();
  const attachments = [file("a.txt"), file("b.txt")];
  const view = await mount(h(MailAttachments, { attachments, subject: "Plans" }));
  await click(named("Save all to Drive"));
  if (outcome === "saved" || renamed) {
    await vi.waitFor(() => expect(toast.success.mock.calls[0]?.[0]).toBe("2 files saved"));
    expect(toast.error).not.toHaveBeenCalled();
  } else {
    await vi.waitFor(() => expect(named("Save the rest to Drive")).toBeTruthy());
    expect(toast.error.mock.calls[0]?.[0]).toContain("a.txt");
    if (outcome === "unreadable") {
      expect(toast.error.mock.calls[0]?.[0]).toContain("You don't have access");
      await click(named("Save the rest to Drive"));
      await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
      expect(written).toEqual(["a.txt", "b.txt"]);
      denyRead = false;
    }
    await click(named("Save the rest to Drive"));
    await vi.waitFor(() => expect(toast.success.mock.calls[0]?.[0]).toBe("1 file saved"));
  }
  const contents = async (name: string) => (await pod.fetch(`${folder}${name}`)).text();
  if (renamed) {
    expect(written).toEqual(["a (1).txt", "b.txt"]);
    expect(await contents("a.txt")).toBe("older");
    expect(await contents("a%20(1).txt")).toBe("a.txt");
  } else if (outcome === "replaced") {
    expect(written).toEqual(["a.txt", "b.txt", "a (1).txt"]);
    expect(await contents("a.txt")).toBe("other");
    expect(await contents("a%20(1).txt")).toBe("a.txt");
  } else {
    expect(written).toEqual(
      outcome === "missing" ? ["a.txt", "b.txt", "a.txt"] : ["a.txt", "b.txt"],
    );
    expect(await contents("a.txt")).toBe("a.txt");
  }
  expect(await contents("b.txt")).toBe("b.txt");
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

it("saves the unaltered original through the phone and browser file saver", async () => {
  const bytes = new Uint8Array([65, 13, 10, 0, 255, 160, 13, 10]);
  client.binaryFetch.mockResolvedValueOnce(
    new Response(bytes, { headers: { "content-type": "text/html" } }),
  );
  const clicked = vi
    .spyOn(window.HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  await downloadMessage(client, "https://pod.example/mail/Trip%20plan.eml");
  expect(saveBlob).toHaveBeenCalledExactlyOnceWith(
    expect.any(Blob),
    "Trip plan.eml",
    "message/rfc822",
  );
  const file = saveBlob.mock.calls[0]?.[0] as Blob;
  expect(file.type).toBe("message/rfc822");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
  expect(clicked).not.toHaveBeenCalled();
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
