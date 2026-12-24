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
import { openForms } from "../src/apps/forms/lib/data/open-store";
import * as storeModule from "../src/apps/forms/lib/data/store";
import { answersFolder, formParam } from "../src/apps/forms/lib/form-url";
import { asked, type FormModel } from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";
import type { PodSession } from "../src/lib/session/pod-session";
import { BOB, createWacPod } from "./forms-pod";

const at = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(at.query),
  useRouter: () => ({ push: vi.fn() }),
}));
const named = vi.hoisted(() => vi.fn());
vi.mock("@/lib/profile/use-display-names", () => ({
  useDisplayNames: (ids: string[]) => {
    named(ids);
    return () => "Bob Meadow";
  },
}));
beforeEach(() => {
  at.query = "";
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
      `${url}#it`,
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

it("deletes a form nobody answered at once, and Undo brings it back open", async () => {
  const { session, access, form, pod } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  show(session);
  await screen.findByText("0 answers");
  await chooseDelete();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByText("Deleted “Tea”")).toBeTruthy();
  await screen.findByRole("link", { name: "Tea" });
  await screen.findByText("Open to anyone");
  expect(pod.has(form.url)).toBe(true);
  expect(await access.read(form.model.shape)).toMatchObject({ status: "open" });
});

it("asks before deleting a form with answers, and says what is lost", async () => {
  const { session, access, form, pod, answer } = await setup();
  await access.open(form.model.shape, { kind: "anyone" });
  await answer("a", "Robin");
  show(session);
  await screen.findByText("1 answer");
  await chooseDelete();
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog.textContent).toContain("its 1 answer are deleted");
  expect(pod.has(form.url)).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete form" }));
  await screen.findByText("Deleted “Tea”");
  expect(pod.has(form.url)).toBe(false);
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

it("says that a new form is not open yet", async () => {
  const { session } = await setup();
  show(session);
  await screen.findByText("Not open yet");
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
  // Nothing an answer names is asked for anything until a name is to be shown.
  expect(named).not.toHaveBeenCalled();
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
