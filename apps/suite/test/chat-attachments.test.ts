// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  attachmentName,
  ChatModelError,
  MAX_ATTACHMENT_BYTES,
  uploadAttachment,
} from "../src/apps/chat/lib/model";
import {
  attachmentLabel,
  attachmentLinks,
  isAttachmentLink,
  isImageAttachment,
  messageAttachments,
} from "../src/apps/chat/lib/text";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));

import { Composer } from "../src/apps/chat/components/composer";
import { MessageText } from "../src/apps/chat/components/message-text";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const ROOM = `${ROOT}chat/rooms/a/`;
afterEach(() => vi.restoreAllMocks());

it("recognises files inside the room, never containers, chat data, ACLs or other places", () => {
  for (const href of [`${ROOM}abc.pdf`, `${ROOM}members/0123/12345678-notes.txt`])
    expect(isAttachmentLink(href, ROOM)).toBe(true);
  for (const href of [
    ROOM,
    `${ROOM}files/`,
    `${ROOM}2026/11/01.ttl`,
    `${ROOM}index.ttl`,
    `${ROOM}.acl`,
    `${ROOM}x.META`,
    `${ROOM}x.acr`,
    `${ROOM}x.jsonld`,
    `${ROOM}x.nt`,
    `${ROOM}x.n3`,
    `${ROOM}x.rdf`,
    `${ROOM}x.trig`,
    `${ROOM}x.nq`,
    `${ROOM}x.owl`,
    `${ROOM}a.pdf?x=1`,
    `${ROOM}a.pdf#x`,
    `${ROOT}chat/rooms/ab/c.pdf`,
    `${ROOT}elsewhere.pdf`,
  ])
    expect(isAttachmentLink(href, ROOM)).toBe(false);
  expect(isAttachmentLink(`${ROOM}a.pdf`, ROOM.slice(0, -1))).toBe(false);
});

it("labels attachments without the upload prefix and tolerates broken escapes", () => {
  expect(attachmentLabel(`${ROOM}0a1b2c3d-Trip%20plan.pdf`)).toBe("Trip plan.pdf");
  expect(attachmentLabel(`${ROOM}plain.pdf`)).toBe("plain.pdf");
  expect(attachmentLabel(`${ROOM}0a1b2c3d-`)).toBe("0a1b2c3d-");
  expect(attachmentLabel(`${ROOM}bad%E0.pdf`)).toBe("bad%E0.pdf");
});

it("names a file as it will be saved, whatever its address hides", () => {
  // Shown right to left, this read as "photo_exe.pdf".
  const file = (name: string) => attachmentLabel(`${ROOM}0a1b2c3d-${encodeURIComponent(name)}`);
  expect(file("photo_\u202efdp.exe")).toBe("photo_fdp.exe");
  expect(file("a\u200b\u2066b\u0000\n.txt\ufeff")).toBe("ab.txt");
  expect(file("résumé 日本.pdf")).toBe("résumé 日本.pdf");
  expect(attachmentLabel(`${ROOM}%E2%80%AE`)).toBe("file");
});

it("finds attachment links in paragraphs, quotes, lists and emphasis, once each", () => {
  const file = `${ROOM}0a1b2c3d-a.pdf`;
  const other = `${ROOM}0a1b2c3d-b.png`;
  const text = `See ${file} and https://example.org/x\n\n> ${file}\n\n- *${other}*\n\n\`\`\`\n${ROOM}c.txt\n\`\`\``;
  expect(attachmentLinks(text, ROOM)).toEqual([file, other]);
  expect(attachmentLinks("_nothing_ here", ROOM)).toEqual([]);
});

it("makes attachment names safe path segments that are never chat data", () => {
  expect(attachmentName("Trip plan (final).pdf")).toBe("Trip%20plan%20%28final%29.pdf");
  expect(attachmentName("../..")).toBe("file");
  expect(attachmentName("index.ttl")).toBe("index.ttl.txt");
  expect(attachmentName(".acl")).toBe("acl");
  expect(attachmentName("x.meta")).toBe("x.meta.txt");
  for (const extension of ["acr", "jsonld", "nt", "nq", "n3", "rdf", "owl", "trig"])
    expect(attachmentName(`data.${extension}`)).toBe(`data.${extension}.txt`);
  expect(attachmentName("a".repeat(300))).toHaveLength(100);
  // The same names in the wide letters of some keyboards.
  expect(attachmentName("index．ｔｔｌ")).toBe(`${encodeURIComponent("index．ｔｔｌ")}.txt`);
  for (const hidden of ["a/b.pdf", "a\\b.pdf", "a\u202eb.pdf", "a\n\u200bb.pdf", "a\ud800b.pdf"])
    expect(attachmentName(hidden)).toBe("a-b.pdf");
});

it("keeps a file's own name, whatever its language", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Files", members: [] });
  for (const name of [
    "My résumé (final).pdf",
    "日本.png",
    "Отчёт за год.docx",
    "تقرير.pdf",
    "100% sure? #1.txt",
    "👩‍🌾 it's *here*!.jpg",
  ]) {
    const url = await client.attach(room.url, new File(["x"], name));
    expect(url).toMatch(/^[\w:/.%~-]+$/);
    expect(attachmentLabel(url)).toBe(name);
    expect(isImageAttachment(url)).toBe(/(png|jpg)$/.test(name));
    // As it is sent: an address on a line of its own, listed with the room's files.
    expect(messageAttachments(`Here\n${url}`, room.url)).toEqual({ text: "Here", files: [url] });
    expect(await client.files(room.url)).toContain(url);
    await client.deleteAttachment(room.url, url);
    expect(await client.files(room.url)).not.toContain(url);
  }
});

it("shortens a very long name without losing its ending, and can delete it", async () => {
  const label = (name: string) => decodeURIComponent(attachmentName(name));
  expect(label(`${"a".repeat(300)}.pdf`)).toBe(`${"a".repeat(96)}.pdf`);
  const wide = label(`${"日".repeat(300)}.png`);
  expect(wide).toMatch(/^日+\.png$/);
  expect(new TextEncoder().encode(wide).length).toBeLessThanOrEqual(200);
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Files", members: [] });
  const url = await client.attach(room.url, new File(["x"], `${"日".repeat(300)}.png`));
  await client.deleteAttachment(room.url, url);
  expect(await client.files(room.url)).not.toContain(url);
  await expect(
    client.deleteAttachment(room.url, url.replace(/[^/]+$/, "0a1b2c3d-%E0%A4%A")),
  ).rejects.toMatchObject({ code: "invalid-input" });
});

it("uploads into the sender's own container, lists the file and refuses unsafe uploads", async () => {
  const pod = createDemoPod({ root: ROOT });
  const fetch = vi.fn(pod.fetch);
  const client = new ChatClient(fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Files", members: [] });
  const url = await client.attach(
    room.url,
    new File(["hello"], "Plan.txt", { type: "text/plain" }),
  );
  expect(url).toMatch(new RegExp(`^${room.url}members/[0-9a-f]{32}/[0-9a-f]{8}-Plan\\.txt$`));
  const put = fetch.mock.calls.find(([, init]) => init?.method === "PUT" && String(init.body));
  expect(put).toBeDefined();
  expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("if-none-match")).toBe("*");
  expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("content-type")).toBe("text/plain");
  expect(await client.files(room.url)).toContain(url);
  expect(await (await pod.fetch(url)).text()).toBe("hello");
  // RDF, pages, SVG, XML, script and malformed media types are stored as plain bytes.
  for (const type of [
    "text/turtle",
    "application/ld+json",
    "text/html",
    "application/xhtml+xml",
    "image/svg+xml",
    "text/xml",
    "text/javascript",
    "application/atom+xml",
    // Legacy aliases a server or an older client may still treat as script or RDF (R3).
    "application/x-javascript",
    "text/x-javascript",
    "text/javascript1.2",
    "text/jscript",
    "text/livescript",
    "application/x-ecmascript",
    "text/x-ecmascript",
    "text/x-turtle",
    "application/n3",
    "text/rdf+n3",
    "application/x-trig",
    "bad type",
  ]) {
    await client.attach(room.url, new File(["x"], "data", { type }));
    expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("content-type")).toBe(
      "application/octet-stream",
    );
  }
  // Office documents and other ordinary types keep their type.
  for (const type of [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/pdf",
  ]) {
    await client.attach(room.url, new File(["x"], "doc", { type }));
    expect(new Headers(fetch.mock.calls.at(-1)?.[1]?.headers).get("content-type")).toBe(type);
  }
  fetch.mockClear();
  const big = new File(["x"], "big.bin");
  Object.defineProperty(big, "size", { value: MAX_ATTACHMENT_BYTES + 1 });
  await expect(client.attach(room.url, big)).rejects.toMatchObject({ code: "too-large" });
  await expect(
    client.attach("https://evil.example/chat/rooms/a/", new File(["x"], "x")),
  ).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  // A non-member of a member-container room has nowhere to upload.
  await expect(
    uploadAttachment(pod.fetch, room.url, "https://bob.example/#me", new File(["x"], "x")),
  ).rejects.toBeInstanceOf(ChatModelError);
  // A failed write is reported.
  const failing = new ChatClient(
    async (input, init) =>
      init?.method === "PUT" ? new Response(null, { status: 403 }) : pod.fetch(input, init),
    ROOT,
    ME,
  );
  await expect(failing.attach(room.url, new File(["x"], "x"))).rejects.toThrow();
});

it("matches has:attachment against messages that link a room file", async () => {
  const client = new ChatClient(createDemoPod({ root: ROOT }).fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Files", members: [] });
  const url = await client.attach(room.url, new File(["x"], "a.pdf"));
  const withFile = await client.send(room.url, `Agenda ${url}`);
  await client.send(room.url, "No file https://example.org/a.pdf");
  const result = await client.search("has:attachment", { timeZone: "UTC" });
  expect(result.results.map(({ message }) => message.id)).toEqual([withFile.id]);
});

it("renders room files as Drive preview links and other links as external", () => {
  const file = `${ROOM}0a1b2c3d-Plan.pdf`;
  const html = renderToStaticMarkup(
    h(MessageText, { text: `- ${file}\n\nhttps://example.org/`, room: ROOM }),
  );
  expect(html).toContain(`href="/drive/p/${encodeRef(file)}"`);
  expect(html).toContain("Plan.pdf</a>");
  expect(html).toContain('href="https://example.org/" target="_blank"');
  expect(renderToStaticMarkup(h(MessageText, { text: file }))).toContain(`href="${file}"`);
});

async function pick(host: Element, file: File) {
  const input = host.querySelector('input[type="file"]') as HTMLInputElement;
  await act(async () => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

it.each(["saved", "denied"])("ignores a late Chat upload after Discard (%s)", async (outcome) => {
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error");
  let active = true;
  const pod = createDemoPod({ root: ROOT });
  const session: ChatSession = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
    active: () => active,
  };
  const upload = Promise.withResolvers<string>();
  const attach = vi.fn(() => upload.promise);
  const local = new ChatLocalState(ME);
  local.setDraft(ROOM, "Private draft");
  const view = await mount(
    h(ChatProvider, {
      session,
      children: h(Composer, {
        url: ROOM,
        attach,
        send: vi.fn(),
        editing: undefined,
        onEdit: vi.fn(),
        lastOwn: undefined,
      }),
    }),
  );
  await pick(view.host, new File(["x"], "Plans.pdf"));
  expect(attach).toHaveBeenCalledOnce();
  active = false;
  local.discardUnsent();
  await act(() =>
    outcome === "saved"
      ? upload.resolve(`${ROOM}0a1b2c3d-Plans.pdf`)
      : upload.reject({ status: 403 }),
  );
  expect(new ChatLocalState(ME).draft(ROOM)).toBe("");
  expect(error).not.toHaveBeenCalled();
});

it("attaches picked files below the draft, and explains failures", async () => {
  const pod = createDemoPod({ root: ROOT });
  const session: ChatSession = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  let finish: (value: string) => void = () => {};
  const attach = vi.fn(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const props = {
    url: ROOM,
    send: vi.fn(),
    editing: undefined,
    onEdit: vi.fn(),
    lastOwn: undefined,
  };
  const view = await mount(
    h(ChatProvider, { session, children: h(Composer, { ...props, attach }) }),
  );
  const field = view.host.querySelector("textarea") as HTMLTextAreaElement;
  const button = view.host.querySelector('button[aria-label="Attach files"]') as HTMLButtonElement;
  const clicked = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
  await click(button);
  expect(clicked).toHaveBeenCalled();
  await pick(view.host, new File(["x"], "Plan.pdf"));
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("Uploading Plan.pdf…");
  await act(async () => finish(`${ROOM}0a1b2c3d-Plan.pdf`));
  const attached = () =>
    [...view.host.querySelectorAll('[aria-label="Attached files"] .chat-file-name')].map(
      (node) => node.textContent,
    );
  expect(attached()).toEqual(["Plan.pdf"]);
  // The words stay words: no address is written into the message being typed.
  expect(field.value).toBe("");
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("");
  await pick(view.host, new File(["x"], "b.png"));
  await act(async () => finish(`${ROOM}0a1b2c3d-b.png`));
  expect(attached()).toEqual(["Plan.pdf", "b.png"]);
  await click(view.host.querySelector('[aria-label="Remove Plan.pdf"]') as Element);
  expect(attached()).toEqual(["b.png"]);
  const { toast } = await import("@jeswr/suite-ui");
  const error = vi.spyOn(toast, "error");
  attach.mockRejectedValueOnce(new ChatModelError("too-large"));
  await pick(view.host, new File(["x"], "big.bin"));
  expect(error).toHaveBeenLastCalledWith("big.bin is over 25 MB. Share it from Drive instead.");
  attach.mockRejectedValueOnce(new Error("offline"));
  await pick(view.host, new File(["x"], "c.bin"));
  expect(error).toHaveBeenLastCalledWith("Couldn't attach c.bin. Try again.");
  // An empty pick does nothing; without an attach handler no button shows.
  const before = attach.mock.calls.length;
  const input = view.host.querySelector('input[type="file"]') as HTMLInputElement;
  await act(async () => {
    Object.defineProperty(input, "files", { value: [], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(attach.mock.calls.length).toBe(before);
  await view.render(h(ChatProvider, { session, children: h(Composer, props) }));
  expect(view.host.querySelector('button[aria-label="Attach files"]')).toBeNull();
});

it("keeps a file dropped during an upload, or while editing, from opening in place of Chat", async () => {
  const pod = createDemoPod({ root: ROOT });
  const session: ChatSession = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const attach = vi.fn(() => new Promise<string>(() => {}));
  const props = {
    url: ROOM,
    send: vi.fn(),
    editing: undefined,
    onEdit: vi.fn(),
    lastOwn: undefined,
  };
  const render = (extra: object) =>
    h(ChatProvider, {
      session,
      children: h("div", { className: "chat-room" }, h(Composer, { ...props, ...extra })),
    });
  const view = await mount(render({ attach }));
  const drop = async () => {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
      value: { types: ["Files"], files: [new File(["x"], "b.pdf")] },
    });
    await act(async () => {
      view.host.querySelector("textarea")?.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  const { toast } = await import("@jeswr/suite-ui");
  const said = () =>
    (toast.getHistory().at(-1) as unknown as { title: { props: { children: string } } }).title.props
      .children;
  expect(await drop()).toBe(true);
  expect(attach).toHaveBeenCalledOnce();
  expect(await drop()).toBe(true);
  expect(attach).toHaveBeenCalledOnce();
  expect(said()).toBe("Wait for the upload to finish, then drop the file again.");
  await view.unmount();
  const second = await mount(render({}));
  view.host = second.host;
  expect(await drop()).toBe(true);
  expect(said()).toBe("You can't attach a file here.");
});

// Community Solid Server leaves ( ) ' ! * bare in its listings, and such files could not be deleted.
it("deletes a file however the pod spells its address, and only files somebody attached", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Files", members: [] });
  const folder = room.memberContainers?.[0]?.url as string;
  for (const name of ["Report (1).pdf", "Bob's *list*!.txt", `${"a".repeat(99)} more.pdf`]) {
    const url = await client.attach(room.url, new File(["x"], name));
    const bare = url.replace(/%2[1789A]/g, decodeURIComponent);
    const asked: string[] = [];
    const listing = new ChatClient(
      async (target, init) => {
        const request = new Request(target, init);
        if (request.method === "DELETE") asked.push(request.url);
        return pod.fetch(request.url === bare ? url : request.url, init);
      },
      ROOT,
      ME,
    );
    await listing.deleteAttachment(room.url, bare);
    expect(asked).toEqual([bare]);
    expect(await client.files(room.url)).not.toContain(url);
  }
  for (const name of [
    "a.ttl",
    "a%2Ettl",
    ".acl",
    "a%2Fb.pdf",
    "2026/",
    "a%0Ab.pdf",
    "",
    "a.\uff54tl",
  ])
    await expect(
      client.deleteAttachment(room.url, new URL(`${folder}${name}`).href),
    ).rejects.toMatchObject({ code: "invalid-input" });
});
