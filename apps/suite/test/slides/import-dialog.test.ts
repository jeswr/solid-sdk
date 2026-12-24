// AUTHORED-BY Claude Opus 5.6
import "../drive-ui-dom";
import { expect, it, vi } from "vitest";
import { ImportDialog } from "../../src/apps/slides/components/import-dialog";
import type { ImportedPresentation } from "../../src/apps/slides/lib/import/import-pptx";
import { SlidesContext } from "../../src/apps/slides/state/slides-context";
import { act, h, mount } from "../drive-ui-dom";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  importPptx: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("../../src/apps/slides/lib/import/import-pptx", () => ({ importPptx: mocks.importPptx }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));

const url = "https://pod.example/slides/plan.ttl";
async function importing() {
  let settle = { done: (_: ImportedPresentation) => {}, fail: (_: Error) => {} };
  mocks.importPptx.mockReturnValueOnce(
    new Promise<ImportedPresentation>((done, fail) => {
      settle = { done, fail };
    }),
  );
  const snapshot = {};
  const store = { subscribe: () => () => {}, getSnapshot: () => snapshot, adopt: vi.fn() };
  const onOpen = vi.fn();
  const view = await mount(
    h(
      SlidesContext,
      { value: { store, repository: {} } as never },
      h(ImportDialog, { onOpen, onClose: vi.fn() }),
    ),
  );
  const input = document.querySelector<HTMLInputElement>("input[type='file']") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [new File(["x"], "Plan.pptx")] });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  const start = [...document.querySelectorAll("button")].find((b) => b.textContent === "Import");
  await act(() => start?.click());
  await vi.waitFor(() => expect(mocks.importPptx).toHaveBeenCalled());
  return { settle, store, onOpen, view };
}

// The import went on after the person left, and then took them back to Slides.
it("tells someone who has left that the import is done, and leaves them where they are", async () => {
  const { settle, store, onOpen, view } = await importing();
  await view.unmount();
  settle.done({
    item: { url, deck: { name: "Plan" } },
    skipped: new Map([["table", [2]]]),
  } as unknown as ImportedPresentation);
  await vi.waitFor(() => expect(mocks.toast.success).toHaveBeenCalled());
  expect(store.adopt).toHaveBeenCalled();
  expect(onOpen).not.toHaveBeenCalled();
  const [message, options] = mocks.toast.success.mock.lastCall as [
    string,
    { description: string; action: { onClick(): void } },
  ];
  expect(message).toBe("Imported “Plan”");
  expect(options.description).toBe("Left out: 1 table, on slide 2.");
  options.action.onClick();
  expect(mocks.push).toHaveBeenCalledWith(`/slides?${new URLSearchParams({ deck: url })}`);
});

it("opens the presentation when the person has waited, and says there when it fails", async () => {
  const waited = await importing();
  await act(async () =>
    waited.settle.done({
      item: { url, deck: { name: "Plan" } },
      skipped: new Map(),
    } as unknown as ImportedPresentation),
  );
  await vi.waitFor(() => expect(waited.onOpen).toHaveBeenCalledWith(url));
  await waited.view.unmount();
  mocks.importPptx.mockReset();
  const failed = await importing();
  await act(async () => failed.settle.fail(new Error("offline")));
  await vi.waitFor(() =>
    expect(document.querySelector("[role='alert']")?.textContent).toContain("couldn't be imported"),
  );
  await failed.view.unmount();
  expect(mocks.toast.error).not.toHaveBeenCalled();
});
