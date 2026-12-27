// AUTHORED-BY GPT-6.3 Astra
import "./drive-ui-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { asked } from "../src/apps/forms/lib/questions";
import { buildForm } from "../src/apps/forms/lib/templates";
import { FormAnswersDialog } from "../src/apps/sheets/components/form-answers-dialog";
import type { SheetEngine, Snapshot } from "../src/apps/sheets/lib/contract";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

const openForms = vi.hoisted(() => vi.fn());
vi.mock("../src/apps/forms/lib/data/open-store", () => ({ openForms }));
const root = "https://pod.example/";
const session = { mode: "demo", webId: `${root}me`, storageUrl: root } as PodSession;
const formsFolder = `${root}forms/`;
const file = "orders.ttl";
const url = formsFolder + file;
const model = buildForm(`${url}#form`, { label: "Orders" }, [["text", "Reference"]]);
const page = {
  page: 0,
  pages: 1,
  total: 1,
  unreadable: [],
  answers: [{ urls: ["a"], values: { [asked(model)[0]?.key as string]: "=9/0" } }],
};
const read = vi.fn(async () => ({ model }));
const answers = vi.fn(async () => page);
const list = vi.fn(async () => ({ forms: [{ model, url }], skipped: [] }));
const store = { formsFolder, list, read, answers };
beforeEach(() => {
  vi.clearAllMocks();
  openForms.mockResolvedValue({ store });
});

const button = (label: string) => {
  const match = [...document.querySelectorAll("button")].find(
    (el) => el.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing button ${label}`);
  return match;
};
async function preview(initialFile: string | undefined = file) {
  let data: Snapshot = { sheets: {} };
  const add = vi.fn((source: Snapshot) => {
    data = source;
    return { status: "imported", sheets: 1 };
  });
  const pick = vi.fn();
  const engine = {
    commitEdit: vi.fn(),
    focus: vi.fn(),
    selectCell: pick,
    importSheets: add,
    peek: () => data,
    activeSheet: () => ({ id: "s", name: "Current" }),
  } as unknown as SheetEngine;
  const close = vi.fn();
  const element = (blocked = false) =>
    h(FormAnswersDialog, { session, engine, blocked, initialFile, close });
  const view = await mount(element());
  return {
    add,
    pick,
    close,
    view,
    element,
    engine,
    replace: (next: Snapshot) => {
      data = next;
    },
  };
}
it("previews first, adds a fresh tab on request and recognises a match", async () => {
  const f = await preview();
  expect(document.body.textContent).toContain("Orders");
  expect(document.body.textContent).toContain("1 answer");
  const review = document.querySelector<HTMLAnchorElement>(".sht-form-answers a");
  expect(review?.getAttribute("href")).toBe("/forms?form=orders.ttl&view=answers");
  expect(review?.target).toBe("_blank");
  expect(review?.rel).toContain("noopener");
  expect(review?.getAttribute("aria-label")).toContain("new tab");
  expect(f.add).not.toHaveBeenCalled();
  await click(button("Add sheet"));
  expect(f.add).toHaveBeenCalledOnce();
  expect(f.close).toHaveBeenCalledOnce();
  const snapshot = f.add.mock.calls[0]?.[0];
  expect(JSON.stringify(snapshot)).toContain("=9/0");
  await f.view.unmount();
  await mount(f.element());
  expect(document.body.textContent).toContain("up to date");
  await click(button("Show sheet"));
  expect(f.add).toHaveBeenCalledOnce();
  expect(f.pick).toHaveBeenCalledWith({ sheetId: "sheet1", cell: "A1", deleted: false });
});
it("requires a choice in a book with no linked form and stops when access changes", async () => {
  const f = await preview("");
  expect(answers).not.toHaveBeenCalled();
  const select = document.querySelector("select") as HTMLSelectElement;
  await act(() => {
    select.value = file;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(document.body.textContent).toContain("1 answer");
  await f.view.render(f.element(true));
  expect(button("Add sheet").disabled).toBe(true);
  expect(f.add).not.toHaveBeenCalled();
});
it("shows a retry after refused access and never imports on a late reply", async () => {
  read.mockRejectedValueOnce(new Error("403"));
  const f = await preview();
  expect(read).toHaveBeenCalledOnce();
  let release: () => void = () => {};
  answers.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return page;
  });
  await click(button("Try again"));
  expect(read).toHaveBeenCalledTimes(2);
  await f.view.unmount();
  await act(() => release());
  expect(f.add).not.toHaveBeenCalled();
});

it("distinguishes forms with the same title and keeps focus on the current step", async () => {
  list.mockResolvedValueOnce({
    forms: [
      { model, url },
      {
        model: { ...model, shape: `${formsFolder}other.ttl#form` },
        url: `${formsFolder}other.ttl`,
      },
    ],
    skipped: [],
  });
  await preview("");
  const select = document.querySelector("select") as HTMLSelectElement;
  expect(document.activeElement === select).toBe(true);
  const labels = [...select.options].map(({ label }) => label);
  expect(new Set(labels).size).toBe(3);
  expect(labels.join(" ")).toContain(file);
  await act(() => {
    select.value = file;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(document.activeElement?.classList.contains("sht-form-summary")).toBe(true);
  expect(document.activeElement?.textContent).toContain("Orders");
  await click(button("Choose another form"));
  expect(document.activeElement?.tagName).toBe("SELECT");
});

it("reports an empty form and explains how to get answers", async () => {
  answers.mockResolvedValueOnce({ ...page, total: 0, answers: [] });
  const f = await preview();
  expect(document.body.textContent).toContain("There are no answers yet");
  expect(document.body.textContent).not.toContain("Add sheet");
  await click(button("Choose another form"));
  expect(f.add).not.toHaveBeenCalled();
});

it("asks again if the matching sheet changes while the preview is open", async () => {
  const f = await preview();
  await click(button("Add sheet"));
  await f.view.unmount();
  await mount(f.element());
  f.replace({ sheets: {} });
  await click(button("Show sheet"));
  expect(f.add).toHaveBeenCalledOnce();
  expect(f.pick).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("The sheet has changed");
  await click(button("Add sheet"));
  expect(f.add).toHaveBeenCalledTimes(2);
});

it("keeps the preview after a refused import so it can be tried again", async () => {
  const f = await preview();
  f.add.mockReturnValueOnce({ status: "blocked", reason: "too-many-sheets" } as never);
  await click(button("Add sheet"));
  expect(f.close).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("isn’t room");
  f.add.mockReturnValueOnce({ status: "blocked", reason: "read-only" } as never);
  await click(button("Add sheet"));
  expect(f.close).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("permission to edit");
  await click(button("Add sheet"));
  expect(f.close).toHaveBeenCalledOnce();
});
