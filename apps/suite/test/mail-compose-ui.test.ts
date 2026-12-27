// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import type AxeBuilder from "@axe-core/playwright";
import PostalMime from "postal-mime";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { MAILTO_LIMIT, MailClient } from "../src/apps/mail/lib/client";
import * as unsent from "../src/apps/mail/lib/client/unsent";
import { documentOf, MailError, type SavedDraft } from "../src/apps/mail/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { decodeRef, encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: {
    mode: "demo" as "demo" | "solid" | "extension",
    active: vi.fn(() => true),
    storageUrl: "https://mail.example/",
    subscribe: () => () => undefined,
  },
  params: new URLSearchParams(),
  router: { push: vi.fn(), replace: vi.fn() },
  invalidate: vi.fn(),
  saveBlob: vi.fn(async (_blob: Blob, _name: string, _type?: string) => true),
  settledAccount: vi.fn(() => Promise.resolve("personal")),
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
}));
vi.mock("../src/lib/native/save-file", () => ({ saveBlob: mocks.saveBlob }));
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
    account: "personal",
    settledAccount: () => mocks.settledAccount(),
    // The same object on every render, as the real provider gives.
    session: mocks.session,
    invalidate: mocks.invalidate,
  }),
}));

import { AUTOSAVE_MS, ComposePage } from "../src/apps/mail/components/compose";
import { MAX_SIGNATURE, readSignature, saveSignature } from "../src/apps/mail/state/signature";
import { leaveBy } from "../src/shell/lib/leave-warning";

const requireSuite = createRequire(new URL("../package.json", import.meta.url));
const axe = createRequire(requireSuite.resolve("@axe-core/playwright"))("axe-core") as {
  run(
    node: Element,
    options: Parameters<AxeBuilder["options"]>[0],
  ): ReturnType<AxeBuilder["analyze"]>;
};
const fields = {
  to: ["bob@example.org"],
  cc: [],
  bcc: [],
  subject: "Garden rota",
  text: "Water Thursday?",
};
let client: MailClient;
let reconnect: () => MailClient;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mode = "demo";
  mocks.session.active.mockReturnValue(true);
  mocks.params = new URLSearchParams();
  const pod = createDemoPod({ root: "https://mail.example/" });
  reconnect = () => new MailClient(pod.fetch, pod.root, `${pod.root}profile/card#me`, "demo");
  client = reconnect();
});
afterEach(() => vi.restoreAllMocks());
function button(host: HTMLElement, text: string) {
  const result = [...host.querySelectorAll("button")].find((node) => node.textContent === text);
  if (!result) throw new Error(`Missing button ${text}`);
  return result;
}
function control(host: HTMLElement, label: string) {
  const id = [...host.querySelectorAll("label")].find(
    (node) => node.textContent === label,
  )?.htmlFor;
  const input = [
    ...host.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea"),
  ].find((node) => node.id === id);
  if (!input) throw new Error(`Missing field ${label}`);
  return input;
}
async function fill(host: HTMLElement, label: string, value: string) {
  const input = control(host, label);
  const prototype =
    input.tagName === "TEXTAREA"
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  await act(() => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function shortcut(host: HTMLElement, modifier: "ctrlKey" | "metaKey") {
  const event = new KeyboardEvent("keydown", {
    key: "Enter",
    [modifier]: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => (host.querySelector("form") ?? host).dispatchEvent(event));
  return event;
}
async function editing() {
  const saved = await client.saveDraft("personal", fields);
  const draft = await client.draft(saved.iri);
  mocks.params.set("draft", encodeRef(saved.iri));
  return { saved, draft, view: await mount(h(ComposePage)) };
}

it("keeps Send and Save in the keyboard bar and follows the first line of a message", async ({
  onTestFinished,
}) => {
  const viewport = Object.assign(new window.EventTarget(), { height: 800 });
  const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
  onTestFinished(() => {
    if (original) Object.defineProperty(window, "visualViewport", original);
    else Reflect.deleteProperty(window, "visualViewport");
  });
  Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
  mocks.params.set("to", "noel@example.org");
  const view = await mount(h(ComposePage));
  const actions = view.host.querySelector("[data-form-actions]");
  expect(actions?.contains(button(view.host, "Send"))).toBe(true);
  expect(actions?.contains(button(view.host, "Save draft"))).toBe(true);
  const message = control(view.host, "Message");
  const scroll = vi.fn();
  message.scrollIntoView = scroll;
  const resize = (height: number) => {
    viewport.height = height;
    viewport.dispatchEvent(new window.Event("resize"));
  };
  resize(750);
  expect(scroll).not.toHaveBeenCalled();
  resize(400);
  expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: "start" });
  await fill(view.host, "Message", "Hello,\nIt is my turn.");
  resize(800);
  resize(400);
  expect(scroll).toHaveBeenCalledOnce();
  expect(message.value).toBe("Hello,\nIt is my turn.");
  await click(button(view.host, "Save draft"));
  expect(mocks.toast).toHaveBeenCalledWith("Draft saved");
  expect((await client.draft(decodeRef(addressed()))).text).toBe(message.value);
  await view.unmount();
});

it("retains an edited draft and its original version after sign-in is renewed", async () => {
  const { view, saved } = await editing();
  await fill(view.host, "Message", "Keep my sentence");
  await fill(view.host, "To", "alex@example.org");
  client = reconnect();
  await client.saveDraft("personal", { ...fields, text: "Remote edit" }, saved);
  await view.render(h(ComposePage));
  await act(() => new Promise((resolve) => setTimeout(resolve, 25)));
  expect(control(view.host, "Message").value).toBe("Keep my sentence");
  expect(control(view.host, "To").value).toBe("alex@example.org");
  await click(button(view.host, "Save draft"));
  await vi.waitFor(() => expect(view.host.querySelector('[role="alert"]')).not.toBeNull());
  expect((await client.draft(saved.iri)).text).toBe("Remote edit");
  expect(button(view.host, "Send").disabled).toBe(true);
  await click(button(view.host, "Save as a new draft"));
  await vi.waitFor(() => expect(mocks.router.replace).toHaveBeenCalledOnce());
  const url = new URL(mocks.router.replace.mock.lastCall?.[0] as string, "https://suite.example");
  const copy = await client.draft(decodeRef(url.searchParams.get("draft") ?? ""));
  expect(copy).toMatchObject({ text: "Keep my sentence", to: ["alex@example.org"] });
  expect((await client.draft(saved.iri)).text).toBe("Remote edit");
  await view.unmount();
});

it.each([
  "not-found",
  "no-validator",
  "conflict",
] as const)("offers a separate draft on %s without attaching anyone else's files", async (code) => {
  const first = await client.saveDraft("personal", fields);
  const withFile = await client.attachToDraft(first, new File(["mine"], "my-file.txt"));
  mocks.params.set("draft", encodeRef(first.iri));
  const view = await mount(h(ComposePage));
  await fill(view.host, "Message", "Unsaved draft words");
  const persist = vi.spyOn(client, "saveDraft").mockRejectedValueOnce(new MailError(code, 412));
  await click(button(view.host, "Save draft"));
  expect(view.host.textContent).toContain("Attach files again");
  expect(control(view.host, "Message").value).toBe("Unsaved draft words");
  expect(button(view.host, "Send").disabled).toBe(true);
  const remove = vi.spyOn(client, "discardDraft");
  await click(button(view.host, "Discard"));
  await click(dialogButton("Discard"));
  expect(remove).not.toHaveBeenCalled();
  expect((await client.draft(first.iri)).etag).toBe(withFile.etag);
  expect(persist).toHaveBeenCalledOnce();
  await view.unmount();
});

it("explains leftover files after a completed discard and does not ask to discard again", async () => {
  const { view } = await editing();
  vi.spyOn(client, "discardDraft").mockResolvedValue("leftovers");
  await click(button(view.host, "Discard"));
  await click(dialogButton("Discard"));
  expect(mocks.toast.error).toHaveBeenCalledWith(
    expect.stringContaining("may still be in your storage"),
  );
  expect(mocks.toast).not.toHaveBeenCalledWith("Draft discarded");
  expect(mocks.router.push).toHaveBeenCalledWith("/mail/drafts");
  await view.unmount();
});

it("distinguishes an unreadable draft from a deleted one", async () => {
  const saved = await client.saveDraft("personal", fields);
  mocks.params.set("draft", encodeRef(saved.iri));
  vi.spyOn(client, "draft").mockRejectedValueOnce(new MailError("http", 500));
  const view = await mount(h(ComposePage));
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(
    "Can't reach your storage",
  );
  expect(view.host.textContent).not.toContain("isn't here any more");
  await view.unmount();
});

it.each([
  "send",
  "discard",
] as const)("a late %s cannot redirect another page or leave a View link", async (action) => {
  const { view, saved } = await editing();
  const wait = deferred<void>();
  const sent = vi.spyOn(client, "sendDemo").mockImplementation(async () => {
    await wait.promise;
    return { iri: saved.iri, thread: "https://mail.example/private" };
  });
  const discarded = vi
    .spyOn(client, "discardDraft")
    .mockReturnValue(wait.promise.then(() => undefined));
  if (action === "send") {
    await click(button(view.host, "Send"));
    expect(sent).toHaveBeenCalledOnce();
  } else {
    await click(button(view.host, "Discard"));
    await click(dialogButton("Discard"));
    expect(discarded).toHaveBeenCalledOnce();
  }
  await view.unmount();
  await act(() => wait.resolve());
  expect(mocks.router.push).not.toHaveBeenCalled();
  expect(mocks.toast).not.toHaveBeenCalled();
});

it.each([
  "demo",
  "solid",
  "extension",
] as const)("enables Send once there is a recipient in %s mode and keeps the form accessible", async (mode) => {
  mocks.session.mode = mode;
  const view = await mount(h("main", null, h(ComposePage)));
  expect(button(view.host, "Send").disabled).toBe(true);
  expect((await shortcut(view.host, "ctrlKey")).defaultPrevented).toBe(false);
  expect(button(view.host, "Send").getAttribute("aria-keyshortcuts")).toBe(
    "Control+Enter Meta+Enter",
  );
  expect(mocks.toast).not.toHaveBeenCalled();
  await fill(view.host, "To", "Bob Example <bob@example.org>");
  expect(button(view.host, "Send").disabled).toBe(false);
  await fill(view.host, "To", " , ; ");
  expect(button(view.host, "Send").disabled).toBe(true);
  await fill(view.host, "Cc", "cara@example.org");
  expect(button(view.host, "Send").disabled).toBe(false);
  const results = await axe.run(view.host, { rules: { "color-contrast": { enabled: false } } });
  expect(results.violations).toEqual([]);
  await view.unmount();
});

it("saves a new compose before sending, uses the new ETag, toasts with a View link and navigates to Sent", async () => {
  const persist = client.saveDraft.bind(client);
  const pending = deferred<SavedDraft>();
  const save = vi.spyOn(client, "saveDraft").mockReturnValue(pending.promise);
  const send = vi.spyOn(client, "sendDemo");
  const read = vi.spyOn(client, "draft");
  const view = await mount(h(ComposePage));
  await fill(view.host, "To", "Bob <bob@example.org>");
  await fill(view.host, "Subject", fields.subject);
  await fill(view.host, "Message", fields.text);
  const trigger = button(view.host, "Send");
  await act(() => trigger.focus());
  await click(trigger);
  expect(save).toHaveBeenCalledWith("personal", fields, undefined, { id: expect.any(String) });
  expect(send).not.toHaveBeenCalled();
  expect(trigger.disabled).toBe(false);
  expect(trigger.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(trigger);
  for (const label of ["To", "Cc", "Subject", "Message"]) {
    expect(control(view.host, label).readOnly).toBe(true);
    expect(control(view.host, label).disabled).toBe(false);
  }
  expect((await shortcut(view.host, "ctrlKey")).defaultPrevented).toBe(false);
  await click(trigger);
  expect(save).toHaveBeenCalledOnce();
  const saved = await persist("personal", fields);
  await act(() => pending.resolve(saved));
  expect(send).toHaveBeenCalledExactlyOnceWith(saved.iri, saved.etag);
  expect(read).not.toHaveBeenCalled();
  expect(mocks.router.replace).not.toHaveBeenCalled();
  expect(mocks.router.push).toHaveBeenCalledWith("/mail/sent");
  expect(mocks.toast).toHaveBeenCalledWith(
    "Saved in Sent (demo, not delivered)",
    expect.any(Object),
  );
  const options = mocks.toast.mock.calls[0]?.[1] as { action: ReactNode };
  const notice = await mount(h("div", null, options.action));
  const sent = await send.mock.results[0]?.value;
  if (!sent) throw new Error("Send did not return its thread");
  expect(notice.host.querySelector("a")?.getAttribute("href")).toBe(
    `/mail/t/${encodeRef(sent.thread)}`,
  );
  expect(notice.host.querySelector("a")?.textContent).toBe("View");
  expect(mocks.invalidate).toHaveBeenCalledTimes(2);
  await notice.unmount();
  await view.unmount();
});

it.each([
  "ctrlKey",
  "metaKey",
] as const)("sends a clean existing draft with %s+Enter without rewriting it", async (modifier) => {
  const { saved, view } = await editing();
  const save = vi.spyOn(client, "saveDraft");
  const send = vi.spyOn(client, "sendDemo");
  expect((await shortcut(view.host, modifier)).defaultPrevented).toBe(true);
  expect(save).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledExactlyOnceWith(saved.iri, saved.etag);
  expect(mocks.router.push).toHaveBeenCalledWith("/mail/sent");
  await view.unmount();
});

it("persists unsaved draft edits before sending the resulting version", async () => {
  const { saved, view } = await editing();
  const save = vi.spyOn(client, "saveDraft");
  const send = vi.spyOn(client, "sendDemo");
  await fill(view.host, "Message", "New message body");
  await click(button(view.host, "Send"));
  expect(save).toHaveBeenCalledWith("personal", { ...fields, text: "New message body" }, saved);
  const next = await save.mock.results[0]?.value;
  if (!next) throw new Error("Draft save did not return its new version");
  expect(next.etag).not.toBe(saved.etag);
  expect(send).toHaveBeenCalledExactlyOnceWith(saved.iri, next.etag);
  expect(mocks.router.push).toHaveBeenCalledWith("/mail/sent");
  await view.unmount();
});

it.each([
  "click",
  "ctrlKey",
  "metaKey",
] as const)("keeps focus during %s Send and focuses the alert on failure", async (trigger) => {
  const { view } = await editing();
  const pending = deferred<Awaited<ReturnType<MailClient["sendDemo"]>>>();
  const send = vi.spyOn(client, "sendDemo").mockReturnValue(pending.promise);
  const focused = trigger === "click" ? button(view.host, "Send") : control(view.host, "Message");
  await act(() => focused.focus());
  if (trigger === "click") await click(focused);
  else await shortcut(focused, trigger);
  expect(document.activeElement).toBe(focused);
  expect(control(view.host, "Message").readOnly).toBe(true);
  expect(button(view.host, "Send").disabled).toBe(false);
  expect(button(view.host, "Send").getAttribute("aria-disabled")).toBe("true");
  await click(button(view.host, "Send"));
  await shortcut(focused, "ctrlKey");
  expect(send).toHaveBeenCalledOnce();
  await act(() => pending.reject(new MailError("conflict", 412)));
  const alert = view.host.querySelector<HTMLElement>('[role="alert"]');
  expect(alert?.textContent).toContain("changed elsewhere");
  expect(alert?.tabIndex).toBe(-1);
  expect(document.activeElement).toBe(alert);
  expect(control(view.host, "Message").value).toBe(fields.text);
  expect(button(view.host, "Send").disabled).toBe(false);
  expect(control(view.host, "Message").readOnly).toBe(false);
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.router.push).not.toHaveBeenCalled();
  await view.unmount();
});

it.each([
  "Subject",
  "Save draft",
])("keeps focus on %s throughout an existing draft save", async (label) => {
  const { saved, view } = await editing();
  const pending = deferred<SavedDraft>();
  vi.spyOn(client, "saveDraft").mockReturnValue(pending.promise);
  const focused = label === "Subject" ? control(view.host, label) : button(view.host, label);
  await act(() => focused.focus());
  if (label === "Subject")
    await act(() =>
      view.host
        .querySelector("form")
        ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
  else await click(focused);
  expect(document.activeElement).toBe(focused);
  expect(control(view.host, "Subject").readOnly).toBe(true);
  await act(() => pending.resolve(saved));
  expect(document.activeElement).toBe(focused);
  expect(control(view.host, "Subject").readOnly).toBe(false);
  await view.unmount();
});

it("links the toast to the repaired thread of a sparse draft without reading it again", async () => {
  const { saved, draft, view } = await editing();
  await view.unmount();
  await client.store.mutate(documentOf(saved.iri), (box) => {
    box.message(saved.iri).partOfThread = undefined;
  });
  const sparse = await mount(h(ComposePage));
  const read = vi.spyOn(client, "draft");
  await click(button(sparse.host, "Send"));
  expect(read).not.toHaveBeenCalled();
  const options = mocks.toast.mock.calls[0]?.[1] as { action: ReactNode };
  const notice = await mount(h("div", null, options.action));
  expect(notice.host.querySelector("a")?.getAttribute("href")).toBe(
    `/mail/t/${encodeRef(draft.thread)}`,
  );
  expect((await client.thread(draft.thread)).messages[0]?.iri).toBe(saved.iri);
  await notice.unmount();
  await sparse.unmount();
});

it("keeps malformed recipients in compose and never sends after draft validation fails", async () => {
  const view = await mount(h(ComposePage));
  const send = vi.spyOn(client, "sendDemo");
  await fill(view.host, "To", "not-an-address");
  await click(button(view.host, "Send"));
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("Not an email address");
  expect(document.activeElement).toBe(view.host.querySelector('[role="alert"]'));
  expect(control(view.host, "To").value).toBe("not-an-address");
  expect(send).not.toHaveBeenCalled();
  expect(mocks.router.push).not.toHaveBeenCalled();
  await view.unmount();
});

it("retains explicit Save draft behaviour for non-demo compose", async () => {
  mocks.session.mode = "solid";
  const view = await mount(h(ComposePage));
  await fill(view.host, "To", "bob@example.org");
  await click(button(view.host, "Save draft"));
  expect(mocks.router.replace).toHaveBeenCalledWith(
    expect.stringMatching(/^\/mail\/compose\?draft=/),
    { scroll: false },
  );
  expect(mocks.toast).toHaveBeenCalledWith("Draft saved");
  await view.unmount();
});

/** The dialogs render outside the form, at the end of the body. */
function dialogButton(text: string) {
  const found = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"] :is(a, button), [role="alertdialog"] button',
    ),
  ].find((node) => node.textContent === text);
  if (!found) throw new Error(`Missing ${text}`);
  return found;
}
/** The draft in the URL the form asked for. */
const addressed = () =>
  String(mocks.router.replace.mock.calls.at(-1)?.[0]).split("draft=")[1] as string;
const waitForAutosave = () => act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS + 100));

it("saves by itself once typing stops, and keeps the same form when the draft gets its URL", async () => {
  vi.useFakeTimers();
  try {
    const save = vi.spyOn(client, "saveDraft");
    const view = await mount(h(ComposePage));
    await waitForAutosave();
    expect(save).not.toHaveBeenCalled(); // Nothing typed, nothing kept.
    await fill(view.host, "Message", "Water Thurs");
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 100));
    await fill(view.host, "Message", "Water Thursday?");
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 100));
    expect(save).not.toHaveBeenCalled();
    const message = control(view.host, "Message");
    await act(() => message.focus());
    await waitForAutosave();
    expect(save).toHaveBeenCalledOnce();
    expect(view.host.querySelector(".mail-compose-status")?.textContent).toBe("Saved.");
    const read = vi.spyOn(client, "draft");
    mocks.params = new URLSearchParams(`draft=${addressed()}`);
    await view.render(h(ComposePage));
    // Remounting here used to lose the caret and whatever was typed meanwhile.
    expect(control(view.host, "Message")).toBe(message);
    expect(document.activeElement).toBe(message);
    expect(read).not.toHaveBeenCalled();
    await fill(view.host, "To", "bob@example.org, car");
    await waitForAutosave();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[1].to).toEqual(["bob@example.org"]);
    expect(view.host.querySelector(".mail-compose-status")?.textContent).toContain("“car”");
    // The sidebar's Compose starts a new message, not the draft again.
    mocks.params = new URLSearchParams();
    await view.render(h(ComposePage));
    expect(control(view.host, "Message").value).toBe("");
    await view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the last words when the person goes to another page, and nothing after a discard", async () => {
  const save = vi.spyOn(client, "saveDraft");
  const { saved, view } = await editing();
  await fill(view.host, "Message", "Last words");
  await view.unmount();
  await vi.waitFor(async () => expect((await client.draft(saved.iri)).text).toBe("Last words"));
  expect(mocks.router.replace).not.toHaveBeenCalled();
  const again = await mount(h(ComposePage));
  await vi.waitFor(() => control(again.host, "Message"));
  save.mockClear();
  await fill(again.host, "Message", "Never mind");
  await click(button(again.host, "Discard"));
  await click(dialogButton("Discard"));
  await vi.waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith("/mail/drafts"));
  await again.unmount();
  expect(save).not.toHaveBeenCalled();
  await expect(client.draft(saved.iri)).rejects.toMatchObject({ code: "not-found" });
});

it("says when an autosave fails and tries again after the next change", async () => {
  const { view } = await editing();
  vi.useFakeTimers();
  try {
    vi.spyOn(client, "saveDraft").mockRejectedValueOnce(new MailError("http", 500));
    await fill(view.host, "Message", "One");
    await waitForAutosave();
    const status = () => view.host.querySelector(".mail-compose-status")?.textContent;
    expect(status()).toBe("Not saved. Can't reach your storage. Try again.");
    await fill(view.host, "Message", "Two");
    await waitForAutosave();
    expect(status()).toBe("Saved.");
  } finally {
    vi.useRealTimers();
    await view.unmount();
  }
});

it("starts a message to the people and with the subject of its link", async () => {
  mocks.params = new URLSearchParams({ to: "bob@example.org", subject: "Garden rota" });
  const save = vi.spyOn(client, "saveDraft");
  const view = await mount(h(ComposePage));
  expect(control(view.host, "To").value).toBe("bob@example.org");
  expect(control(view.host, "Subject").value).toBe("Garden rota");
  await view.unmount();
  expect(save).not.toHaveBeenCalled();
});

it("hands a real pod's message to the email app and files it in Sent once it went", async () => {
  mocks.session.mode = "solid";
  const { saved, view } = await editing();
  await click(button(view.host, "Send"));
  const link = dialogButton("Open email app");
  expect(link.getAttribute("href")).toBe(
    "mailto:bob%40example.org?subject=Garden%20rota&body=Water%20Thursday%3F",
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("can't deliver it");
  expect(mocks.router.push).not.toHaveBeenCalled();
  await click(dialogButton("Mark as sent"));
  await vi.waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith("/mail/sent"));
  await expect(client.draft(saved.iri)).rejects.toMatchObject({ code: "not-found" });
  await view.unmount();
});

async function editWithFile(input: Parameters<MailClient["saveDraft"]>[1] = fields) {
  mocks.session.mode = "solid";
  const saved = await client.saveDraft("personal", input);
  const next = await client.attachToDraft(saved, new File(["Agenda"], "agenda.txt"));
  mocks.params.set("draft", encodeRef(next.iri));
  const view = await mount(h(ComposePage));
  await vi.waitFor(() => expect(view.host.textContent).toContain("agenda.txt"));
  return { ...view, saved: next };
}

it("does not offer an email handover when the session ends during the draft check", async () => {
  const { host, saved } = await editWithFile();
  const draft = await client.draft(saved.iri);
  const waiting = deferred<typeof draft>();
  const read = vi.spyOn(client, "draft").mockReturnValueOnce(waiting.promise);
  await click(button(host, "Send"));
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  mocks.session.active.mockReturnValue(false);
  await act(() => waiting.resolve(draft));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("keeps a late attachment notice out of the next account", async () => {
  const { host, saved } = await editWithFile();
  const pending = deferred<SavedDraft & { leftover: boolean }>();
  const remove = vi.spyOn(client, "detachFromDraft").mockReturnValueOnce(pending.promise);
  await click(host.querySelector('[aria-label="Remove agenda.txt"]') as Element);
  await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
  mocks.session.active.mockReturnValue(false);
  await act(() => pending.resolve({ ...saved, leftover: true }));
  expect(mocks.toast).not.toHaveBeenCalled();
});

it("does not open a device save for a previous account's email", async () => {
  const { host } = await editWithFile();
  const result = deferred<File>();
  const build = vi.spyOn(unsent, "unsentMessage").mockReturnValueOnce(result.promise);
  await click(button(host, "Send"));
  await click(await vi.waitFor(() => dialogButton("save the whole message as a file")));
  expect(build).toHaveBeenCalledOnce();
  mocks.session.active.mockReturnValue(false);
  await act(() => result.resolve(new File(["private"], "letter.eml")));
  expect(mocks.saveBlob).not.toHaveBeenCalled();
});

it("does not offer a link to a saved message after the sending session ends", async () => {
  const { view, draft } = await editing();
  const pending = deferred<{ iri: string; thread: string }>();
  const send = vi.spyOn(client, "sendDemo").mockReturnValueOnce(pending.promise);
  await click(button(view.host, "Send"));
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  mocks.session.active.mockReturnValue(false);
  await act(() => pending.resolve(draft));
  expect(mocks.toast).not.toHaveBeenCalled();
  expect(mocks.router.push).not.toHaveBeenCalled();
});

it.each([
  "Send",
  "Try again",
])("blocks a replacement file written during %s and keeps the editor's words", async (action) => {
  const { host, saved, unmount } = await editWithFile();
  const other = new MailClient(client.store.fetch, client.storageUrl);
  const words = "Only send the agenda.";
  await fill(host, "Message", words);
  const pending = deferred<void>();
  const fetch = client.binaryFetch;
  const reads = vi.spyOn(client, "binaryFetch");
  if (action === "Try again") reads.mockResolvedValueOnce(new Response(null, { status: 500 }));
  reads.mockImplementationOnce(async (...args) => {
    await pending.promise;
    return fetch(...args);
  });
  await click(button(host, "Send"));
  if (action === "Try again") {
    await vi.waitFor(() => dialogButton("Try again"));
    await click(dialogButton("Try again"));
  }
  await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(action === "Send" ? 1 : 2));
  const before = await other.draft(saved.iri);
  expect(before.text).toBe(words);
  const url = before.attachments[0]?.url as string;
  const removed = await other.detachFromDraft(before, url);
  await other.attachToDraft(removed, new File(["Secret"], "payroll.txt"));
  expect((await other.draft(saved.iri)).attachments[0]?.url).toBe(url);
  await act(() => pending.resolve());
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("changed elsewhere"),
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(control(host, "Message").value).toBe(words);
  expect(control(host, "Message").readOnly).toBe(false);
  expect(control(host, "To").value).toBe("bob@example.org");
  expect(host.textContent).not.toContain("payroll.txt");
  expect(mocks.router.push).not.toHaveBeenCalled();
  await unmount();
});

it("checks a clean draft before handing it to another app, even when it had no files", async () => {
  mocks.session.mode = "solid";
  const { saved, view } = await editing();
  await client.attachToDraft(saved, new File(["Secret"], "payroll.txt"));
  await click(button(view.host, "Send"));
  await vi.waitFor(() =>
    expect(view.host.querySelector('[role="alert"]')?.textContent).toContain("changed elsewhere"),
  );
  expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  expect(control(view.host, "Message").value).toBe(fields.text);
  await view.unmount();
});

function pasteFile(host: HTMLElement, name: string, body = name) {
  const event = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
    clipboardData: { types: ["Files"], files: [new File([body], name)] },
  });
  return act(() => control(host, "Message").dispatchEvent(event));
}

it("warns when another file is pasted during a save and accepts it on retry", async () => {
  const { host, saved, unmount } = await editWithFile();
  const saving = deferred<void>();
  const attach = client.attachToDraft.bind(client);
  const writes = vi.spyOn(client, "attachToDraft").mockImplementationOnce(async (...args) => {
    await saving.promise;
    return attach(...args);
  });
  await pasteFile(host, "first.txt");
  await vi.waitFor(() => expect(writes).toHaveBeenCalledOnce());
  await pasteFile(host, "second.txt");
  expect(mocks.toast).toHaveBeenCalledWith("Wait until the last change is saved, then try again.");
  expect(writes).toHaveBeenCalledOnce();
  await act(() => saving.resolve());
  await vi.waitFor(() => expect(host.textContent).toContain("first.txt"));
  await pasteFile(host, "second.txt");
  await vi.waitFor(() => expect(host.textContent).toContain("second.txt"));
  expect((await client.draft(saved.iri)).attachments.map((file) => file.name)).toEqual([
    "agenda.txt",
    "first.txt",
    "second.txt",
  ]);
  await unmount();
});

it("names the files the email app won't open during loading and after a refused read", async () => {
  const { host, unmount } = await editWithFile();
  const pending = deferred<Response>();
  vi.spyOn(client, "binaryFetch").mockReturnValueOnce(pending.promise);
  await click(button(host, "Send"));
  const warning = () => {
    const link = dialogButton("Open email app");
    const dialog = link.closest('[role="dialog"]');
    expect(dialog?.textContent).toContain("without the attached files");
    expect(dialog?.textContent).toContain("agenda.txt");
    const spoken = link
      .getAttribute("aria-describedby")
      ?.split(" ")
      .map((id) => document.getElementById(id)?.textContent);
    expect(spoken).toEqual([expect.stringContaining("without the attached files"), "agenda.txt"]);
  };
  await vi.waitFor(() => dialogButton("Open email app"));
  warning();
  await act(() => pending.resolve(new Response(null, { status: 403 })));
  await vi.waitFor(() => dialogButton("Try again"));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("You don't have access");
  warning();
  expect(mocks.saveBlob).not.toHaveBeenCalled();
  await unmount();
});

it.each([
  { to: [], cc: [], bcc: ["private@example.org"] },
  {
    to: ["bob@example.org"],
    cc: ["amy@example.org", "pat@example.org"],
    bcc: ["private@example.org"],
  },
])("offers each populated address field separately for phone sharing ($to)", async (addresses) => {
  const writeText = vi.fn(async (_value: string) => {});
  const share = vi.fn(async (_data: ShareData) => {});
  const build = vi.spyOn(unsent, "unsentMessage");
  for (const [name, value] of Object.entries({
    share,
    canShare: () => true,
    clipboard: { writeText },
  })) {
    const original = Object.getOwnPropertyDescriptor(navigator, name);
    Object.defineProperty(navigator, name, { value, configurable: true });
    onTestFinished(() => {
      if (original) Object.defineProperty(navigator, name, original);
      else Reflect.deleteProperty(navigator, name);
    });
  }
  const { host, unmount } = await editWithFile({ ...fields, ...addresses });
  await click(button(host, "Send"));
  const send = await vi.waitFor(() => dialogButton("Share the message with its files"));
  const dialog = send.closest('[role="dialog"]');
  expect(dialog?.textContent).not.toContain("private@example.org");
  for (const [label, values] of [
    ["To", addresses.to],
    ["Cc", addresses.cc],
    ["Bcc", addresses.bcc],
  ] as const) {
    const copy = () => dialogButton(`Copy ${label} addresses`);
    if (!values.length) {
      expect(copy).toThrow();
      continue;
    }
    await click(copy());
    expect(writeText).toHaveBeenLastCalledWith(values.join(", "));
  }
  await click(send);
  expect(share).toHaveBeenCalledExactlyOnceWith({
    title: fields.subject,
    text: fields.text,
    files: [expect.objectContaining({ name: "agenda.txt" })],
  });
  expect(build).not.toHaveBeenCalled();
  expect(mocks.saveBlob).not.toHaveBeenCalled();
  await unmount();
});

it("offers individual files above the total limit and reads only the one chosen", async () => {
  const { host, unmount } = await editWithFile();
  await pasteFile(host, "another.txt", "Small");
  await vi.waitFor(() => expect(host.textContent).toContain("another.txt"));
  const draft = client.draft.bind(client);
  vi.spyOn(client, "draft").mockImplementation(async (...args) => {
    const result = await draft(...args);
    const first = result.attachments[0];
    if (first) first.size = 25 * 1024 * 1024;
    return result;
  });
  const reads = vi.spyOn(client, "binaryFetch");
  await click(button(host, "Send"));
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("25 MB"),
  );
  expect(reads).not.toHaveBeenCalled();
  expect(() => dialogButton("save the whole message as a file")).toThrow();
  expect(() => dialogButton("Share the message with its files")).toThrow();
  await click(dialogButton("another.txt"));
  await vi.waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledOnce());
  expect(reads).toHaveBeenCalledOnce();
  expect(mocks.saveBlob.mock.calls[0]?.[1]).toBe("another.txt");
  expect(await mocks.saveBlob.mock.calls[0]?.[0].text()).toBe("Small");
  await unmount();
});

it("stops at the real byte limit when the attachment list understates the size", async () => {
  const { host, unmount } = await editWithFile();
  const cancelled = vi.fn();
  const reads = vi.spyOn(client, "binaryFetch").mockResolvedValueOnce(
    new Response(new ReadableStream({ cancel: cancelled }), {
      headers: { "content-length": String(25 * 1024 * 1024 + 1) },
    }),
  );
  await click(button(host, "Send"));
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("25 MB"),
  );
  expect(cancelled).toHaveBeenCalledOnce();
  expect(() => dialogButton("save the whole message as a file")).toThrow();
  expect(mocks.saveBlob).not.toHaveBeenCalled();
  // A concurrent replacement must not be saved under the original name, even on an individual retry.
  vi.spyOn(client, "draft").mockRejectedValueOnce(new MailError("conflict", 412));
  await click(dialogButton("agenda.txt"));
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("changed elsewhere"),
  );
  expect(reads).toHaveBeenCalledTimes(2);
  expect(mocks.saveBlob).not.toHaveBeenCalled();
  expect(control(host, "Message").value).toBe(fields.text);
  await unmount();
});

it("checks the full list before Send after the attachment refresh failed", async () => {
  const { host, saved, unmount } = await editWithFile();
  const read = vi.spyOn(client, "draft").mockRejectedValueOnce(new MailError("http", 503));
  await pasteFile(host, "budget.txt", "The budget");
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(control(host, "Message").readOnly).toBe(false));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("attached files");
  read.mockRejectedValueOnce(new MailError("forbidden", 403));
  await click(button(host, "Send"));
  await vi.waitFor(() => expect(host.textContent).toContain("You don't have access"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const fetch = vi.spyOn(client, "binaryFetch");
  await click(button(host, "Send"));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  const stored = await client.draft(saved.iri);
  expect(stored.attachments.map((file) => file.name)).toEqual(["agenda.txt", "budget.txt"]);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(stored.attachments.map((file) => file.url));
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("budget.txt"),
  );
  await click(await vi.waitFor(() => dialogButton("save the whole message as a file")));
  await vi.waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledOnce());
  const file = mocks.saveBlob.mock.calls[0]?.[0];
  assert(file);
  const exported = await PostalMime.parse(await file.text());
  expect(
    exported.attachments.map((file) => [
      file.filename,
      new TextDecoder().decode(file.content as ArrayBuffer),
    ]),
  ).toEqual([
    ["agenda.txt", "Agenda"],
    ["budget.txt", "The budget"],
  ]);
  await click(dialogButton("Mark as sent"));
  await vi.waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith("/mail/sent"));
  expect((await client.thread(stored.thread)).messages[0]?.attachments).toEqual(stored.attachments);
  await unmount();
});

it("attaches dropped and pasted files, and gives them to the email app step", async () => {
  mocks.session.mode = "solid";
  const { view } = await editing();
  const form = view.host.querySelector("form") as HTMLFormElement;
  const plan = new File(["Beds"], "plan.txt", { type: "text/plain" });
  const event = (type: string, name: string, value: object) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { [name]: value });
  const item = { kind: "file", getAsFile: () => plan };
  const dataTransfer = { types: ["Files"], items: [item] };
  await act(() => form.dispatchEvent(event("dragover", "dataTransfer", dataTransfer)));
  expect(view.host.textContent).toContain("Drop files to attach them");
  await act(() => form.dispatchEvent(event("drop", "dataTransfer", dataTransfer)));
  await vi.waitFor(() => expect(view.host.textContent).toContain("plan.txt"));
  await vi.waitFor(() => expect(control(view.host, "Message").readOnly).toBe(false));
  // Words copied from a document come with a picture of them: only the words are pasted.
  const picture = new File(["x"], "words.png", { type: "image/png" });
  const paste = (types: string[]) =>
    act(() =>
      form.dispatchEvent(event("paste", "clipboardData", { types: types, files: [picture] })),
    );
  await paste(["text/plain", "Files"]);
  expect(view.host.textContent).not.toContain("words.png");
  await paste(["Files"]);
  await vi.waitFor(() => expect(view.host.textContent).toContain("words.png"));
  await vi.waitFor(() => expect(control(view.host, "Message").readOnly).toBe(false));
  await click(button(view.host, "Send"));
  const whole = await vi.waitFor(() => dialogButton("save the whole message as a file"));
  expect(document.querySelector('[role="dialog"] a[download]')).toBeNull();
  await click(dialogButton("plan.txt"));
  await click(dialogButton("words.png"));
  await click(whole);
  await vi.waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledTimes(3));
  expect(mocks.saveBlob.mock.calls.map(([, name, type]) => [name, type])).toEqual([
    ["plan.txt", "text/plain"],
    ["words.png", "image/png"],
    ["Garden rota.eml", "message/rfc822"],
  ]);
  expect(await mocks.saveBlob.mock.calls[0]?.[0].text()).toBe("Beds");
  expect(await mocks.saveBlob.mock.calls[1]?.[0].text()).toBe("x");
  const file = mocks.saveBlob.mock.calls[2]?.[0];
  assert(file);
  const parsed = await PostalMime.parse(await file.text());
  expect(parsed.attachments.map((file) => file.filename)).toEqual(["plan.txt", "words.png"]);
  await view.unmount();
});

it("keeps the draft when the email app step cannot read an attachment and offers another try", async () => {
  mocks.session.mode = "solid";
  const saved = await client.saveDraft("personal", fields);
  await client.attachToDraft(saved, new File(["Plans"], "plan.txt", { type: "text/plain" }));
  mocks.params.set("draft", encodeRef(saved.iri));
  const view = await mount(h(ComposePage));
  await vi.waitFor(() => expect(view.host.textContent).toContain("plan.txt"));
  vi.spyOn(client, "binaryFetch").mockResolvedValueOnce(new Response(null, { status: 403 }));
  await click(button(view.host, "Send"));
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "You don't have access",
    ),
  );
  expect((await client.draft(saved.iri)).text).toBe(fields.text);
  await click(dialogButton("Try again"));
  await vi.waitFor(() => dialogButton("save the whole message as a file"));
  await click(dialogButton("plan.txt"));
  await vi.waitFor(() =>
    expect(mocks.saveBlob).toHaveBeenCalledExactlyOnceWith(
      expect.any(Blob),
      "plan.txt",
      "text/plain",
    ),
  );
  expect(await mocks.saveBlob.mock.calls[0]?.[0].text()).toBe("Plans");
  expect(mocks.router.push).not.toHaveBeenCalled();
  await view.unmount();
});

it("waits for the pod's accounts before the first save, and stays in that account", async () => {
  // Saving under the guess made a second, empty-looking mail account.
  const accounts = deferred<string>();
  mocks.settledAccount.mockReturnValueOnce(accounts.promise);
  const save = vi.spyOn(client, "saveDraft");
  const view = await mount(h(ComposePage));
  await fill(view.host, "Subject", "Early");
  await click(button(view.host, "Save draft"));
  expect(save).not.toHaveBeenCalled();
  await act(() => accounts.resolve("work"));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(control(view.host, "Subject").readOnly).toBe(false));
  await fill(view.host, "Subject", "Later");
  await click(button(view.host, "Save draft"));
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls.map(([name]) => name)).toEqual(["work", "work"]);
  await view.unmount();
});

const statusOf = (host: HTMLElement) => host.querySelector(".mail-compose-status")?.textContent;
/** Every request to a matching address fails, as on a bad connection. */
function failing(part: string) {
  const load = client.store.load.bind(client.store);
  return vi
    .spyOn(client.store, "load")
    .mockImplementation((url, create) =>
      url.includes(part) ? Promise.reject(new MailError("http", 500)) : load(url, create),
    );
}

it("keeps saving after one request behind an autosave fails", async () => {
  // The new version was lost with the error, so every later save looked like a conflict.
  const { saved, view } = await editing();
  vi.useFakeTimers();
  try {
    const failure = failing("/folders/");
    await fill(view.host, "Message", "One");
    await waitForAutosave();
    failure.mockRestore();
    for (const text of ["Two", "Three"]) {
      await fill(view.host, "Message", text);
      await waitForAutosave();
      expect(statusOf(view.host)).toBe("Saved.");
      expect((await client.draft(saved.iri)).text).toBe(text);
    }
  } finally {
    vi.useRealTimers();
    await view.unmount();
  }
});

it("keeps one draft when the first saves of a message fail part way", async () => {
  vi.useFakeTimers();
  const view = await mount(h(ComposePage));
  try {
    const failure = failing("/folders/");
    for (const text of ["One", "Two"]) {
      await fill(view.host, "Message", text);
      await waitForAutosave();
      expect(statusOf(view.host)).toContain("Not saved.");
    }
    failure.mockRestore();
    await fill(view.host, "Message", "Three");
    await waitForAutosave();
    expect(statusOf(view.host)).toBe("Saved.");
    expect(await client.store.list(`${client.root("personal")}messages/`)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
    await view.unmount();
  }
});

it("says so when the last words can't be saved after the person has left", async () => {
  const { view } = await editing();
  vi.spyOn(client, "saveDraft").mockRejectedValue(new MailError("http", 500));
  await fill(view.host, "Message", "Last words");
  await view.unmount();
  await vi.waitFor(() =>
    expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(
      "Your last changes to a draft weren't saved. Can't reach your storage. Try again.",
    ),
  );
});

it.each([
  true,
  false,
])("finishes attaching a file before the leaving save, or says it failed (%s)", async (works) => {
  const { saved, view } = await editing();
  const attach = client.attachToDraft.bind(client);
  const gate = deferred<void>();
  vi.spyOn(client, "attachToDraft").mockImplementation(async (draft, file) => {
    await gate.promise;
    if (!works) throw new MailError("http", 500);
    return attach(draft, file);
  });
  await fill(view.host, "Message", "Typed, then attached");
  const picker = view.host.querySelector<HTMLInputElement>('input[type="file"]');
  if (!picker) throw new Error("Missing file picker");
  Object.defineProperty(picker, "files", { value: [new File(["x"], "a.txt")] });
  await act(() => picker.dispatchEvent(new Event("change", { bubbles: true })));
  await view.unmount();
  // Time for a save that does not wait its turn.
  await new Promise((resolve) => setTimeout(resolve, 50));
  gate.resolve();
  await vi.waitFor(async () =>
    expect((await client.draft(saved.iri)).text).toBe("Typed, then attached"),
  );
  expect((await client.draft(saved.iri)).attachments).toHaveLength(works ? 1 : 0);
  if (works) expect(mocks.toast.error).not.toHaveBeenCalled();
  else
    expect(mocks.toast.error).toHaveBeenCalledExactlyOnceWith(
      "Not every file was attached to your draft. Can't reach your storage. Try again.",
    );
});

it("does not cancel a followed link when the first save finishes meanwhile", async () => {
  const pending = deferred<void>();
  const persist = client.saveDraft.bind(client);
  const save = vi.spyOn(client, "saveDraft").mockImplementationOnce(async (...args) => {
    await pending.promise;
    return persist(...args);
  });
  const view = await mount(h(ComposePage));
  await fill(view.host, "Message", "Water Thursday?");
  await click(button(view.host, "Save draft"));
  expect(save).toHaveBeenCalledOnce();
  const link = document.createElement("a");
  link.href = "/mail/inbox";
  document.body.append(link);
  // As the router's own link does.
  link.addEventListener("click", (event) => event.preventDefault());
  await act(() => link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  link.remove();
  await act(() => pending.resolve());
  await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledWith("Draft saved"));
  expect(mocks.router.replace).not.toHaveBeenCalled();
  // Still here after all: the next save shows the draft's URL.
  await vi.waitFor(() => expect(control(view.host, "Message").readOnly).toBe(false));
  await fill(view.host, "Message", "Water Friday?");
  await click(button(view.host, "Save draft"));
  await vi.waitFor(() => expect(mocks.router.replace).toHaveBeenCalledOnce());
  await view.unmount();
});

it("keeps line breaks from a mail link out of the subject and the email app's link", async () => {
  mocks.session.mode = "solid";
  mocks.params = new URLSearchParams({
    to: "bob@example.org",
    subject: "Hello\r\nBcc: eve@example.net",
  });
  const view = await mount(h(ComposePage));
  expect(control(view.host, "Subject").value).toBe("Hello Bcc: eve@example.net");
  await click(button(view.host, "Send"));
  await vi.waitFor(() =>
    expect(dialogButton("Open email app").getAttribute("href")).toBe(
      "mailto:bob%40example.org?subject=Hello%20Bcc%3A%20eve%40example.net",
    ),
  );
  await view.unmount();
});

it("offers to copy the addresses that don't fit in the email app's link", async () => {
  mocks.session.mode = "solid";
  const to = Array.from({ length: 100 }, (_, index) => `person-${index}@example.org`).join(", ");
  mocks.params = new URLSearchParams({ to, subject: "Rota" });
  const view = await mount(h(ComposePage));
  await click(button(view.host, "Send"));
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "too many addresses to hand over",
    ),
  );
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  await click(dialogButton("Copy To addresses"));
  expect(writeText).toHaveBeenCalledExactlyOnceWith(to);
  expect(() => dialogButton("Copy Cc addresses")).toThrow();
  await view.unmount();
});

it("discards the text of a first save that failed part of the way", async () => {
  const drop = vi.spyOn(client, "discardCreation");
  vi.spyOn(client, "saveDraft").mockRejectedValueOnce(new Error("down"));
  const view = await mount(h(ComposePage));
  await fill(view.host, "Subject", "Private");
  await click(button(view.host, "Save draft"));
  await vi.waitFor(() => expect(view.host.querySelector('[role="alert"]')).not.toBeNull());
  await click(button(view.host, "Discard"));
  await click(dialogButton("Discard"));
  await vi.waitFor(() => expect(drop).toHaveBeenCalledWith("personal", { id: expect.any(String) }));
  await view.unmount();
});

it("saves the draft and goes when moving on inside the suite, and asks only if that fails", async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  window.confirm = confirm;
  const go = vi.fn();
  const load = vi.fn();
  const save = vi.spyOn(MailClient.prototype, "saveDraft").mockRejectedValueOnce(new Error("No"));
  const view = await mount(h(ComposePage));
  await fill(view.host, "Subject", "Garden rota");
  await act(async () => leaveBy(go, load));
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  expect(go).not.toHaveBeenCalled();
  mocks.router.replace.mockClear();
  await act(async () => leaveBy(go, load));
  await vi.waitFor(() => expect(go).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  // The page that opens keeps its own address.
  expect(mocks.router.replace).not.toHaveBeenCalled();
  await view.unmount();
});

it("asks before leaving what isn't an address yet, which no save keeps", async () => {
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  window.confirm = confirm;
  const go = vi.fn();
  const load = vi.fn();
  const view = await mount(h(ComposePage));
  await fill(view.host, "Subject", "Garden rota");
  await fill(view.host, "To", "bob@example.org, carol at work");
  await act(async () => leaveBy(go, load));
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
  expect(go).not.toHaveBeenCalled();
  await fill(view.host, "To", "bob@example.org");
  await act(async () => leaveBy(go, load));
  await vi.waitFor(() => expect(go).toHaveBeenCalledOnce());
  await view.unmount();
});

it("opens a new message with the signature, the cursor above it, and saves none for it alone", async () => {
  vi.useFakeTimers();
  try {
    const owner = mocks.session as unknown as PodSession;
    expect(saveSignature(owner, "Mira Vale\nAllotment 12\n")).toBe(true);
    mocks.params.set("to", "bob@example.org");
    const view = await mount(h(ComposePage));
    const message = control(view.host, "Message") as HTMLTextAreaElement;
    expect(message.value).toBe("\n\n-- \nMira Vale\nAllotment 12");
    expect([document.activeElement, message.selectionStart]).toEqual([message, 0]);
    const save = vi.spyOn(client, "saveDraft");
    await act(() => vi.advanceTimersByTimeAsync(AUTOSAVE_MS * 2));
    expect(save).not.toHaveBeenCalled();
    await view.unmount();
    // A saved draft goes on above it as well, and doesn't get it twice.
    vi.useRealTimers();
    const { iri } = await client.saveDraft("personal", { ...fields, text: `Hi${message.value}` });
    mocks.params = new URLSearchParams({ draft: encodeRef(iri) });
    const again = await mount(h(ComposePage));
    const draft = () => control(again.host, "Message") as HTMLTextAreaElement;
    await vi.waitFor(() => expect(draft().value).toBe(`Hi${message.value}`));
    expect(draft().selectionStart).toBe(2);
    await again.unmount();
    // Emptied, it leaves nothing behind.
    saveSignature(owner, "  ");
    expect(readSignature(owner)).toBe("");
    expect(localStorage.length).toBe(0);
    expect(MAX_SIGNATURE).toBeLessThan(MAILTO_LIMIT);
  } finally {
    vi.useRealTimers();
  }
});
it("keeps Bcc out of the way until it is asked for, and sends to nobody else but them", async () => {
  mocks.session.mode = "solid";
  const saved = await client.saveDraft("personal", { ...fields, bcc: ["cara@example.org"] });
  mocks.params.set("draft", encodeRef(saved.iri));
  const stored = await mount(h(ComposePage));
  await vi.waitFor(() => expect(control(stored.host, "Bcc").value).toBe("cara@example.org"));
  // Emptying it doesn't take the field away from under the person.
  await fill(stored.host, "Bcc", "");
  expect(control(stored.host, "Bcc").value).toBe("");
  await stored.unmount();
  mocks.params = new URLSearchParams();
  const view = await mount(h(ComposePage));
  expect(() => control(view.host, "Bcc")).toThrow();
  await act(() => button(view.host, "Add Bcc").click());
  expect(document.activeElement).toBe(control(view.host, "Bcc"));
  await fill(view.host, "Bcc", "dee@example.org");
  await act(() => button(view.host, "Save draft").click());
  await vi.waitFor(() => expect(mocks.router.replace).toHaveBeenCalled());
  const url = new URL(mocks.router.replace.mock.lastCall?.[0] as string, "https://suite.example");
  const draftRef = url.searchParams.get("draft");
  assert.isNotNull(draftRef);
  const draft = await client.draft(decodeRef(draftRef));
  expect(draft).toMatchObject({ to: [], cc: [], bcc: ["dee@example.org"] });
  await view.unmount();
});
