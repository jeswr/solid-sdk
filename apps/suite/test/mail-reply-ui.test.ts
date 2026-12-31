// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
// biome-ignore-all lint/style/noNonNullAssertion: Tests establish fixture entries before use.
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { folderIriFromKey, MailClient } from "../src/apps/mail/lib/client";
import { MailError, settingsDocument } from "../src/apps/mail/lib/model";
import { saveSignature } from "../src/apps/mail/state/signature";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { decodeRef, encodeRef } from "../src/lib/refs";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  params: new URLSearchParams(),
  session: {
    mode: "demo",
    webId: "https://mail.example/profile/card#me",
    storageUrl: "https://mail.example/",
    subscribe: () => () => undefined,
  },
  router: { push: vi.fn(), replace: vi.fn() },
  invalidate: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  useSearchParams: () => mocks.params,
}));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("../src/apps/mail/state/mail-context", () => ({
  useMail: () => ({
    client,
    account: "other",
    settledAccount: () => Promise.resolve("other"),
    session: mocks.session,
    invalidate: mocks.invalidate,
  }),
}));

import { AUTOSAVE_MS, ComposePage } from "../src/apps/mail/components/compose";
import {
  currentToken,
  RecipientField,
  suggestionsFor,
} from "../src/apps/mail/components/recipient-field";
import { ReplyActions, replyHref } from "../src/apps/mail/components/reply-actions";

const root = "https://reply-ui.demo.pod/";
const MBOX = [
  "From sender@example.org Thu Jan 01 00:00:00 2026",
  "Message-ID: <first@example.org>",
  "Delivered-To: sam@example.net",
  "Received: from mx.example.org by mx.example.net; Sun, 01 Mar 2026 10:00:00 +0000",
  "From: Mira Vale <mira@example.org>",
  "To: Sam Owner <sam@example.net>",
  "Cc: Alex Moss <alex@example.org>",
  "Date: Sun, 01 Mar 2026 10:00:00 GMT",
  "Subject: Garden rota",
  "X-Gmail-Labels: Inbox",
  "",
  "Who waters on Thursday?",
  "",
].join("\n");
let client: MailClient;
let reconnect: () => MailClient;
let first: string;
let thread: string;
async function settle() {
  for (let i = 0; i < 5; i++) await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.params = new URLSearchParams();
  const pod = createDemoPod({ root });
  reconnect = () => new MailClient(pod.fetch, root, `${root}profile/card#me`, "demo");
  client = reconnect();
  async function* chunks() {
    yield new TextEncoder().encode(MBOX);
  }
  await client.importMailbox("personal", chunks());
  const inbox = folderIriFromKey(client.root("personal"), "inbox");
  thread = (await client.threads("personal", inbox)).items[0]!.iri;
  first = (await client.thread(thread)).messages[0]!.iri;
});
afterEach(() => vi.restoreAllMocks());
function field(host: HTMLElement, label: string) {
  const id = [...host.querySelectorAll("label")].find((n) => n.textContent === label)?.htmlFor;
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id="${id}"]`);
  if (!input) throw new Error(`Missing ${label}`);
  return input;
}
function button(host: HTMLElement, text: string) {
  const found = [...host.querySelectorAll("button")].find((b) => b.textContent === text);
  if (!found) throw new Error(`Missing button ${text}`);
  return found;
}
async function type(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    input.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  await act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("links Reply, Reply all and Forward to a prefilled compose", async () => {
  expect(replyHref(first, "all")).toBe(`/mail/compose?reply=${encodeRef(first)}&mode=all`);
  const many = await mount(
    h(ReplyActions, {
      iri: first,
      others: 2,
      subject: "Garden rota",
      thread,
      details: null,
    }),
  );
  const links = [...many.host.querySelectorAll("a")].map((a) => a.textContent);
  expect(links).toEqual(["Reply", "Reply all", "Forward"]);
  expect(many.host.querySelector("nav")?.getAttribute("aria-label")).toBe("Answer this message");
  await many.unmount();
  const one = await mount(
    h(ReplyActions, {
      iri: first,
      others: 1,
      subject: "Garden rota",
      thread,
      details: null,
    }),
  );
  expect([...one.host.querySelectorAll("a")].map((a) => a.textContent)).toEqual([
    "Reply",
    "Forward",
  ]);
  await one.unmount();
});

it("offers the message as a file only when it is kept, and prints the conversation", async () => {
  const onPrint = vi.fn();
  const props = { iri: first, others: 1, subject: "Garden rota", thread, details: null };
  const view = await mount(h(ReplyActions, { ...props, onPrint }));
  const menu = async () => {
    await key(view.host.querySelector('[aria-label="More about this message"]')!, "Enter");
    return (name: string) =>
      [...document.querySelectorAll('[role="menuitem"]')].find((n) => n.textContent === name);
  };
  let item = await menu();
  expect(item("Download message")).toBeUndefined();
  await click(item("Print conversation")!);
  expect(onPrint).toHaveBeenCalledOnce();
  const original = `${root}mail/personal/originals/1.eml`;
  await view.render(h(ReplyActions, { ...props, onPrint, original }));
  const read = vi.spyOn(client, "binaryFetch").mockResolvedValue(new Response("raw"));
  const published = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:message");
  const saved: string[] = [];
  vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
  item = await menu();
  await click(item("Download message")!);
  await settle();
  expect(read).toHaveBeenCalledWith(original);
  expect(saved).toEqual(["1.eml"]);
  expect((published.mock.calls[0]![0] as Blob).type).toBe("message/rfc822");
  await view.unmount();
});

it("prefills a reply all, saves it in the message's account and joins the conversation", async () => {
  mocks.params.set("reply", encodeRef(first));
  mocks.params.set("mode", "all");
  const view = await mount(h(ComposePage));
  await settle();
  expect(view.host.querySelector("h1")?.textContent).toBe("Reply all");
  expect(field(view.host, "To").value).toBe("mira@example.org");
  expect(field(view.host, "Cc").value).toBe("alex@example.org");
  expect(field(view.host, "Subject").value).toBe("Re: Garden rota");
  expect(field(view.host, "Message").value).toBe("");
  await click(button(view.host, "Show quoted text"));
  expect(field(view.host, "Message").value).toContain("> Who waters on Thursday?");
  await click(button(view.host, "Save draft"));
  await settle();
  const target = mocks.router.replace.mock.calls[0]?.[0] as string;
  expect(target).toMatch(/^\/mail\/compose\?draft=/);
  const iri = decodeRef(decodeURIComponent(target.split("draft=")[1] as string));
  expect(client.accountOf(iri)).toBe("personal");
  expect(await client.draft(iri)).toMatchObject({ inReplyTo: first, thread });
  const conversation = await client.thread(thread);
  expect(conversation.messages.map((m) => m.draft)).toEqual([false, true]);
  await view.unmount();
  // Editing the saved reply keeps its account and answered message.
  mocks.params = new URLSearchParams({ draft: encodeRef(iri) });
  const edit = await mount(h(ComposePage));
  await settle();
  expect(edit.host.querySelector("h1")?.textContent).toBe("Edit draft");
  const save = vi.spyOn(client, "saveDraft");
  // Expand to replace the whole draft, including the saved quote.
  expect(field(edit.host, "Message").value).toBe("");
  await click(button(edit.host, "Show quoted text"));
  expect(field(edit.host, "Message").value).toContain("> Who waters on Thursday?");
  await type(field(edit.host, "Message"), "Me, Thursday.");
  expect(edit.host.querySelector("[aria-controls][aria-expanded=true]")).toBeNull();
  await click(button(edit.host, "Save draft"));
  await settle();
  expect(save.mock.calls[0]?.[0]).toBe("personal");
  expect(save.mock.calls[0]?.[1]).not.toHaveProperty("inReplyTo");
  expect(await client.draft(iri)).toMatchObject({ inReplyTo: first, text: "Me, Thursday." });
  await edit.unmount();
});

it("keeps a folded quote through edits, a save and a reopened reply with a signature", async () => {
  saveSignature(mocks.session, "Sam");
  try {
    mocks.params.set("reply", encodeRef(first));
    const save = vi.spyOn(client, "saveDraft");
    const view = await mount(h(ComposePage));
    await settle();
    const message = field(view.host, "Message");
    const signature = "\n\n-- \nSam";
    expect(message.value).toBe(signature);
    const show = button(view.host, "Show quoted text");
    expect(show.getAttribute("aria-expanded")).toBe("false");
    expect(show.getAttribute("aria-controls")).toBe(message.id);
    expect(document.getElementById(message.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Quoted text will be sent with your reply.",
    );
    await click(show);
    const quote = message.value.slice(signature.length);
    expect(quote).toMatch(
      /^\n\nOn .+, Mira Vale <mira@example.org> wrote:\n> Who waters on Thursday\?$/,
    );
    expect(message.selectionStart).toBe(0);
    const hide = button(view.host, "Hide quoted text");
    expect(hide.getAttribute("aria-expanded")).toBe("true");
    await click(hide);
    expect([message.value, message.selectionStart]).toEqual([signature, 0]);
    expect(save).not.toHaveBeenCalled();
    const writing = "I can.\n\nAfter lunch.";
    await type(message, writing + signature);
    await click(button(view.host, "Show quoted text"));
    expect(message.value).toBe(writing + signature + quote);
    const edited = quote.replace("Who waters", "Who can water");
    await type(message, writing + signature + edited);
    await click(button(view.host, "Hide quoted text"));
    expect(message.selectionStart).toBe(writing.length);
    expect(message.value).toBe(writing + signature);
    await click(button(view.host, "Save draft"));
    await settle();
    const href = mocks.router.replace.mock.calls[0]?.[0] as string;
    mocks.params = new URL(href, root).searchParams;
    const iri = decodeRef(mocks.params.get("draft")!);
    expect((await client.draft(iri)).text).toBe(writing + signature + edited);
    await view.unmount();
    const again = await mount(h(ComposePage));
    await settle();
    const draft = field(again.host, "Message");
    expect([draft.value, draft.selectionStart]).toEqual([writing + signature, writing.length]);
    await click(button(again.host, "Show quoted text"));
    expect(draft.value).toBe(writing + signature + edited);
    await type(draft, `${draft.value}\nActually, before lunch.`);
    expect(again.host.textContent).not.toContain("Hide quoted text");
    await click(button(again.host, "Save draft"));
    await settle();
    await again.unmount();
    const inline = await mount(h(ComposePage));
    await settle();
    expect(field(inline.host, "Message").value).toBe(draft.value);
    expect(inline.host.textContent).not.toContain("Show quoted text");
    await inline.unmount();
  } finally {
    saveSignature(mocks.session, "");
  }
});

it("autosaves the entire reply and keeps typing in place as the draft gets its address", async () => {
  mocks.params.set("reply", encodeRef(first));
  const view = await mount(h(ComposePage));
  await settle();
  const message = field(view.host, "Message");
  const save = vi.spyOn(client, "saveDraft");
  vi.useFakeTimers();
  try {
    const wait = () => act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 100));
    await click(button(view.host, "Show quoted text"));
    const quote = message.value;
    expect(quote).toContain("> Who waters on Thursday?");
    await click(button(view.host, "Hide quoted text"));
    await wait();
    expect(save).not.toHaveBeenCalled();
    await type(message, "I can.");
    await wait();
    expect(save).toHaveBeenCalledOnce();
    const href = mocks.router.replace.mock.calls[0]?.[0] as string;
    mocks.params = new URL(href, root).searchParams;
    const iri = decodeRef(mocks.params.get("draft")!);
    expect((await client.draft(iri)).text).toBe(`I can.${quote}`);
    await type(message, "I can. See you there!");
    await view.render(h(ComposePage));
    expect(field(view.host, "Message")).toBe(message);
    expect(message.value).toBe("I can. See you there!");
    expect(document.activeElement).toBe(message);
    await wait();
    expect(save).toHaveBeenCalledTimes(2);
    expect((await client.draft(iri)).text).toBe(message.value + quote);
  } finally {
    vi.useRealTimers();
    await view.unmount();
  }
});

it("sends exactly one copy of the folded quote from the keyboard and keeps it in Sent", async () => {
  mocks.params = new URLSearchParams({ reply: encodeRef(first), mode: "all" });
  const view = await mount(h(ComposePage));
  await settle();
  const message = field(view.host, "Message");
  await type(message, "I can water the garden.");
  expect(message.value).toBe("I can water the garden.");
  await key(message, "Enter", false, true);
  await vi.waitFor(() =>
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(`/mail/t/${encodeRef(thread)}`),
  );
  const { messages } = await client.thread(thread);
  expect(messages).toHaveLength(2);
  const sent = messages[1]!;
  expect(sent.demoSent).toBe(true);
  expect(sent.text).toMatch(
    /^I can water the garden\.\n\nOn [^\n]+ wrote:\n> Who waters on Thursday\?$/,
  );
  expect(sent.quoted.visibleText.trim()).toBe("I can water the garden.");
  expect(sent.quoted.hasQuotedHistory).toBe(true);
  await view.unmount();
});

it("hands the email app the full reply while the quote is folded", async () => {
  mocks.session.mode = "solid";
  try {
    mocks.params.set("reply", encodeRef(first));
    const view = await mount(h(ComposePage));
    await settle();
    await type(field(view.host, "Message"), "I will.");
    await click(button(view.host, "Send"));
    await settle();
    const link = document.querySelector<HTMLAnchorElement>('a[href^="mailto:"]');
    expect(new URL(link!.href).searchParams.get("body")).toMatch(
      /^I will\.\r\n\r\nOn .+, Mira Vale <mira@example.org> wrote:\r\n> Who waters on Thursday\?$/,
    );
    await view.unmount();
  } finally {
    mocks.session.mode = "demo";
  }
});

it("keeps undated quotes editable and never folds the same words in an ordinary draft", async () => {
  const text = "I will.\n\nMira <mira@example.org> wrote:\n> Who waters?\n> \n> > Older";
  for (const reply of [true, false]) {
    const draft = await client.saveDraft("personal", {
      to: [],
      cc: [],
      subject: "Garden",
      text,
      ...(reply ? { inReplyTo: first } : {}),
    });
    mocks.params = new URLSearchParams({ draft: encodeRef(draft.iri) });
    const view = await mount(h(ComposePage));
    await settle();
    const message = field(view.host, "Message");
    if (reply) {
      expect(message.value).toBe("I will.");
      await click(button(view.host, "Show quoted text"));
    } else expect(view.host.textContent).not.toContain("Show quoted text");
    expect(message.value).toBe(text);
    await view.unmount();
  }
});

it("keeps what was typed above a folded quotation across a renewed connection", async () => {
  mocks.params.set("reply", encodeRef(first));
  const match = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
  const view = await mount(h(ComposePage));
  try {
    await settle();
    expect(field(view.host, "Message").value).not.toContain("Who waters");
    await type(field(view.host, "Message"), "I will water them.");
    await type(field(view.host, "To"), "alex@example.org");
    client = reconnect();
    await view.render(h(ComposePage));
    await settle();
    expect(field(view.host, "Message").value).toBe("I will water them.");
    expect(field(view.host, "To").value).toBe("alex@example.org");
    await click(button(view.host, "Save draft"));
    await settle();
    const target = mocks.router.replace.mock.calls[0]?.[0] as string;
    const iri = decodeRef(decodeURIComponent(target.split("draft=")[1] as string));
    const saved = await client.draft(iri);
    expect(saved.text).toContain("I will water them.");
    expect(saved.text.split("> Who waters on Thursday?")).toHaveLength(2);
    expect(saved.to).toEqual(["alex@example.org"]);
  } finally {
    match.mockRestore();
    await view.unmount();
  }
});

it("forwards without recipients and shows a plain message for a missing or bad reply link", async () => {
  mocks.params.set("reply", encodeRef(first));
  mocks.params.set("mode", "forward");
  const view = await mount(h(ComposePage));
  await settle();
  expect(view.host.querySelector("h1")?.textContent).toBe("Forward");
  expect(field(view.host, "To").value).toBe("");
  expect(view.host.textContent).not.toContain("Show quoted text");
  await view.unmount();
  for (const [reply, mode] of [
    [encodeRef(first.replace(/[^/]+\.ttl#it$/, "gone.ttl#it")), "reply"],
    [encodeRef(first), "bcc"],
    ["%%%", "reply"],
  ] as const) {
    mocks.params = new URLSearchParams({ reply, mode });
    const missing = await mount(h(ComposePage));
    await settle();
    expect(missing.host.textContent).toContain("This message isn't here any more");
    await missing.unmount();
  }
});

it("carries the original message's files onto a forward when the draft is first saved", async () => {
  let source = await client.saveDraft("personal", {
    to: ["bob@example.org"],
    cc: [],
    subject: "Plans",
    text: "See attached.",
  });
  source = await client.attachToDraft(source, new File(["a"], "plan.txt", { type: "text/plain" }));
  source = await client.attachToDraft(source, new File(["bc"], "map.txt", { type: "text/plain" }));
  const open = async () => {
    mocks.params = new URLSearchParams({ reply: encodeRef(source.iri), mode: "forward" });
    const view = await mount(h(ComposePage));
    await settle();
    return view;
  };
  const savedDraft = () => {
    const href = mocks.router.replace.mock.calls.at(-1)?.[0] as string;
    return decodeRef(new URLSearchParams(href.split("?")[1]).get("draft") as string);
  };
  const view = await open();
  expect(view.host.textContent).toContain(
    "The original message's 2 files are attached when you save this draft.",
  );
  await click(button(view.host, "Save draft"));
  await settle();
  expect((await client.draft(savedDraft())).attachments.map((file) => file.name)).toEqual([
    "plan.txt",
    "map.txt",
  ]);
  expect(view.host.textContent).not.toContain("are attached when you save");
  expect(view.host.textContent).toContain("plan.txt");
  expect(mocks.toast).not.toHaveBeenCalledWith(expect.stringContaining("couldn't be attached"));
  await view.unmount();
  // Files that can't be copied are reported; the draft is still saved.
  const carry = vi.spyOn(client, "carryAttachments");
  carry.mockImplementationOnce(async (draft) => ({ draft, carried: 1, skipped: 1 }));
  const partial = await open();
  await click(button(partial.host, "Save draft"));
  await settle();
  expect(mocks.toast).toHaveBeenCalledWith(
    "1 file from the original message couldn't be attached.",
  );
  await partial.unmount();
  carry.mockRejectedValueOnce(new MailError("http", 500));
  const failed = await open();
  await click(button(failed.host, "Save draft"));
  await settle();
  expect(mocks.toast).toHaveBeenCalledWith(
    "2 files from the original message couldn't be attached.",
  );
  expect(mocks.toast).toHaveBeenCalledWith("Draft saved");
  await failed.unmount();
  // The draft changed elsewhere part-way through the copy: the conflict is said plainly with
  // the real count, and the next save starts from the stored version instead of failing again.
  mocks.toast.mockClear();
  let moved = "";
  carry.mockImplementationOnce(async (draft) => {
    moved = draft.iri;
    await client.saveDraft(
      "personal",
      { to: ["bob@example.org"], cc: [], subject: "Fwd: Plans", text: "Edited elsewhere" },
      draft,
    );
    return { draft, carried: 1, skipped: 1, conflict: true };
  });
  const conflicted = await open();
  await click(button(conflicted.host, "Save draft"));
  await settle();
  expect(conflicted.host.querySelector('[role="alert"]')?.textContent).toBe(
    "This mail changed elsewhere. Refresh and try again.",
  );
  expect(mocks.toast).toHaveBeenCalledWith(
    "1 file from the original message couldn't be attached.",
  );
  expect(mocks.toast).not.toHaveBeenCalledWith("Draft saved");
  expect((await client.draft(moved)).text).toBe("Edited elsewhere");
  // The form now shows the stored version, and the URL names the draft so a reload opens it
  // instead of starting a second forward.
  expect(mocks.toast).toHaveBeenCalledWith(
    "This draft changed elsewhere while its files were copied. It now shows the stored version.",
  );
  expect(savedDraft()).toBe(moved);
  expect(field(conflicted.host, "Message").value).toBe("Edited elsewhere");
  await type(field(conflicted.host, "Subject"), "Fwd: Plans v2");
  await click(button(conflicted.host, "Save draft"));
  await settle();
  expect(mocks.toast).toHaveBeenCalledWith("Draft saved");
  expect(conflicted.host.querySelector('[role="alert"]')).toBeNull();
  // The next save keeps the other edit: it was shown, never overwritten unseen.
  expect((await client.draft(moved)).text).toBe("Edited elsewhere");
  expect((await client.draft(moved)).subject).toBe("Fwd: Plans v2");
  expect(carry).toHaveBeenCalledTimes(3);
  await conflicted.unmount();
  // The same when the draft had already changed before the first file, or can't be read back.
  mocks.toast.mockClear();
  carry.mockRejectedValueOnce(new MailError("conflict", 412));
  const unread = vi.spyOn(client, "draft").mockRejectedValueOnce(new MailError("http", 500));
  const early = await open();
  await click(button(early.host, "Save draft"));
  await settle();
  unread.mockRestore();
  expect(early.host.querySelector('[role="alert"]')?.textContent).toBe(
    "This mail changed elsewhere. Refresh and try again.",
  );
  expect(mocks.toast).toHaveBeenCalledWith(
    "2 files from the original message couldn't be attached.",
  );
  expect(mocks.toast).not.toHaveBeenCalledWith("Draft saved");
  await early.unmount();
  // One file reads in the singular.
  await client.detachFromDraft(source, (await client.draft(source.iri)).attachments[1]!.url);
  const single = await open();
  expect(single.host.textContent).toContain(
    "The original message's file is attached when you save this draft.",
  );
  await single.unmount();
});

it("keeps later typing separate when the first autosave of a forward meets another edit", async () => {
  const initial = await client.saveDraft("personal", {
    to: ["bob@example.org"],
    cc: [],
    subject: "Plans",
    text: "See attached.",
  });
  const source = await client.attachToDraft(
    initial,
    new File(["a"], "plan.txt", { type: "text/plain" }),
  );
  const copying = deferred<void>();
  const resume = deferred<void>();
  let moved = "";
  vi.spyOn(client, "carryAttachments").mockImplementationOnce(async (draft) => {
    moved = draft.iri;
    await client.saveDraft(
      "personal",
      {
        to: ["bob@example.org"],
        cc: [],
        subject: "Other subject",
        text: "Edited elsewhere",
      },
      draft,
    );
    copying.resolve();
    await resume.promise;
    return { draft, carried: 0, skipped: 1, conflict: true };
  });
  mocks.params = new URLSearchParams({ reply: encodeRef(source.iri), mode: "forward" });
  const view = await mount(h(ComposePage));
  await settle();
  try {
    await type(field(view.host, "Message"), "In progress");
    await act(async () => copying.promise);
    await type(field(view.host, "Message"), "My final line");
    await act(async () => resume.resolve());
    await settle();
    expect(field(view.host, "Message").value).toBe("My final line");
    expect(view.host.textContent).toContain("Save as a new draft");
    await click(button(view.host, "Save as a new draft"));
    await settle();
    const href = mocks.router.replace.mock.calls.at(-1)?.[0] as string;
    const iri = decodeRef(new URLSearchParams(href.split("?")[1]).get("draft") as string);
    expect(iri).not.toBe(moved);
    expect((await client.draft(iri)).text).toBe("My final line");
    expect((await client.draft(iri)).attachments.map((file) => file.name)).toEqual(["plan.txt"]);
    expect((await client.draft(moved)).text).toBe("Edited elsewhere");
  } finally {
    await view.unmount();
  }
});

it("suggests people from recent mail and completes the typed address by keyboard", async () => {
  // Forwarding works in the message's own account, so its people are suggested.
  mocks.params = new URLSearchParams({ reply: encodeRef(first), mode: "forward" });
  const view = await mount(h(ComposePage));
  await settle();
  const to = field(view.host, "To") as HTMLInputElement;
  expect(to.getAttribute("role")).toBe("combobox");
  await type(to, "Bob <bob@example.org>, mi");
  await settle();
  const options = () => [...view.host.querySelectorAll('[role="option"]')];
  expect(options().map((o) => o.textContent)).toEqual(["Mira Vale mira@example.org"]);
  expect(to.getAttribute("aria-expanded")).toBe("true");
  await key(to, "Enter");
  expect(to.value).toBe("Bob <bob@example.org>, mira@example.org, ");
  expect(options()).toHaveLength(0);
  await type(to, "a");
  expect(options().map((o) => o.textContent)).toEqual(["Alex Moss alex@example.org"]);
  await key(to, "Escape");
  expect(options()).toHaveLength(0);
  await view.unmount();
});

it("moves through suggestions with the arrows and accepts a click", async () => {
  const people = {
    contacts: [],
    recent: [
      { email: "ann@example.org", frequency: 3, lastUsed: 2 },
      { email: "amy@example.org", name: "Amy", frequency: 1, lastUsed: 1 },
    ],
  };
  let value = "";
  const change = vi.fn((next: string) => {
    value = next;
  });
  const render = () => h(RecipientField, { id: "to", value, onValueChange: change, people });
  const view = await mount(render());
  const input = view.host.querySelector("input")!;
  await key(input, "ArrowDown");
  expect(change).not.toHaveBeenCalled();
  await type(input, "a");
  await view.render(render());
  const selected = () => view.host.querySelector('[aria-selected="true"]')?.textContent;
  expect(selected()).toBe("ann@example.org");
  await key(input, "ArrowDown");
  expect(selected()).toBe("Amy amy@example.org");
  expect(input.getAttribute("aria-activedescendant")).toMatch(/-1$/);
  await key(input, "ArrowDown");
  expect(selected()).toBe("ann@example.org");
  await key(input, "ArrowUp");
  expect(selected()).toBe("Amy amy@example.org");
  await key(input, "x");
  await key(input, "Tab");
  expect(value).toBe("amy@example.org, ");
  await view.render(render());
  await type(input, "a");
  await view.render(render());
  await act(() =>
    view.host
      .querySelector('[role="option"]')!
      .dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })),
  );
  expect(value).toBe("ann@example.org, ");
  await view.render(render());
  await type(input, "a");
  await view.render(render());
  await act(() => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(view.host.querySelector('[role="option"]')).toBeNull();
  await view.unmount();
});

it("finds the address being typed and tolerates text the address library refuses", () => {
  expect(currentToken('"Vale, Mira" <m@x.org>; ne')).toEqual({ start: 23, query: "ne" });
  expect(currentToken("a@x.org,\nb")).toEqual({ start: 9, query: "b" });
  const people = { contacts: [], recent: [{ email: "a@x.org", frequency: 1, lastUsed: 1 }] };
  expect(suggestionsFor("", people)).toEqual([]);
  expect(suggestionsFor("a\u0007", people)).toEqual([]);
  expect(suggestionsFor("a", { contacts: null as never, recent: [] })).toEqual([]);
});

it("attaches files to a new message by saving it as a draft, and removes them", async () => {
  const view = await mount(h(ComposePage));
  await settle();
  const picker = view.host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error("Missing file picker");
  expect(view.host.querySelector(`label[for="${picker.id}"]`)?.textContent).toBe("Files to attach");
  const choose = async (files: File[]) => {
    Object.defineProperty(picker, "files", { configurable: true, value: files });
    await act(() => picker.dispatchEvent(new Event("change", { bubbles: true })));
    await settle();
  };
  await choose([]);
  expect(mocks.router.replace).not.toHaveBeenCalled();
  await choose([new File(["a"], "a.txt"), new File(["bb"], "b.txt")]);
  expect(mocks.toast).toHaveBeenCalledWith("2 files attached");
  const target = mocks.router.replace.mock.calls[0]?.[0] as string;
  const iri = decodeRef(decodeURIComponent(target.split("draft=")[1] as string));
  expect(client.accountOf(iri)).toBe("other");
  expect(view.host.textContent).toContain("a.txt");
  await view.unmount();

  mocks.params = new URLSearchParams({ draft: encodeRef(iri) });
  const edit = await mount(h(ComposePage));
  await settle();
  expect(edit.host.textContent).toContain("b.txt");
  const editPicker = edit.host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(editPicker, "files", {
    configurable: true,
    value: [new File(["c"], "c.txt")],
  });
  await act(() => editPicker.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
  expect(mocks.toast).toHaveBeenCalledWith("File attached");
  await click(edit.host.querySelector('[aria-label="Remove a.txt"]')!);
  await settle();
  expect(edit.host.textContent).not.toContain("a.txt");
  expect((await client.draft(iri)).attachments.map((a) => a.name)).toEqual(["b.txt", "c.txt"]);
  vi.spyOn(client, "detachFromDraft").mockRejectedValueOnce(new Error("offline"));
  await click(edit.host.querySelector('[aria-label="Remove b.txt"]')!);
  await settle();
  expect(edit.host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't finish");
  vi.spyOn(client, "attachToDraft").mockRejectedValueOnce(new TypeError("Too big"));
  Object.defineProperty(editPicker, "files", { configurable: true, value: [new File([""], "d")] });
  await act(() => editPicker.dispatchEvent(new Event("change", { bubbles: true })));
  await settle();
  expect(edit.host.querySelector('[role="alert"]')?.textContent).toBe("Too big");
  await edit.unmount();
});

it("explains a reply that couldn't load and notes a file left behind on removal", async () => {
  vi.spyOn(client, "ownerAddresses").mockRejectedValueOnce(new MailError("forbidden", 403));
  mocks.params = new URLSearchParams({ reply: encodeRef(first), mode: "reply" });
  const failed = await mount(h(ComposePage));
  await settle();
  expect(failed.host.querySelector("h1")?.textContent).toBe("Couldn't open this message");
  expect(failed.host.querySelector('[role="alert"]')?.textContent).toBe(
    "You don't have access to this",
  );
  await failed.unmount();

  const saved = await client.saveDraft("personal", {
    to: ["mira@example.org"],
    cc: [],
    subject: "Files",
    text: "",
  });
  const withFile = await client.attachToDraft(saved, new File(["a"], "a.txt"));
  mocks.params = new URLSearchParams({ draft: encodeRef(withFile.iri) });
  vi.spyOn(client, "draft").mockRejectedValueOnce(new MailError("forbidden", 403));
  const denied = await mount(h(ComposePage));
  await settle();
  expect(denied.host.querySelector('[role="alert"]')?.textContent).toBe(
    "You don't have access to this",
  );
  await denied.unmount();
  const edit = await mount(h(ComposePage));
  await settle();
  vi.spyOn(client, "detachFromDraft").mockResolvedValueOnce({ ...withFile, leftover: true });
  await click(edit.host.querySelector('[aria-label="Remove a.txt"]')!);
  await settle();
  expect(mocks.toast).toHaveBeenCalledWith(
    "Removed from the draft. The stored copy couldn't be deleted.",
  );
  expect(edit.host.textContent).not.toContain("a.txt");
  await edit.unmount();
});

it.each([
  "HEAD",
  "DELETE",
])("explains denied access to a removed attachment (%s)", async (method) => {
  const pod = createDemoPod({ root });
  const earlier = new MailClient(pod.fetch, root);
  const saved = await earlier.saveDraft("personal", { to: [], cc: [], subject: "Files", text: "" });
  const withFile = await earlier.attachToDraft(saved, new File(["a"], "a.txt"));
  // A later visit, which has to ask the storage for the file's version.
  client = new MailClient(
    async (target, init) =>
      String(target).includes("/attachments/") && init?.method === method
        ? new Response(null, { status: 403 })
        : pod.fetch(target, init),
    root,
  );
  mocks.params = new URLSearchParams({ draft: encodeRef(withFile.iri) });
  const edit = await mount(h(ComposePage));
  await settle();
  await click(edit.host.querySelector('[aria-label="Remove a.txt"]')!);
  await settle();
  expect(mocks.toast).toHaveBeenCalledWith(
    "Removed from the draft. You don't have access to delete the stored copy.",
  );
  expect((await client.draft(saved.iri)).attachments).toEqual([]);
  await edit.unmount();
});

it("does not accept a suggestion while the field is read-only", async () => {
  const people = {
    contacts: [{ email: "ann@example.org", name: "Ann" }],
    recent: [],
  };
  let value = "";
  const change = vi.fn((next: string) => {
    value = next;
  });
  const render = (readOnly: boolean) =>
    h(RecipientField, { id: "to", value, onValueChange: change, people, readOnly });
  const view = await mount(render(false));
  const input = view.host.querySelector("input")!;
  await type(input, "a");
  await view.render(render(true));
  await key(input, "Enter");
  await click(view.host.querySelector('[role="option"]')!);
  expect(value).toBe("a");
  await view.unmount();
});

it("puts the cursor above the quoted text of a reply, a reply to all and a forward", async () => {
  // The focus used to be on nothing, and what was typed next was lost.
  for (const mode of ["reply", "all", "forward"]) {
    mocks.params = new URLSearchParams({ reply: encodeRef(first), mode });
    const view = await mount(h(ComposePage));
    await settle();
    const message = field(view.host, "Message");
    expect(document.activeElement).toBe(message);
    expect([message.selectionStart, message.selectionEnd]).toEqual([0, 0]);
    if (mode !== "forward") {
      expect(message.value).toBe("");
      await click(button(view.host, "Show quoted text"));
    }
    expect(message.value).toContain("Who waters on Thursday?");
    await view.unmount();
  }
});
it.each([
  "reply",
  "all",
])("keeps the original with a folded touch %s until explicitly edited", async (mode) => {
  const media = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((rule) => ({
    ...media(rule),
    matches: rule === "(pointer: coarse)",
  }));
  mocks.params = new URLSearchParams({ reply: encodeRef(first), mode });
  const view = await mount(h(ComposePage));
  await settle();
  const message = field(view.host, "Message");
  expect(message.value).toBe("");
  expect(document.activeElement).toBe(message);
  await type(message, "I can do it.");
  const show = button(view.host, "Show quoted text");
  expect(show.getAttribute("aria-expanded")).toBe("false");
  await click(show);
  expect(message.value).toMatch(/^I can do it\.\n\nOn .*wrote:\n> Who waters on Thursday\?/);
  await click(button(view.host, "Hide quoted text"));
  expect(message.value).toBe("I can do it.");
  await click(button(view.host, "Save draft"));
  await settle();
  const target = mocks.router.replace.mock.calls[0]?.[0] as string;
  const iri = decodeRef(decodeURIComponent(target.split("draft=")[1] as string));
  expect((await client.draft(iri)).text).toContain("> Who waters on Thursday?");
  await click(button(view.host, "Show quoted text"));
  await type(message, "I can do it.\n\n> Who waters?");
  expect(view.host.textContent).not.toContain("Hide quoted text");
  await click(button(view.host, "Save draft"));
  await settle();
  expect((await client.draft(iri)).text).toBe("I can do it.\n\n> Who waters?");
  await view.unmount();
});
it("keeps exactly one folded quote through writing, saving, reopening and replying", async () => {
  mocks.params = new URLSearchParams({ reply: encodeRef(first), mode: "reply" });
  const view = await mount(h(ComposePage));
  await settle();
  const message = field(view.host, "Message");
  expect(message.value).toBe("");
  expect(button(view.host, "Show quoted text").getAttribute("aria-expanded")).toBe("false");
  await type(message, "I can.");
  message.setSelectionRange(2, 2);
  await click(button(view.host, "Show quoted text"));
  const full = message.value;
  expect(full).toMatch(/^I can\.\n\nOn .+ wrote:\n> Who waters on Thursday\?/);
  expect(message.selectionStart).toBe(2);
  expect(button(view.host, "Hide quoted text").getAttribute("aria-expanded")).toBe("true");
  await click(button(view.host, "Hide quoted text"));
  expect(message.value).toBe("I can.");
  await click(button(view.host, "Save draft"));
  await settle();
  const link = mocks.router.replace.mock.calls[0]?.[0] as string;
  const iri = decodeRef(decodeURIComponent(link.split("draft=")[1] as string));
  expect((await client.draft(iri)).text).toBe(full);
  await view.unmount();
  mocks.params = new URLSearchParams({ draft: encodeRef(iri) });
  const edit = await mount(h(ComposePage));
  await settle();
  const resumed = field(edit.host, "Message");
  expect(resumed.value).toBe("I can.");
  expect(resumed.selectionStart).toBe("I can.".length);
  await type(resumed, "Yes.");
  await click(button(edit.host, "Send"));
  await settle();
  const sent = (await client.thread(thread)).messages.at(-1);
  expect(sent?.draft).toBe(false);
  expect(sent?.quoted.segments.map((s) => s.text).join("")).toBe(full.replace("I can.", "Yes."));
});
it("never hides writing below an edited quote or reads it into the next draft", async () => {
  const text = "My reply\n\nOn Friday, Pat wrote:\n> First?\nMy second answer";
  const saved = await client.saveDraft("personal", {
    to: ["p@example.com"],
    cc: [],
    subject: "Re: Garden",
    text,
    inReplyTo: first,
  });
  mocks.params = new URLSearchParams({ draft: encodeRef(saved.iri) });
  const view = await mount(h(ComposePage));
  await settle();
  expect(field(view.host, "Message").value).toBe(text);
  expect(view.host.textContent).not.toContain("Hide quoted text");
  expect(view.host.textContent).not.toContain("Show quoted text");
  await view.unmount();
});
it("opens a draft in its text and a new message at To", async () => {
  const input = { to: [], cc: [], subject: "Rota", text: "Dear all," };
  const draft = await client.saveDraft("personal", input);
  mocks.params = new URLSearchParams({ draft: encodeRef(draft.iri) });
  const edit = await mount(h(ComposePage));
  await settle();
  const message = field(edit.host, "Message");
  expect(document.activeElement).toBe(message);
  expect(message.selectionStart).toBe("Dear all,".length);
  await edit.unmount();
  mocks.params = new URLSearchParams();
  const view = await mount(h(ComposePage));
  expect(document.activeElement).toBe(field(view.host, "To"));
  await view.unmount();
});

it("returns to the conversation once the email app has sent an answer, also one begun earlier", async () => {
  mocks.session.mode = "solid";
  const saved = await client.saveDraft("personal", {
    to: ["mira@example.org"],
    cc: [],
    subject: "Re: Garden rota",
    text: "I do.",
    inReplyTo: first,
  });
  mocks.params.set("draft", encodeRef(saved.iri));
  const view = await mount(h(ComposePage));
  await settle();
  await click(button(view.host, "Send"));
  await settle();
  const sent = [...document.querySelectorAll("button")].find(
    (node) => node.textContent === "Mark as sent",
  );
  await act(() => sent!.click());
  await vi.waitFor(() =>
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(`/mail/t/${encodeRef(thread)}`),
  );
  await view.unmount();
  mocks.session.mode = "demo";
});

it.each([
  "",
  "I started writing",
  "I cleared it",
])("opens without waiting for the signature and only fills an untouched composer (%s)", async (typing) => {
  const url = settingsDocument(client.root("other"));
  const doc = await client.store.load(url, true);
  doc.mailbox.createSettings(url).signature = "Pat\nThe allotments";
  await client.store.save(doc);
  const waiting = deferred<void>();
  const load = client.store.load.bind(client.store);
  vi.spyOn(client.store, "load").mockImplementation(async (path, create) => {
    if (path === url) await waiting.promise;
    return load(path, create);
  });
  localStorage.clear();
  const view = await mount(h(ComposePage));
  const message = field(view.host, "Message");
  expect(message.value).toBe("");
  if (typing) await type(message, typing);
  if (typing === "I cleared it") await type(message, "");
  waiting.resolve();
  await settle();
  expect(message.value).toBe(
    typing === "I cleared it" ? "" : typing || "\n\n-- \nPat\nThe allotments",
  );
  if (!typing) expect(message.selectionStart).toBe(0);
  await view.unmount();
  localStorage.clear();
});

it.each([
  "reply",
  "all",
])("offers Retry instead of silently addressing the sender on a failed %s lookup", async (mode) => {
  mocks.params = new URLSearchParams({ reply: encodeRef(first), mode });
  const fetch = vi
    .spyOn(client, "binaryFetch")
    .mockRejectedValueOnce(new TypeError("timeout"))
    .mockResolvedValueOnce(new Response("Reply-To: support@example.org\r\n\r\n"));
  const view = await mount(h(ComposePage));
  await settle();
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
    "Couldn't check the reply address",
  );
  expect(view.host.querySelector("form")).toBeNull();
  await click(button(view.host, "Retry"));
  await settle();
  expect(field(view.host, "To").value).toBe("support@example.org");
  expect(view.host.querySelector(".mail-reply-destination")?.textContent).toContain(
    "support@example.org",
  );
  expect(fetch).toHaveBeenCalledTimes(2);
  await view.unmount();
});

it("retries a refused header on a saved answer without reseeding the edited fields", async () => {
  const draft = await client.saveDraft("personal", {
    to: ["chosen@example.org"],
    cc: [],
    subject: "Garden",
    text: "I will.",
    inReplyTo: first,
  });
  mocks.params = new URLSearchParams({ draft: encodeRef(draft.iri) });
  vi.spyOn(client, "binaryFetch")
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response("Reply-To: desk@example.org\r\n\r\n"));
  const view = await mount(h(ComposePage));
  await settle();
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("You don't have access");
  expect(field(view.host, "To").value).toBe("chosen@example.org");
  await type(field(view.host, "To"), "mychoice@example.org");
  await type(field(view.host, "Message"), "Since changed");
  await click(button(view.host, "Retry"));
  await settle();
  expect(view.host.querySelector(".mail-reply-destination")?.textContent).toContain(
    "desk@example.org",
  );
  expect(field(view.host, "To").value).toBe("mychoice@example.org");
  expect(field(view.host, "Message").value).toBe("Since changed");
  await view.unmount();
});

it("keeps the reply destination visible on reopening a saved answer without changing its To field", async () => {
  await client.store.mutate(first.replace("#it", ""), (box) =>
    box.message(first).replyTo.add("mailto:away@example.org"),
  );
  mocks.params.set("reply", encodeRef(first));
  mocks.params.set("mode", "reply");
  const view = await mount(h(ComposePage));
  await settle();
  expect(field(view.host, "To").value).toBe("away@example.org");
  expect(view.host.querySelector(".mail-reply-destination")?.textContent).toContain(
    "Reply to: away@example.org",
  );
  await type(field(view.host, "To"), "independent@example.org");
  await click(button(view.host, "Save draft"));
  await settle();
  const url = mocks.router.replace.mock.calls[0]?.[0] as string;
  await view.unmount();
  mocks.params = new URL(url, root).searchParams;
  const edit = await mount(h(ComposePage));
  await settle();
  expect(field(edit.host, "To").value).toBe("independent@example.org");
  expect(edit.host.querySelector(".mail-reply-destination")?.textContent).toContain(
    "Reply to: away@example.org",
  );
  await edit.unmount();
});
