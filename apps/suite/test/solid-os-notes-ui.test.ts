// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { DataFactory, Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import type { SolidOsFile } from "../src/lib/solid-os/graph";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  store: { find: vi.fn(), open: vi.fn(), create: vi.fn(), save: vi.fn() },
  context: {
    prefs: { view: "grid" },
    updatePrefs: vi.fn(),
    session: { webId: "https://pod.example/profile/card#me", storageUrl: "https://pod.example/" },
  },
}));
vi.mock("../src/lib/solid-os/workspace", () => ({ openWorkspace: mocks.workspace }));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("../src/components/templates/template-picker", () => ({ TemplatePicker: () => null }));
const { NotesListMenu } = await import("../src/apps/notes/components/notes-list-menu");
const { readPad, buildPad, NOTEPAD } = await import("../src/apps/notes/lib/solid-os-pad");
const { Fields, DC } = await import("../src/lib/solid-os/graph");

const url = "https://pod.example/count/index.ttl";
const id = `${url}#this`;
const other = "https://other.example/card#me";
const file: SolidOsFile = {
  url,
  id,
  etag: '"v1"',
  dataset: buildPad(id, "Dawn", ["Avocet", "Heron"], other),
};
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find(
    (item) => item.getAttribute("aria-label") === name || item.textContent?.trim() === name,
  ) as HTMLButtonElement;
const body = () => document.body.textContent;
const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`) as HTMLInputElement;
async function fill(label: string, value: string) {
  const input = field(label);
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.prefs.view = "grid";
  mocks.workspace.mockResolvedValue(mocks.store);
  mocks.store.find.mockResolvedValue([file]);
  mocks.store.open.mockResolvedValue(file);
  mocks.store.create.mockImplementation(async (_kind, build) => ({
    file: { ...file, dataset: build(id) },
    registered: true,
  }));
});
async function start() {
  const ui = await mount(h(NotesListMenu));
  await key(button("More list options"), "ArrowDown");
  expect(button("SolidOS notepads…")).toBeDefined();
  await click(button("SolidOS notepads…"));
  return ui;
}

it("opens a fresh copy in Notes and saves each line under its own author's name", async () => {
  await start();
  expect(mocks.store.find).toHaveBeenCalledWith(expect.objectContaining({ type: NOTEPAD }));
  await click(button("Dawn"));
  expect(mocks.store.open).toHaveBeenCalledWith(expect.anything(), id);
  expect(field("Line 2").value).toBe("Heron");
  expect(body()).toContain(other);
  expect(field("File address").value).toBe(id);
  await fill("Title", "Morning");
  await fill("Line 2", "Grey heron");
  await click(button("Add line"));
  await fill("Line 3", "Reed bunting");
  await click(button("Save"));
  const [original, dataset] = mocks.store.save.mock.calls[0] as [SolidOsFile, Store];
  expect(original).toBe(file);
  const saved = readPad({ ...file, dataset });
  expect(saved.title).toBe("Morning");
  expect(saved.lines.map((line) => [line.text, line.author])).toEqual([
    ["Avocet", other],
    ["Grey heron", other],
    ["Reed bunting", mocks.context.session.webId],
  ]);
  expect(body()).toContain("Saved");
  await click(button("Done"));
  expect(field("File address")).toBeNull();
});

it("opens a pasted folder, identifies an unattributed line and keeps changes after a conflict", async () => {
  mocks.store.find.mockResolvedValue([]);
  const dataset = new Store([...file.dataset]);
  const first = readPad(file).lines[0];
  new Fields(first?.id as string, dataset, DataFactory).values(`${DC}author`).clear();
  mocks.store.open
    .mockRejectedValueOnce(new Error("Not on this pod"))
    .mockResolvedValue({ ...file, dataset });
  await start();
  await fill("Address on this pod", url);
  await click(button("Open"));
  expect(body()).toContain("Check the address");
  await click(button("Open"));
  expect(mocks.store.open).toHaveBeenCalledWith(expect.anything(), url);
  expect(body()).toContain("Unknown author");
  await fill("Line 1", "Avocets");
  mocks.store.save.mockRejectedValueOnce(new Error("Changed"));
  await click(button("Save"));
  expect(body()).toContain("Check the file");
  expect(field("Line 1").value).toBe("Avocets");
  await click(button("Cancel"));
  await click(button("Keep editing"));
  await click(button("Cancel"));
  await click(button("Discard"));
  expect(field("Line 1")).toBeNull();
});

it.each([
  true,
  false,
])("creates a private notepad and reports whether it was indexed (%s)", async (registered) => {
  await start();
  await click(button("New notepad"));
  expect(body()).toContain("private");
  await fill("Title", "Dusk");
  await fill("Line 1", "Curlew");
  const pending = deferred<void>();
  let created: SolidOsFile | undefined;
  mocks.store.create.mockImplementation(async (_kind, build) => {
    created = { ...file, dataset: build(id) };
    await pending.promise;
    return { file: created, registered };
  });
  await click(button("Save"));
  await key(field("Title"), "Escape");
  expect(field("Title").disabled || field("Title").matches(":disabled")).toBe(true);
  expect(readPad(created as SolidOsFile)).toMatchObject({
    title: "Dusk",
    lines: [{ text: "Curlew", author: mocks.context.session.webId }],
  });
  await act(() => pending.resolve());
  expect(field("File address").value).toBe(id);
  expect(body()?.includes("private index")).toBe(!registered);
  await click(button("Close"));
  expect(field("File address")).toBeNull();
});

it("keeps a valid item beside a broken one, and closes an untouched notepad without asking", async () => {
  mocks.store.find.mockResolvedValue([{ ...file, dataset: new Store() }, file]);
  await start();
  await click(button("Dawn"));
  await click(button("Cancel"));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("can close while looking and can retry after a failed connection", async () => {
  const pending = deferred<SolidOsFile[]>();
  mocks.store.find.mockReturnValueOnce(pending.promise).mockRejectedValueOnce(new Error());
  const ui = await start();
  await click(button("Close"));
  await act(() => pending.resolve([file]));
  await ui.unmount();
  await start();
  expect(body()).toContain("Couldn’t open");
  await click(button("Try again"));
  expect(button("Dawn")).toBeDefined();
});

it("leaves existing list actions independent and only reads SolidOS files on request", async () => {
  const props = { onSelect: vi.fn(), onNewestFirst: vi.fn() };
  const ui = await mount(h(NotesListMenu, props));
  mocks.context.updatePrefs.mockImplementation((change) => {
    mocks.context.prefs = change(mocks.context.prefs);
  });
  await click(button("List view"));
  await ui.render(h(NotesListMenu, props));
  await click(button("Grid view"));
  expect(mocks.context.prefs.view).toBe("grid");
  await key(button("More list options"), "ArrowDown");
  await click(button("New from template…"));
  expect(mocks.workspace).not.toHaveBeenCalled();
});
