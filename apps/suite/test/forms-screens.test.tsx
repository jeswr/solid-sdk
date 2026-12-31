// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import { Toaster } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FormsProvider } from "../src/apps/forms/components/forms-context";
import { FormsHome } from "../src/apps/forms/components/forms-home";
import { RightAnswer } from "../src/apps/forms/components/quiz-editor";
import { ShareDialog } from "../src/apps/forms/components/share-dialog";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { eraseForm, restoreForm, trashForm } from "../src/apps/forms/lib/data/remove";
import * as storeModule from "../src/apps/forms/lib/data/store";
import { answersFolder, formParam } from "../src/apps/forms/lib/form-url";
import {
  asked,
  cellsOf,
  type FormModel,
  literal,
  newQuestion,
  rightAnswers,
} from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";
import { answersWorkbook } from "../src/apps/forms/state/answers-workbook";
import type { PodSession } from "../src/lib/session/pod-session";
import { SessionContext } from "../src/lib/session/shell-pod-session";
import { leavingNeedsWarning } from "../src/shell/lib/leave-warning";
import { ownUnsaved } from "../src/shell/lib/unsaved";
import { BOB, createWacPod } from "./forms-pod";
import { clearMessages, messages, tryAgain } from "./unsaved-toasts";

const at = vi.hoisted(() => ({ query: "", router: { push: vi.fn(), replace: vi.fn() } }));
const { push } = at.router;
vi.mock("next/navigation", () => ({
  usePathname: () => "/forms",
  useSearchParams: () => new URLSearchParams(at.query),
  useRouter: () => at.router,
}));
const contacts = vi.hoisted(() => vi.fn());
vi.mock("@/shell/share/contacts", () => ({ readContacts: contacts }));
beforeEach(() => {
  at.query = "";
  contacts.mockImplementation(async function* () {
    yield [{ webId: BOB, displayName: "Bob Meadow" }, { displayName: "No account" }];
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  vi.spyOn(dns, "lookup").mockResolvedValue([{ address: "93.184.215.14", family: 4 }] as never);
  syncBuiltinESMExports();
});
afterEach(() => {
  cleanup();
  clearMessages();
  vi.restoreAllMocks();
});

async function setup() {
  const wac = createWacPod();
  await wac.ready;
  const session = wac.session();
  const library = await openForms(session);
  const form = await library.store.create(
    buildForm("https://x.example/new.ttl#form", { label: "Tea" }, [["text", "Name"]]),
  );
  const answer = async (name: string, words: string, sender?: string) => {
    const url = `${answersFolder(form.model.shape)}${name}.ttl`;
    const key = asked(form.model)[0]?.key as string;
    const { body } = await storeModule.writeAnswer(
      form.model as FormModel,
      `${url}#response`,
      { [key]: [words] },
      sender,
    );
    await wac.pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  };
  return { ...wac, session, ...library, form, answer };
}
const show = (session: PodSession) =>
  render(
    <FormsProvider session={session}>
      <FormsHome />
      <Toaster />
    </FormsProvider>,
  );
async function chooseDelete() {
  const more = await screen.findByRole("button", { name: "More for Tea" });
  fireEvent.keyDown(more, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
}

it("deletes a form at once, answers and all, and Undo brings it back open", async () => {
  const { session, access, form, pod, answer, store } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("a", "Robin");
  show(session);
  await screen.findByText("1 answer");
  await chooseDelete();
  const undo = await screen.findByRole("button", { name: "Undo" });
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByText("Deleted “Tea”")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Tea" })).toBeNull();
  expect(await access.read(form.model.shape)).toMatchObject({ status: "closed" });
  fireEvent.click(undo);
  await screen.findByRole("link", { name: "Tea" });
  await screen.findByText("Open to anyone");
  await screen.findByText("1 answer");
  expect(pod.has(form.url)).toBe(true);
  expect(await access.read(form.model.shape)).toMatchObject({ status: "open" });
  expect((await store.answers(form.model)).answers).toHaveLength(1);
});

it("brings a form back from Trash, or deletes it for good after asking", async () => {
  // Deleting used to take a form's answers with it at once, with no way back.
  const { session, form, pod, answer, store, access } = await setup();
  await answer("a", "Robin");
  await trashForm({ store, access }, form);
  at.query = "view=trash";
  const page = show(session);
  await screen.findByRole("heading", { name: "Tea" });
  await screen.findByText(/^1 answer · Deleted for good on /);
  fireEvent.click(screen.getByRole("button", { name: "Restore Tea" }));
  await screen.findByText("“Tea” is back");
  await screen.findByText("Trash is empty");
  expect((await store.read(form.url)).model.deleted).toBeUndefined();
  page.unmount();

  await trashForm({ store, access }, await store.read(form.url));
  at.query = `form=${formParam(form.url, store.formsFolder)}`;
  const opened = show(session);
  await screen.findByRole("heading", { name: "This form is in Trash" });
  opened.unmount();
  at.query = "view=trash";
  show(session);
  await screen.findByText(/^1 answer/);
  const forever = () => screen.getByRole("button", { name: "Delete forever: Tea" });
  fireEvent.click(forever());
  let dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("its 1 answer are deleted. This can't be undone.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(pod.has(form.url)).toBe(true);
  fireEvent.click(forever());
  dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete forever" }));
  await screen.findByText("Deleted “Tea” for good");
  expect(pod.has(form.url)).toBe(false);
  expect(pod.has(`${answersFolder(form.model.shape)}a.ttl`)).toBe(false);
  expect(pod.has(answersFolder(form.model.shape))).toBe(false);
});

it("keeps the form available without an expiry date while storage cannot date its deletion", async () => {
  const { session, store, access, form } = await setup();
  const { stored } = await trashForm(
    { store, access },
    form,
    new Date(Date.now() - 31 * 86_400_000),
  );
  vi.spyOn(store, "list").mockResolvedValue({
    forms: [{ ...stored, modified: null }],
    skipped: [],
    pictured: new Set(),
  });
  at.query = "view=trash";
  show(session);
  await screen.findByRole("button", { name: "Restore Tea" });
  expect(screen.queryByText(/Deleted for good on/)).toBeNull();
  expect(screen.getByText(/at least 30 days/)).toBeTruthy();
});

it("clears out what was deleted over 30 days ago, by the storage's clock, when Forms opens", async () => {
  const { session, form, pod, requests, store, access } = await setup();
  await trashForm({ store, access }, form);
  at.query = "view=trash";
  // This device is a month ahead of the storage.
  const started = Date.now();
  const writes = () => requests.filter(({ method, url }) => method === "PUT" && url === form.url);
  const before = writes().length;
  vi.useFakeTimers({ toFake: ["Date"], now: started + 32 * 86_400_000 });
  let asking = 0;
  const fetch: PodSession["fetch"] = async (input, init) => {
    asking++;
    vi.setSystemTime(started);
    try {
      return await session.fetch(input, init);
    } finally {
      if (!--asking) vi.setSystemTime(started + 32 * 86_400_000);
    }
  };
  try {
    const ahead = show({ ...session, fetch });
    await screen.findByRole("heading", { name: "Tea" });
    await waitFor(() => expect(writes().length).toBeGreaterThan(before));
    await screen.findByText(/^0 answers/);
    expect(pod.has(form.url)).toBe(true);
    ahead.unmount();
    // Now it really is that late.
    vi.setSystemTime(started + 64 * 86_400_000);
    show(session);
    await screen.findByText("Trash is empty");
    await waitFor(() => expect(pod.has(form.url)).toBe(false));
  } finally {
    vi.useRealTimers();
  }
});

it("closes a form in Trash that was opened somewhere else", async () => {
  const { session, form, store, access } = await setup();
  await trashForm({ store, access }, form);
  await access.open(form.model.shape, { kind: "anyone" });
  show(session);
  await waitFor(async () => expect((await access.read(form.model.shape)).status).toBe("closed"));
});

it("leaves a form open that was restored and shared while its access was being checked", async () => {
  const { session, form, store, access } = await setup();
  const { stored } = await trashForm({ store, access }, form);
  // Every read of who can answer waits until the form is back.
  let back: Promise<unknown> | undefined;
  const fetch: PodSession["fetch"] = async (input, init) => {
    if (String(input) === `${form.url}.acl`) {
      back ??= restoreForm({ store, access }, stored, {
        status: "open",
        audience: { kind: "anyone" },
      });
      await back;
    }
    return session.fetch(input, init);
  };
  at.query = "view=trash";
  show({ ...session, fetch });
  await screen.findByText(/^0 answers/);
  expect((await access.read(form.model.shape)).status).toBe("open");
});

it("closes a form that was opened somewhere else since the list was read", async () => {
  const { session, form, access } = await setup();
  show(session);
  await screen.findByText("Not open yet");
  await access.open(form.model.shape, { kind: "anyone" });
  await chooseDelete();
  await screen.findByText("Deleted “Tea”");
  expect((await access.read(form.model.shape)).status).toBe("closed");
});

it("keeps a form that another tab restored, and says when one is gone for good", async () => {
  const { session, form, pod, store, access } = await setup();
  const { stored } = await trashForm({ store, access }, form);
  at.query = "view=trash";
  const page = show(session);
  const forever = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Delete forever: Tea" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete forever" }));
  };
  await screen.findByRole("heading", { name: "Tea" });
  await restoreForm({ store, access }, stored);
  await forever();
  await screen.findByText("“Tea” was restored somewhere else, so it was kept.");
  await screen.findByText("Trash is empty");
  expect(pod.has(form.url)).toBe(true);
  page.unmount();

  const again = (await trashForm({ store, access }, form)).stored;
  show(session);
  await screen.findByRole("heading", { name: "Tea" });
  await eraseForm({ store, access }, again);
  fireEvent.click(screen.getByRole("button", { name: "Restore Tea" }));
  await screen.findByText("“Tea” has been deleted for good.");
  await screen.findByText("Trash is empty");
});

it("keeps the link in the email, however long the form's title is", async () => {
  const { session, form, access, store } = await setup();
  const label = "日本語の題".repeat(40);
  await store.save(form, { ...form.model, label });
  await access.open(form.model.shape, { kind: "anyone" });
  show(session);
  fireEvent.keyDown(await screen.findByRole("button", { name: `More for ${label}` }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Share" }));
  const email = await screen.findByRole("link", { name: "Email" });
  expect(decodeURIComponent(email.getAttribute("href") as string)).toContain("/forms/f?form=");
});

it("offers the link in an email", async () => {
  const { session, form, access } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  show(session);
  fireEvent.keyDown(await screen.findByRole("button", { name: "More for Tea" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Share" }));
  const email = await screen.findByRole("link", { name: "Email" });
  const href = new URL(email.getAttribute("href") as string);
  expect(href.protocol).toBe("mailto:");
  expect(href.searchParams.get("subject")).toBe("Tea");
  expect(href.searchParams.get("body")).toContain(
    `/forms/f?form=${encodeURIComponent(form.model.shape)}`,
  );
});

it("finds out who could answer before deleting, and says when it couldn't", async () => {
  for (const known of [true, false]) {
    const { session, access, form } = await setup();
    await access.open(form.model.shape, { kind: "anyone" });
    const read = access.read;
    const { useForms } = await import("../src/apps/forms/components/forms-context");
    const { useDeleteForm } = await import("../src/apps/forms/components/use-delete-form");
    const Remove = () => {
      const { library } = useForms();
      const { remove } = useDeleteForm(() => {});
      if (library && !known)
        library.access.read = async () => {
          throw new Error("offline");
        };
      return library ? (
        <button type="button" onClick={() => remove({ ...form, access: "unknown", answers: 0 })}>
          Remove it
        </button>
      ) : null;
    };
    const page = render(
      <FormsProvider session={session}>
        <Remove />
        <Toaster />
      </FormsProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await screen.findByText(
      known ? "“Tea” is back" : "“Tea” is back. Check in Share who can answer it.",
    );
    expect((await read(form.model.shape)).status).toBe(known ? "open" : "closed");
    page.unmount();
  }
});

it("keeps a form in the list when it can't be deleted, and in Trash when it can't come back", async () => {
  const { session, access, form, store } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  // Everything but writing the form itself works.
  const real = session.fetch;
  let broken = true;
  const fetch: PodSession["fetch"] = async (input, init) =>
    broken && String(input) === form.url && ["PUT", "DELETE"].includes(init?.method ?? "")
      ? new Response(null, { status: 503 })
      : real(input, init);
  Object.assign(session, { fetch });
  const page = show(session);
  await screen.findByText("Open to anyone");
  await chooseDelete();
  await screen.findByText("Couldn't delete the form. Check your connection and try again.");
  await screen.findByText("Open to anyone");
  page.unmount();
  broken = false;
  await trashForm({ store, access }, form);
  broken = true;
  at.query = "view=trash";
  show(session);
  fireEvent.click(await screen.findByRole("button", { name: "Restore Tea" }));
  await screen.findByText("Couldn't bring the form back. Check your connection and try again.");
  fireEvent.click(await screen.findByRole("button", { name: "Delete forever: Tea" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete forever" }));
  await screen.findByText("Couldn't delete all of the form. Try again.");
  await screen.findByRole("button", { name: "Restore Tea" });
});

it("says that a new form is not open yet", async () => {
  const { session } = await setup();
  show(session);
  await screen.findByText("Not open yet");
});

it("makes a form when asked to by the palette or the launcher, once", async () => {
  const { session, store } = await setup();
  at.query = "create=form";
  at.router.push.mockClear();
  show(session);
  await waitFor(() =>
    expect(at.router.push).toHaveBeenCalledWith(expect.stringMatching(/^\/forms\?form=/)),
  );
  expect(at.router.replace).toHaveBeenCalledWith("/forms");
  expect((await store.list()).forms).toHaveLength(2);
});

it.each([
  "strong",
  "weak",
])("keeps only ticks for unchanged answers after refresh with a %s validator", async (validator) => {
  const { session, access, form, answer, store, pod } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("first", "Original");
  await answer("second", "Unchanged");
  if (validator === "weak") {
    const fetch = pod.fetch;
    vi.spyOn(pod, "fetch").mockImplementation(async (input, init) => {
      const response = await fetch(input, init);
      if (String(input).endsWith("/first.ttl")) response.headers.set("etag", 'W/"same"');
      return response;
    });
  }
  at.query = `form=${formParam(form.url, store.formsFolder)}&view=answers&show=table`;
  show(session);
  const selectAll = await screen.findByRole("checkbox", {
    name: "Select all answers on this page",
  });
  fireEvent.click(selectAll);
  await screen.findByText("2 selected");

  await answer("first", "Corrected words");
  fireEvent(document, new Event("visibilitychange"));
  const row = (text: string) => within(screen.getByRole("row", { name: new RegExp(text) }));
  await screen.findByText("Corrected words");
  expect(row("Corrected words").getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
  expect(row("Unchanged").getByRole("checkbox").getAttribute("aria-checked")).toBe("true");
  expect(selectAll.getAttribute("aria-checked")).toBe("mixed");
  expect(screen.getByText("1 selected")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await screen.findByRole("heading", { name: "1 answer" });
  expect(screen.queryByRole("toolbar", { name: "Selected answers" })).toBeNull();
  const folder = answersFolder(form.model.shape);
  expect(pod.has(`${folder}first.ttl`)).toBe(true);
  expect(pod.has(`${folder}second.ttl`)).toBe(false);
});

it("keeps the corrected words and reports their location when a confirmation is open", async () => {
  const { session, access, form, answer, store, pod } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("first", "Original");
  at.query = `form=${formParam(form.url, store.formsFolder)}&view=answers&show=each`;
  show(session);
  await screen.findByText("Original");
  fireEvent.click(screen.getByRole("button", { name: "Delete this answer" }));
  const dialog = await screen.findByRole("alertdialog");
  await answer("first", "Corrected");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  const url = `${answersFolder(form.model.shape)}first.ttl`;
  await screen.findByText("Forms kept items it could not verify");
  expect(screen.getByText(new URL(url).pathname)).toBeTruthy();
  expect(screen.queryByText("Answer deleted")).toBeNull();
  expect(pod.has(url)).toBe(true);
  await screen.findByText("Corrected");
});

it("names senders without vouching for them, and deletes several answers at once", async () => {
  const { session, access, form, answer, store } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  for (const name of ["a", "b", "c"]) await answer(name, `Person ${name}`, BOB);
  const query = (more: string) =>
    `form=${encodeURIComponent(formParam(form.url, store.formsFolder))}&view=answers${more}`;
  at.query = query("");
  const page = show(session);
  await screen.findByRole("heading", { name: "3 answers" });
  page.unmount();

  at.query = query("&show=each");
  const each = show(session);
  await screen.findByText("Bob Meadow");
  expect(screen.getByRole("article").textContent).toContain("This hasn't been checked.");
  expect(screen.getByRole("article").textContent).toContain(BOB);
  each.unmount();

  at.query = query("&show=table");
  show(session);
  const table = await screen.findByRole("table");
  // Names from contacts arrive after the answers.
  await waitFor(() => expect(table.textContent).toContain("Bob Meadow"));
  expect(table.textContent).not.toContain(BOB);
  expect(table.textContent).toContain("(not checked)");
  fireEvent.click(screen.getByRole("checkbox", { name: "Select all answers on this page" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Select answer 2" }));
  await screen.findByText("2 selected");
  fireEvent.click(screen.getByRole("button", { name: "Delete selected" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("Delete 2 answers?");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await screen.findByRole("heading", { name: "1 answer" });
  expect(await store.count(form.model)).toBe(1);
});

it("never asks the address a sender gave for anything", async () => {
  const { session, access, form, answer, store } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  const stranger = "https://stranger.example/profile#me";
  await answer("a", "Robin", stranger);
  const asking = vi.spyOn(session, "fetch");
  const outside = vi.spyOn(session as { publicFetch: typeof fetch }, "publicFetch");
  contacts.mockImplementation(async function* () {
    yield [];
    throw new Error("offline");
  });
  for (const view of ["each", "table"]) {
    at.query = `form=${encodeURIComponent(formParam(form.url, store.formsFolder))}&view=answers&show=${view}`;
    const page = show(session);
    await screen.findByText(stranger);
    page.unmount();
  }
  expect(outside).not.toHaveBeenCalled();
  expect(asking.mock.calls.map(([input]) => String(input)).join()).not.toContain("stranger");
});

it("pages through many answers, and explains when there are too many to list", async () => {
  const { session, access, form, store } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  at.query = `form=${encodeURIComponent(formParam(form.url, store.formsFolder))}&view=answers`;
  const answers = vi.spyOn(store, "answers").mockImplementation(async (_form, page = 0) => ({
    answers: [
      {
        urls: [`u${page}`],
        sent: undefined,
        sender: undefined,
        values: { [asked(form.model)[0]?.key as string]: [`Page ${page}`] },
      },
    ],
    unreadable: [],
    page,
    pages: 2,
    newest: undefined,
    total: 501,
  }));
  show(session);
  await screen.findByRole("heading", { name: "501 answers" });
  fireEvent.click(screen.getByRole("button", { name: "Older page" }));
  await screen.findByText("Page 1");
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Newer page" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  answers.mockRejectedValue(new storeModule.TooManyAnswersError());
  fireEvent.click(screen.getByRole("button", { name: "Check for new answers" }));
  await screen.findByRole("heading", { name: "Too much was sent to this form to show it" });
  expect(screen.getByRole("button", { name: "Close the form" })).toBeTruthy();
});

// The address was shown as if it were a person's name, and whoever has it could then answer.
it("warns before opening a form to an account that can't be found, but not to a contact", async () => {
  const { session, form, access } = await setup();
  const publicFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 404 }));
  const ready = {
    status: "ready",
    session: { ...session, publicFetch },
    extension: { status: "absent" } as never,
    connectExtension: async () => {},
  } as const;
  const { useForms } = await import("../src/apps/forms/components/forms-context");
  const Share = () => (useForms().library ? <ShareDialog form={form} close={vi.fn()} /> : null);
  render(
    <SessionContext.Provider value={ready}>
      <FormsProvider session={session}>
        <Share />
      </FormsProvider>
    </SessionContext.Provider>,
  );
  fireEvent.click(await screen.findByRole("radio", { name: /^Only people I name/ }));
  const picker = await screen.findByRole("combobox");
  const enter = (webId: string) => {
    fireEvent.change(picker, { target: { value: webId } });
    fireEvent.keyDown(picker, { key: "Enter" });
  };
  await waitFor(() => expect(contacts).toHaveBeenCalled());
  await waitFor(() => {
    enter(BOB);
    expect(screen.getAllByText("Bob Meadow").length).toBeGreaterThan(0);
  });
  const typo = "https://people.example/sage/card#mee";
  const named = () => screen.queryByRole("button", { name: "Open for answers" });
  expect((named() as HTMLButtonElement).disabled).toBe(false);
  enter(typo);
  expect(await screen.findByText("Couldn't find an account at:")).toBeTruthy();
  expect(named()).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open anyway" }));
  await screen.findByText("Open to 2 people");
  expect(await access.read(form.model.shape)).toMatchObject({ status: "open" });
  // Chosen already, so it isn't questioned again.
  expect(screen.queryByText("Couldn't find an account at:")).toBeNull();
});

// Another app, Back and an account switch used to drop edits that couldn't be saved, unasked.
it("asks before leaving Forms with changes it couldn't save", async () => {
  const { session, form, store } = await setup();
  let offline = false;
  const send: typeof fetch = async (...request) => {
    if (offline) throw new Error("offline");
    return session.fetch(...request);
  };
  at.query = `form=${encodeURIComponent(formParam(form.url, store.formsFolder))}`;
  const page = show({ ...session, fetch: send });
  const title = await screen.findByDisplayValue("Tea");
  expect(leavingNeedsWarning()).toBe(false);
  offline = true;
  fireEvent.change(title, { target: { value: "Tea and cake" } });
  // Leaving sends what is still waiting, so that alone is no reason to ask.
  expect(leavingNeedsWarning()).toBe(false);
  await screen.findByText(/aren't saved yet/, {}, { timeout: 5000 });
  expect(leavingNeedsWarning()).toBe(true);
  offline = false;
  fireEvent.click(screen.getByRole("button", { name: "Save now" }));
  await screen.findByText("Saved");
  expect(leavingNeedsWarning()).toBe(false);
  page.unmount();
});

it("says that a form wasn't saved after leaving Forms, until it is or the account ends", async () => {
  const { session, form, store } = await setup();
  let offline = false;
  const send: typeof fetch = async (...request) => {
    if (offline) throw new Error("offline");
    return session.fetch(...request);
  };
  at.query = `form=${encodeURIComponent(formParam(form.url, store.formsFolder))}`;
  const loseOne = async (from: string, to: string) => {
    offline = false;
    const page = show({ ...session, fetch: send });
    fireEvent.change(await screen.findByDisplayValue(from), { target: { value: to } });
    offline = true;
    page.unmount();
    await waitFor(() => expect(messages()).toEqual([`We couldn't save your form ${to}.`]));
  };
  ownUnsaved(() => session);
  await loseOne("Tea", "Cake");
  offline = false;
  tryAgain("form Cake");
  await waitFor(() => expect(messages()).toEqual(["Saved your form Cake"]));
  clearMessages();
  const signOut = ownUnsaved(() => session);
  await loseOne("Cake", "Scones");
  signOut();
  expect(messages()).toEqual([]);
});

const addressOf = (url: string, folder: string, view: string) =>
  `form=${encodeURIComponent(formParam(url, folder))}&view=${view}`;
it("closes a form for good once its last day has passed, and says so", async () => {
  const { session, access, store, form } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  const later = await store.save(form, { ...form.model, closes: "2099-05-01" });
  const page = show(session);
  await screen.findByText(/^Open to anyone until .*2099$/);
  page.unmount();
  await store.save(later, { ...form.model, closes: "2020-05-01" });
  const close = vi.spyOn(access, "close").mockRejectedValueOnce(new Error("offline"));
  // Until it can be closed, the list says what people who follow the link see.
  const again = show(session);
  await screen.findByText(/^Closed after .*2020$/);
  expect((await access.read(form.model.shape)).status).toBe("open");
  again.unmount();
  show(session);
  await screen.findByText("Closed");
  expect(close).toHaveBeenCalledTimes(2);
  expect((await access.read(form.model.shape)).status).toBe("closed");
  // It can't be opened again by mistake, and a copy starts without the old day.
  const more = screen.getByRole("button", { name: "More for Tea" });
  fireEvent.keyDown(more, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Share" }));
  const dialog = await screen.findByRole("dialog");
  await within(dialog).findByText(/The last day for answers has passed/);
  expect(
    within(dialog).getByRole("button", { name: "Open for answers" }).hasAttribute("disabled"),
  ).toBe(true);
  fireEvent.keyDown(dialog, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.keyDown(more, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));
  await screen.findByRole("link", { name: "Copy of Tea" });
  const { forms } = await store.list();
  expect(forms.map(({ model }) => model.closes).sort()).toEqual(["2020-05-01", undefined]);
  // A later day alone opens nothing, and the page says what does.
  cleanup();
  at.query = addressOf(form.url, store.formsFolder, "questions");
  show(session);
  await screen.findByText(/choose a later day and then open the form in Share/);
  fireEvent.change(screen.getByLabelText("Last day for answers (optional)"), {
    target: { value: "2099-05-01" },
  });
  fireEvent.click(await screen.findByRole("button", { name: "Open it for answers" }));
  fireEvent.click(
    await within(await screen.findByRole("dialog")).findByRole("button", {
      name: "Open for answers",
    }),
  );
  await waitFor(async () => expect((await access.read(form.model.shape)).status).toBe("open"));
});
it("counts the answers that are new, until they have been looked at", async () => {
  localStorage.clear();
  const { session, access, store, form, answer } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("a", "Robin");
  const first = show(session);
  await screen.findByText("1 answer");
  expect(screen.queryByText(/ new$/)).toBeNull();
  first.unmount();
  // The storage's clock counts in whole seconds.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await answer("b", "Ash");
  const second = show(session);
  await screen.findByText("1 new");
  second.unmount();
  at.query = addressOf(form.url, store.formsFolder, "answers");
  const read = show(session);
  await screen.findByRole("heading", { name: "2 answers" });
  read.unmount();
  at.query = "";
  show(session);
  await screen.findByText("2 answers");
  expect(screen.queryByText(/ new$/)).toBeNull();
});
it("takes back changes with the buttons or the keyboard, but not in a dialog", async () => {
  const { session, store, form } = await setup();
  at.query = addressOf(form.url, store.formsFolder, "questions");
  show(session);
  const title = (await screen.findByLabelText("Form title")) as HTMLInputElement;
  fireEvent.change(title, { target: { value: "Tea party" } });
  const undo = screen.getByRole("button", { name: /^Undo/ });
  fireEvent.click(undo);
  expect(title.value).toBe("Tea");
  fireEvent.click(screen.getByRole("button", { name: /^Redo/ }));
  expect(title.value).toBe("Tea party");
  fireEvent.keyDown(title, { key: "z", ctrlKey: true });
  expect(title.value).toBe("Tea");
  fireEvent.keyDown(title, { key: "Z", ctrlKey: true, shiftKey: true });
  expect(title.value).toBe("Tea party");
  fireEvent.keyDown(title, { key: "z", metaKey: true });
  fireEvent.keyDown(title, { key: "y", ctrlKey: true });
  expect(title.value).toBe("Tea party");
  for (const more of [{}, { altKey: true, ctrlKey: true }])
    fireEvent.keyDown(title, { key: "z", ...more });
  fireEvent.keyDown(title, { key: "a", ctrlKey: true });
  const elsewhere = document.body.appendChild(document.createElement("input"));
  fireEvent.keyDown(elsewhere, { key: "z", ctrlKey: true, bubbles: true });
  elsewhere.remove();
  expect(title.value).toBe("Tea party");
});
it("puts the answers in a spreadsheet of their own", async () => {
  const { session, access, store, form, answer } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("a", "=1+1");
  at.query = addressOf(form.url, store.formsFolder, "answers");
  show(session);
  const button = await screen.findByRole("button", { name: "Open in Sheets" });
  fireEvent.click(button);
  await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/sheets\/s\//)), {
    timeout: 10_000,
  });
}, 20_000);

it("offers the same people again after the last day closed the form", async () => {
  const { session, access, store, form } = await setup();
  await access.open(form.model.shape, { kind: "people", webIds: [BOB] });
  await store.save(form, { ...form.model, closes: "2020-05-01" });
  at.query = "";
  show(session);
  await screen.findByText("Closed");
  fireEvent.keyDown(screen.getByRole("button", { name: "More for Tea" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Share" }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() =>
    expect(
      within(dialog)
        .getByRole("radio", { name: /^Only people I name/ })
        .getAttribute("aria-checked"),
    ).toBe("true"),
  );
  expect(dialog.textContent).toMatch(/Bob Meadow|bob\.example/);
});

it("names the spreadsheet of a form without a title", async () => {
  const { session, form, pod, requests } = await setup();
  const { label: _label, ...untitled } = form.model;
  requests.length = 0;
  await answersWorkbook(session, untitled, []);
  const written = await Promise.all(
    requests
      .filter(({ method, url }) => method === "PUT" && pod.has(url))
      .map(async ({ url }) => (await pod.fetch(url)).text()),
  );
  expect(written.join()).toContain("Untitled form: answers on");
}, 20_000);
it("counts nothing as new once it was looked at, even what can't be read", async () => {
  localStorage.clear();
  const { session, access, store, form, answer, as } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("a", "Robin");
  at.query = "";
  const first = show(session);
  await screen.findByText("1 answer");
  first.unmount();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await as()(answersFolder(form.model.shape), {
    method: "POST",
    headers: { "content-type": "text/turtle", slug: "odd.ttl" },
    body: "<#it> <https://schema.org/name> 1 .",
  });
  at.query = addressOf(form.url, store.formsFolder, "answers");
  const read = show(session);
  await screen.findByRole("heading", { name: "1 answer" });
  read.unmount();
  at.query = "";
  show(session);
  await screen.findByText(/^\d answers?$/);
  expect(screen.queryByText(/ new$/)).toBeNull();
});

it("leaves a form open while its last day still runs somewhere", async () => {
  const { session, access, store, form } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await store.save(form, { ...form.model, closes: "2027-05-01" });
  at.query = "";
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-05-02T11:00:00Z") });
  try {
    // By this clock the day is over, but not yet at 12 hours behind UTC.
    const page = show(session);
    await screen.findByText(/^(Closed after|Open to anyone until) .*2027$/);
    expect((await access.read(form.model.shape)).status).toBe("open");
    page.unmount();
    vi.setSystemTime(new Date("2027-05-02T12:00:00Z"));
    show(session);
    await screen.findByText("Closed");
    expect((await access.read(form.model.shape)).status).toBe("closed");
  } finally {
    vi.useRealTimers();
  }
});
it("takes no more thanks than people will be shown", async () => {
  const { session, store, form } = await setup();
  at.query = addressOf(form.url, store.formsFolder, "questions");
  show(session);
  const thanks = (await screen.findByLabelText(/^Thank-you message/)) as HTMLTextAreaElement;
  expect(thanks.maxLength).toBe(2000);
});

/** An answer that came with more than most people send. */
async function withFiles(mentioned = 12, others = 1) {
  const all = await setup();
  const base = buildForm("https://x.example/quiz.ttl#form", { label: "Sky" }, [
    ["choice", "Team?", { options: [literal("Red"), literal("Blue")] }],
    ["text", "Which planet?", { right: ["Mars"], marks: 5, group: "https://x.example/quiz.ttl#b" }],
    ["file", "Your drawings", { maxCount: 20 }],
  ]);
  const [team, , drawings] = base.fields;
  const form = await all.store.create({
    ...base,
    quiz: { shown: false },
    groups: [
      {
        iri: "https://x.example/quiz.ttl#b",
        label: "Blue",
        order: 1,
        when: { question: team?.path as string, answers: ["Blue"] },
      } as FormModel["groups"][number],
    ],
  });
  await all.access.open(form.model.shape, { kind: "anyone" });
  const folder = answersFolder(form.model.shape);
  const names = new Map<string, string>();
  for (let i = 0; i < mentioned + others; i++) {
    const url = `${folder}a-file-${crypto.randomUUID()}`;
    names.set(url, `drawing ${i}.png`);
    await all.pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: "x",
    });
  }
  const [taken] = names.keys();
  const kept = [...names.keys()].slice(others);
  const { body } = await storeModule.writeAnswer(
    form.model,
    `${folder}a.ttl#it`,
    { [team?.key as string]: "Red", [drawings?.key as string]: kept } as never,
    undefined,
    names,
  );
  await all.pod.fetch(`${folder}a.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body,
  });
  at.query = `form=${encodeURIComponent(formParam(form.url, all.store.formsFolder))}&view=answers&show=each`;
  return { ...all, form, taken: taken as string };
}

it("lists files an answer doesn't mention, shows only some pictures, and says what wasn't asked", async () => {
  const { session, requests, taken } = await withFiles();
  requests.length = 0;
  show(session);
  const others = (await screen.findByText("Files that the answer doesn't mention")).parentElement;
  expect(within(others as HTMLElement).getAllByRole("button")).toHaveLength(1);
  expect(others?.textContent).toContain("drawing 0.png");
  expect(others?.textContent).toContain("their question has changed since");
  expect(screen.getAllByRole("button", { name: /^Download drawing/ })).toHaveLength(13);
  const asks = () => requests.filter(({ url }) => url.includes("-file-")).map(({ url }) => url);
  await waitFor(() => expect(new Set(asks()).size).toBe(10));
  expect(asks()).not.toContain(taken);
  expect(screen.getByText("Which planet?").parentElement?.textContent).toContain("Not asked");
});

it("shows the author each test mark in Preview without storing an answer", async () => {
  const { store, session, requests } = await setup();
  const quiz = await store.create({
    ...buildForm("https://x.example/new.ttl#form", { label: "Garden" }, [
      ["multiline", "What helps?", { right: ["Light"], marks: 2 }],
    ]),
    quiz: { shown: false },
  });
  at.query = addressOf(quiz.url, store.formsFolder, "preview");
  show(session);
  const input = await screen.findByLabelText(/^What helps/);
  requests.length = 0;
  fireEvent.change(input, { target: { value: "Air" } });
  const check = screen.getByRole("button", { name: "Check answers" });
  fireEvent.click(check);
  const heading = screen.getByRole("heading", { name: "Test result" });
  expect(document.activeElement).toBe(heading);
  const result = screen.getByRole("region", { name: "Your marks" });
  expect(result.textContent).toContain("You got 0 of 2 marks");
  expect(result.textContent).toContain("Right answer: Light");
  expect(screen.getByText("Only you see these marks.")).toBeTruthy();
  fireEvent.change(input, { target: { value: "Light" } });
  expect(screen.queryByRole("heading", { name: "Test result" })).toBeNull();
  fireEvent.click(check);
  expect(screen.getByRole("region", { name: "Your marks" }).textContent).toContain(
    "You got 2 of 2 marks",
  );
  expect(requests.filter(({ method }) => ["PUT", "POST", "PATCH"].includes(method))).toEqual([]);
});

it("sets aside a suggested answer when the author chooses to mark by hand", () => {
  const field = { ...newQuestion("1", "multiline"), right: ["Example"], marks: 3 };
  const update = vi.fn();
  const view = render(<RightAnswer field={field} update={update} />);
  fireEvent.click(screen.getByRole("switch", { name: "Mark by hand" }));
  expect(update).toHaveBeenCalledWith({ ...field, manual: true });
  view.rerender(<RightAnswer field={update.mock.calls[0]?.[0]} update={update} />);
  expect(screen.queryByDisplayValue("Example")).toBeNull();
  expect(screen.getByDisplayValue("3")).toBeTruthy();
  fireEvent.click(screen.getByRole("switch", { name: "Mark by hand" }));
  expect(update).toHaveBeenLastCalledWith(field);
  view.rerender(<RightAnswer field={newQuestion("2", "file")} update={update} />);
  expect(screen.getByRole("switch", { name: "Mark by hand" })).toBeTruthy();
  expect(screen.queryByLabelText("Right answer")).toBeNull();
});

async function pendingQuiz() {
  const setupResult = await setup();
  const { session, store, form, answer, access } = setupResult;
  const made = await store.save(form, {
    ...form.model,
    quiz: { shown: false },
    fields: form.model.fields.map((field) => ({ ...field, manual: true, marks: 5 })),
  });
  await access.open(made.model.shape, { kind: "anyone" });
  await answer("essay", "The first response");
  at.query = addressOf(made.url, store.formsFolder, "answers");
  show(session);
  const start = await screen.findByRole("button", { name: "Mark answers" });
  expect(screen.getByText(/1 answer to mark/)).toBeTruthy();
  expect(screen.queryByText("Average")).toBeNull();
  fireEvent.click(start);
  const dialog = within(await screen.findByRole("dialog", { name: /Mark answer/ }));
  const input = () => dialog.getByLabelText("Marks for Name") as HTMLInputElement;
  const save = () => dialog.getByRole("button", { name: "Save marks" }) as HTMLButtonElement;
  const enter = (value: string) => fireEvent.change(input(), { target: { value } });
  return { ...setupResult, made, dialog, input, save, enter };
}

it("holds the selected answer through arrivals and keeps unsaved marks ready to retry or undo", async () => {
  const { store, dialog, input, save, enter, answer } = await pendingQuiz();
  expect(input().value).toBe("");
  enter("6");
  expect(input().getAttribute("aria-invalid")).toBe("true");
  expect(save().disabled).toBe(true);
  enter("3");
  expect(leavingNeedsWarning()).toBe(true);
  await answer("other", "A newer response");
  fireEvent(document, new Event("visibilitychange"));
  expect(dialog.getByText("The first response")).toBeTruthy();
  expect(dialog.queryByText("A newer response")).toBeNull();
  vi.spyOn(store, "saveMarks").mockRejectedValueOnce(new Error("offline"));
  fireEvent.click(save());
  await dialog.findByText(/Couldn't save these marks/);
  expect(input().value).toBe("3");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  fireEvent.click(await screen.findByRole("button", { name: "Keep marking" }));
  fireEvent.click(save());
  await dialog.findByText("Marks saved");
  expect(leavingNeedsWarning()).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Undo" }));
  expect(input().value).toBe("");
  fireEvent.click(dialog.getByRole("button", { name: "Redo" }));
  expect(input().value).toBe("3");
  fireEvent.click(await dialog.findByRole("button", { name: "Next to mark" }));
  await screen.findByText("A newer response", { selector: "[role=dialog] bdi" });
  const next = within(screen.getByRole("dialog"));
  fireEvent.click(next.getByRole("button", { name: "Full marks" }));
  fireEvent.click(next.getByRole("button", { name: "Save marks" }));
  await next.findByText("Marks saved");
  expect(document.activeElement === next.getByRole("button", { name: "Done" })).toBe(true);
  fireEvent.click(next.getByRole("button", { name: "Close" }));
  await screen.findByText("Average");
  await waitFor(() =>
    expect(screen.getByText("Average").parentElement?.textContent).toBe("Average4"),
  );
});

it("shows both decisions for a question and saves only after an explicit choice", async () => {
  const { dialog, input, save, enter, store, made } = await pendingQuiz();
  enter("2");
  const other = (await store.answers(made.model)).answers[0];
  if (!other) throw new Error("Expected a response");
  await store.saveMarks(made, other, new Map([[made.model.fields[0]?.path as string, 4]]));
  fireEvent.click(save());
  const choose = await dialog.findByRole("button", { name: "Use mine (2)" });
  expect(dialog.getByRole("button", { name: "Use saved (4)" })).toBeTruthy();
  expect(save().disabled).toBe(true);
  fireEvent.click(choose);
  expect(input().value).toBe("2");
  expect(document.activeElement === input()).toBe(true);
  fireEvent.click(save());
  await dialog.findByText("Marks saved");
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await waitFor(() =>
    expect(screen.getByText("Average").parentElement?.textContent).toBe("Average2"),
  );
});

it("shows the chosen saved mark straight away when leaving a review", async () => {
  const { dialog, input, save, enter, store, made } = await pendingQuiz();
  enter("1");
  const other = (await store.answers(made.model)).answers[0];
  if (!other) throw new Error("Expected a response");
  await store.saveMarks(made, other, new Map([[made.model.fields[0]?.path as string, 3]]));
  fireEvent.click(save());
  fireEvent.click(await dialog.findByRole("button", { name: "Use saved (3)" }));
  expect(input().value).toBe("3");
  expect(leavingNeedsWarning()).toBe(false);
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  await screen.findByText("Average");
  expect(screen.getByText("Average").parentElement?.textContent).toBe("Average3");
});

it("moves between questions still waiting for a mark and skips automatically marked answers", async () => {
  const { store, session, access, pod } = await setup();
  const made = await store.create({
    ...buildForm(
      "https://x.example/a.ttl#form",
      { label: "Autumn" },
      [
        ["text", "Season", { right: ["Autumn"] }],
        ["multiline", "Colour", { manual: true, marks: 3 }],
        ["multiline", "Sound", { manual: true, marks: 2 }],
      ],
      (() => {
        let i = 0;
        return () => String(++i);
      })(),
    ),
    quiz: { shown: false },
  });
  const { model } = made;
  await access.open(model.shape, { kind: "anyone" });
  const url = `${answersFolder(model.shape)}essay.ttl`;
  const { body } = await storeModule.writeAnswer(model, `${url}#response`, {
    q_1: "Autumn",
    q_2: "Red",
    q_3: "Rustling",
  });
  await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  at.query = addressOf(made.url, store.formsFolder, "answers");
  show(session);
  fireEvent.click(await screen.findByRole("button", { name: "Mark answers" }));
  const view = within(await screen.findByRole("dialog"));
  const jump = () =>
    fireEvent.click(view.getByRole("button", { name: /Go to next unmarked question/ }));
  const colour = view.getByLabelText("Marks for Colour");
  const sound = view.getByLabelText("Marks for Sound");
  jump();
  expect(document.activeElement === colour).toBe(true);
  jump();
  expect(document.activeElement === sound).toBe(true);
  fireEvent.change(sound, { target: { value: "0" } });
  jump();
  expect(document.activeElement === colour).toBe(true);
  fireEvent.change(colour, { target: { value: "3" } });
  expect(view.queryByRole("button", { name: /Go to next unmarked question/ })).toBeNull();
  expect(view.getByText("4 of 6 marks")).toBeTruthy();
});

it("offers a grid key after every row and choice has a distinct name", () => {
  const field = {
    ...newQuestion("1", "ticks"),
    options: [literal(" A "), literal("B")],
    rows: [
      { id: "one", label: "Top" },
      { id: "two", label: " Top " },
    ],
  };
  const update = vi.fn();
  const view = render(<RightAnswer field={field} update={update} />);
  expect(screen.queryByRole("group", { name: "Right answers" })).toBeNull();
  const ready = {
    ...field,
    rows: [
      { id: "one", label: "Top" },
      { id: "two", label: "Bottom" },
    ],
  };
  view.rerender(<RightAnswer field={ready} update={update} />);
  const keys = within(screen.getByRole("group", { name: "Right answers" }));
  const top = within(keys.getByRole("group", { name: "Top" }));
  fireEvent.click(top.getByRole("checkbox", { name: "A" }));
  expect(cellsOf(update.mock.calls[0]?.[0]).map(rightAnswers)).toEqual([["A"], []]);
  view.rerender(<RightAnswer field={update.mock.calls[0]?.[0]} update={update} />);
  expect(top.getByRole("checkbox", { name: "A" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(top.getByRole("checkbox", { name: "B" }));
  expect(cellsOf(update.mock.calls[1]?.[0]).map(rightAnswers)).toEqual([["A", "B"], []]);
  view.rerender(
    <RightAnswer field={{ ...ready, options: [literal("B"), literal(" B")] }} update={update} />,
  );
  expect(screen.queryByRole("group", { name: "Right answers" })).toBeNull();
});

it("keeps typed local times and explains unfinished quiz keys beside their controls", () => {
  const when = newQuestion("1", "dateTime");
  const update = vi.fn();
  const view = render(<RightAnswer field={when} update={update} />);
  const key = () => screen.getByLabelText("Right answer") as HTMLInputElement;
  const input = (value: string) => fireEvent.change(key(), { target: { value } });
  input("2027-03-28T01:30");
  view.rerender(<RightAnswer field={update.mock.calls[0]?.[0]} update={update} />);
  expect(key().value).toBe("2027-03-28T01:30");
  expect(key().getAttribute("aria-invalid")).toBe("true");
  input("2027-03-28T02:30");
  expect(update.mock.calls[1]?.[0].right).toEqual(["2027-03-28T01:30:00.000Z"]);
  view.rerender(<RightAnswer field={update.mock.calls[1]?.[0]} update={update} />);
  expect(key().getAttribute("aria-invalid")).toBe("false");
  expect(key().value).toBe("2027-03-28T02:30");
  input("");
  expect(update.mock.calls[2]?.[0].right).toBeUndefined();
  view.rerender(
    <RightAnswer field={{ ...newQuestion("2", "iri"), right: ["https://"] }} update={update} />,
  );
  const message = document.getElementById(key().getAttribute("aria-describedby") as string);
  expect(message?.textContent).toContain("Enter a web address");
});

it("says so when a quiz's right answers can't be read, and offers no marks to change", async () => {
  const { session, pod, form, store } = await withFiles();
  const real = pod.fetch;
  vi.spyOn(pod, "fetch").mockImplementation(async (input, init) =>
    String(input instanceof Request ? input.url : input).includes("/marks/")
      ? new Response(null, { status: 403 })
      : real(input, init),
  );
  const page = show(session);
  await screen.findByText(/^The right answers couldn't be read just now, so no marks/);
  page.unmount();
  at.query = `form=${encodeURIComponent(formParam(form.url, store.formsFolder))}`;
  show(session);
  await screen.findByText(/^The right answers couldn't be read just now, so they can't be changed/);
  expect(screen.queryByText("Not marked: no right answer chosen")).toBeNull();
});

it("lists no more files than anyone would send, however many a stranger sent", async () => {
  const { session } = await withFiles(1, 53);
  show(session);
  const others = (await screen.findByText("Files that the answer doesn't mention")).parentElement;
  expect(within(others as HTMLElement).getAllByRole("button")).toHaveLength(50);
});

it("stops reading a picture that is larger than a form takes", async () => {
  const { store, form, taken } = await withFiles();
  expect((await store.file(taken, form.model, { maxBytes: 1 })).size).toBe(1);
  await expect(store.file(taken, form.model, { maxBytes: 0 })).rejects.toThrow();
});

it("offers to finish a permanent deletion after the storage reconnects", async () => {
  const { session, form, answer, store, access } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("first", "Blue");
  await trashForm({ store, access }, form);
  const real = session.fetch;
  let away = true;
  const fetch: PodSession["fetch"] = async (input, init) =>
    away && init?.method === "DELETE" && String(input).endsWith("/first.ttl")
      ? new Response(null, { status: 503 })
      : real(input, init);
  at.query = "view=trash";
  show({ ...session, fetch });
  fireEvent.click(await screen.findByRole("button", { name: "Delete forever: Tea" }));
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete forever" }));
  await screen.findByText("Couldn't delete all of the form. Try again.");
  away = false;
  const finish = await screen.findByRole("button", { name: "Finish deleting Tea" });
  expect(screen.queryByRole("button", { name: "Restore Tea" })).toBeNull();
  fireEvent.click(finish);
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete forever" }),
  );
  await screen.findByText("Deleted “Tea” for good");
  await screen.findByText("Trash is empty");
});

it("offers the complete link to copy when a form address exceeds the email app limit", async () => {
  const { session, access, store } = await setup();
  const long = await store.create(
    buildForm("https://example.org/long.ttl#form", { label: "Long address" }, [["text", "Name"]]),
    "a".repeat(2000),
  );
  await access.open(long.model.shape, { kind: "anyone" });
  show(session);
  fireEvent.keyDown(await screen.findByRole("button", { name: "More for Long address" }), {
    key: "Enter",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Share" }));
  const input = (await screen.findByLabelText("Link to send people")) as HTMLInputElement;
  expect(input.value).toContain(encodeURIComponent(long.model.shape));
  expect(screen.queryByRole("link", { name: "Email" })).toBeNull();
  expect(screen.getByText(/Copy the link into your email/)).toBeTruthy();
});

it("refreshes the answer tray when the author moves a form to Trash and brings it back", async () => {
  const { session, form, answer, access } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("one", "Autumn");
  show(session);
  await screen.findByText("1 answer");
  const { onAnswers } = await import("../src/apps/forms/lib/seen");
  const refresh = vi.fn();
  const stop = onAnswers(session.webId, refresh);
  try {
    await chooseDelete();
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(refresh).toHaveBeenCalledTimes(1);
    fireEvent.click(undo);
    await screen.findByRole("link", { name: /^Tea$/ });
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});
