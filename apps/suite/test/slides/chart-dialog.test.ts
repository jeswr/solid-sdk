// AUTHORED-BY GPT-6.3 Astra

import { imageBlobUrl } from "@jeswr/suite-ui/blob-url";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { leavingNeedsWarning } from "@/shell/lib/leave-warning";
import { chooseFiles } from "@/shell/pickers/pick";
import { ChartDialog } from "../../src/apps/slides/components/chart-dialog";
import { act, click, h, mount } from "../drive-ui-dom";

vi.mock("@/shell/pickers/pick", () => ({ chooseFiles: vi.fn() }));
vi.mock("@jeswr/suite-ui/blob-url", () => ({ imageBlobUrl: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => {
  const box = ({ children }: { children: ReactNode }) => h("div", null, children);
  return {
    ...(await original<typeof import("@jeswr/suite-ui")>()),
    Dialog: box,
    DialogHeader: box,
    DialogTitle: box,
    DialogFooter: box,
    DialogDescription: box,
    DialogContent: ({
      children,
      onPaste,
    }: {
      children: ReactNode;
      onPaste: React.ClipboardEventHandler;
    }) => h("div", { onPaste }, children),
  };
});

const picture = (type = "image/png") => new File(["picture"], "results.png", { type });
async function dialog() {
  const read = vi.fn();
  Object.defineProperty(navigator, "clipboard", { value: { read }, configurable: true });
  vi.mocked(imageBlobUrl).mockResolvedValue("blob:preview");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const onAdd = vi.fn(async (_file: File, _alt: string) => true);
  const onClose = vi.fn();
  const view = await mount(h(ChartDialog, { onAdd, onClose }));
  const { host } = view;
  const form = host.querySelector("form") as HTMLFormElement;
  const find = (label: string) =>
    Array.from(host.querySelectorAll("button")).find(
      (button) => button.textContent === label,
    ) as HTMLButtonElement;
  const paste = (...files: File[]) =>
    act(() =>
      form.dispatchEvent(
        Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
          clipboardData: { files },
        }),
      ),
    );
  const submit = () =>
    act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  const load = () => act(() => host.querySelector("img")?.dispatchEvent(new Event("load")));
  const input = host.querySelector<HTMLInputElement>("[aria-describedby]") as HTMLInputElement;
  return { ...view, onAdd, onClose, read, revoke, find, paste, load, submit, input };
}
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
});
it("checks before closing over a chart or an unfinished description", async () => {
  const { paste, find, input, onClose, unmount } = await dialog();
  expect(leavingNeedsWarning()).toBe(false);
  const describe = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await describe("More visits this month");
  expect(leavingNeedsWarning()).toBe(true);
  await describe("");
  expect(leavingNeedsWarning()).toBe(false);
  await paste(picture());
  expect(leavingNeedsWarning()).toBe(true);
  await click(find("Cancel"));
  expect(onClose).not.toHaveBeenCalled();
  await unmount();
  expect(leavingNeedsWarning()).toBe(false);
});
it("opens the clipboard only on request and offers another way when access is refused", async () => {
  const { read, find, host } = await dialog();
  expect(read).not.toHaveBeenCalled();
  read
    .mockRejectedValueOnce(new Error("declined"))
    .mockResolvedValueOnce([{ types: ["text/plain"] }]);
  await click(find("Paste chart"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("keyboard");
  await click(find("Paste chart"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("as a picture");
  await click(find("Choose picture"));
  expect(chooseFiles).toHaveBeenCalledWith(host.querySelector("[type=file]"), {
    maxBytes: 10485760,
  });
  expect(find("Add chart").disabled).toBe(true);
});
it("accepts only the picture that was last chosen and opened", async () => {
  const { read, find, load, paste, submit, host, onAdd, revoke } = await dialog();
  read.mockResolvedValueOnce([{ types: ["image/png"], getType: () => picture() }]);
  await click(find("Paste chart"));
  expect(find("Add chart").disabled).toBe(true);
  await load();
  expect(find("Add chart").disabled).toBe(false);
  await paste(picture("image/svg+xml"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("PNG");
  expect(find("Add chart").disabled).toBe(true);
  expect(revoke).toHaveBeenCalledWith("blob:preview");
  await submit();
  expect(onAdd).not.toHaveBeenCalled();
});
it("keeps a chart and its description available to retry until the upload succeeds", async () => {
  const { paste, load, submit, onAdd, onClose, input, unmount, revoke, host } = await dialog();
  const file = picture();
  await paste(file);
  await load();
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "  A steady rise  ",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  onAdd.mockRejectedValueOnce({ status: 403 });
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("permission");
  expect(input.value).toBe("  A steady rise  ");
  onAdd.mockResolvedValueOnce(false);
  await submit();
  expect(onClose).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("try again");
  expect(input.value).toBe("  A steady rise  ");
  await submit();
  expect(onAdd).toHaveBeenLastCalledWith(file, "A steady rise");
  expect(onClose).toHaveBeenCalledOnce();
  await unmount();
  expect(revoke).toHaveBeenCalledWith("blob:preview");
});
it("releases late previews after leaving and keeps the description on a corrupt file", async () => {
  const { paste, host, revoke, unmount } = await dialog();
  vi.mocked(imageBlobUrl).mockRejectedValueOnce(new Error("invalid"));
  await paste(picture());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("can be opened");
  const next = Promise.withResolvers<string>();
  vi.mocked(imageBlobUrl).mockReturnValueOnce(next.promise);
  await paste(picture());
  await unmount();
  next.resolve("blob:late");
  await next.promise;
  expect(revoke).toHaveBeenCalledWith("blob:late");
});
