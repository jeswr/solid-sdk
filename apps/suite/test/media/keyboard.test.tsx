// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { BackLayerProvider, type OpenBackLayer } from "@jeswr/suite-ui";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useKeyboardRoom } from "../../src/apps/media/components/keyboard-room";
import { AddToListDialog } from "../../src/apps/media/components/list-dialogs";
import { mediaContext, record, within } from "./kit";

/** What Back closes, the last one first. */
const layers: (() => void)[] = [];
const opened: OpenBackLayer = (close) => {
  layers.push(close);
  return () => void layers.splice(layers.indexOf(close), 1);
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  layers.length = 0;
});

it("keeps dialogs in the part of the page that the keyboard leaves in view", () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 844);
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  function Page() {
    useKeyboardRoom();
    return (
      <div className="media-dialog">
        <input />
      </div>
    );
  }
  const { unmount } = render(<Page />);
  const { dataset, style } = document.documentElement;
  const resize = (change: Partial<typeof viewport>) => {
    Object.assign(viewport, change);
    viewport.dispatchEvent(new Event("resize"));
  };
  // The browser's own bar is no keyboard.
  expect(dataset.mediaKeyboard).toBeUndefined();
  screen.getByRole("textbox").focus();
  resize({ height: 450, offsetTop: 12 });
  expect(dataset.mediaKeyboard).toBe("");
  expect(style.getPropertyValue("--media-room")).toBe("450px");
  expect(style.getPropertyValue("--media-room-top")).toBe("12px");
  expect(scrolled).toHaveBeenCalledOnce();
  // Some browsers make the whole page shorter instead.
  resize({ height: 800, offsetTop: 0 });
  expect(dataset.mediaKeyboard).toBeUndefined();
  vi.stubGlobal("innerHeight", 440);
  Object.assign(viewport, { height: 440 });
  window.dispatchEvent(new Event("resize"));
  expect(dataset.mediaKeyboard).toBeUndefined();
  expect(scrolled).toHaveBeenCalledTimes(2);
  vi.stubGlobal("innerHeight", 844);
  resize({ height: 440 });
  resize({ scale: 2 });
  expect(dataset.mediaKeyboard).toBeUndefined();
  resize({ scale: 1 });
  unmount();
  expect(dataset.mediaKeyboard).toBeUndefined();
  expect(style.getPropertyValue("--media-room")).toBe("");
});

// Back, a tap outside and Done threw the name of a new list away.
it("asks before the name of a new list is thrown away", async () => {
  const close = vi.fn();
  const context = mediaContext();
  vi.mocked(context.listActions.create).mockResolvedValue({
    data: { title: "Flight" },
  } as never);
  render(
    <BackLayerProvider value={opened}>
      {within(context, <AddToListDialog chosen={[record()]} onClose={close} />)}
    </BackLayerProvider>,
  );
  const back = () => act(() => layers.at(-1)?.());
  const name = () => screen.getByLabelText<HTMLInputElement>("Name of the new list");
  fireEvent.change(name(), { target: { value: "Flight" } });
  back();
  expect(await screen.findByText("Discard what you entered?")).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(name().value).toBe("Flight");
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(name().value).toBe(""));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(close).toHaveBeenCalledOnce();
});

// The question came back by itself at the next letter, and took the keyboard.
it("asks anew about the next list, once the one it asked about is saved", async () => {
  const context = mediaContext();
  vi.mocked(context.listActions.create).mockResolvedValue({ data: { title: "Flight" } } as never);
  render(within(context, <AddToListDialog chosen={[record()]} onClose={vi.fn()} />));
  const name = () => screen.getByLabelText<HTMLInputElement>("Name of the new list");
  fireEvent.change(name(), { target: { value: "Flight" } });
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByText("Discard what you entered?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(name().value).toBe(""));
  fireEvent.change(name(), { target: { value: "R" } });
  expect(screen.queryByText("Discard what you entered?")).toBeNull();
});

it("keeps a list name through a slow failed creation and doesn't accept edits it would lose", async () => {
  const context = mediaContext();
  const close = vi.fn();
  const first = Promise.withResolvers<never>();
  vi.mocked(context.listActions.create)
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce({
      data: { title: "Evenings" },
    } as never);
  render(within(context, <AddToListDialog chosen={[record()]} onClose={close} />));
  const name = screen.getByLabelText<HTMLInputElement>("Name of the new list");
  fireEvent.change(name, { target: { value: "Evenings" } });
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  expect(name.readOnly).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Done" }).disabled).toBe(true);
  fireEvent.keyDown(document, { key: "Escape" });
  expect(close).not.toHaveBeenCalled();
  await act(async () => first.reject(new Error("Refused")));
  expect(screen.getByRole("alert").textContent).toContain("save");
  expect(name.readOnly).toBe(false);
  expect(name.value).toBe("Evenings");
  fireEvent.click(screen.getByRole("button", { name: "Create" }));
  await waitFor(() => expect(name.value).toBe(""));
  expect(context.listActions.create).toHaveBeenCalledTimes(2);
});
