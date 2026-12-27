// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { TooltipProvider } from "@jeswr/suite-ui";
import { NodeSelection } from "@tiptap/pm/state";
import { Editor, EditorContent } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FindBar } from "../src/apps/docs/components/find-bar";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { suiteChipExtension } from "../src/components/chip-editor";
import { ChipText } from "../src/components/chips";
import { SessionContext } from "../src/lib/session/shell-pod-session";

const chip = (label: string) =>
  `<a data-chip data-chip-kind="doc" data-chip-label="${label}" href="https://pod.example/${label.length}">${label}</a>`;
const editors: Editor[] = [];
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(window.Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  });
  Object.defineProperty(window.Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const editor of editors.splice(0)) editor.destroy();
});
function open(content: string, find = false) {
  const editor = new Editor({
    extensions: baseExtensions(vi.fn()).map((extension) =>
      extension.name === "chip" ? suiteChipExtension() : extension,
    ),
    content,
  });
  editors.push(editor);
  render(
    <TooltipProvider>
      {find && <FindBar editor={editor} close={vi.fn()} />}
      <EditorContent editor={editor} />
    </TooltipProvider>,
  );
  return editor;
}
const press = (editor: Editor, key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => void editor.view.dom.dispatchEvent(event));
  return event.defaultPrevented;
};
const card = () => screen.queryByRole("link", { name: "Open Launch plan" });

it("selects a linked item on a click while editing, and opens it while reading", async () => {
  const editor = open(`<p>See ${chip("Launch plan")} now</p>`);
  const link = await screen.findByRole("link", { name: "Launch plan" });
  expect(fireEvent.click(link, { detail: 1 })).toBe(false);
  const { selection } = editor.state;
  expect(selection instanceof NodeSelection && selection.node.attrs.label).toBe("Launch plan");
  expect(document.activeElement).toBe(editor.view.dom);
  await waitFor(() => expect(card()).toBeTruthy());
  act(() => void editor.commands.setTextSelection(1));
  await waitFor(() => expect(card()).toBeNull());
  // Docs and Notes turn editing off without redrawing the text.
  editor.setEditable(false, false);
  expect(fireEvent.click(link, { detail: 1 })).toBe(true);
  expect(editor.state.selection.empty).toBe(true);
});

it("shows the card of an item selected with the keyboard, and deletes it with Backspace", async () => {
  const editor = open(`<p>See ${chip("Launch plan")} now</p>`);
  await screen.findByRole("link", { name: "Launch plan" });
  // The browser may turn the selected item into a selection of the text around it.
  act(() => void editor.commands.setTextSelection({ from: 5, to: 6 }));
  expect(screen.getByRole("link", { name: "Launch plan" }).hasAttribute("data-selected")).toBe(
    true,
  );
  expect(press(editor, "Enter")).toBe(true);
  await waitFor(() => expect(document.activeElement).toBe(card()));
  fireEvent.keyDown(card() as Element, { key: "Escape" });
  await waitFor(() => expect(card()).toBeNull());
  expect(document.activeElement).toBe(editor.view.dom);
  expect(editor.state.selection.from).toBe(5);
  expect(press(editor, "Backspace")).toBe(true);
  expect(editor.getText()).toBe("See  now");
  // Enter keeps its usual meaning everywhere else.
  press(editor, "Enter");
  expect(editor.state.doc.childCount).toBe(2);
});

it("counts linked items in Find, and says that Replace leaves them", async () => {
  const editor = open(`<p>launch ${chip("Launch plan")} and launch</p>`, true);
  const status = () => document.querySelector(".docs-find-count")?.textContent;
  fireEvent.change(screen.getByLabelText("Find"), { target: { value: "launch" } });
  await waitFor(() => expect(status()).toBe("1 of 3"));
  expect(screen.getByText("Linked items won't be replaced.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next match" }));
  await waitFor(() => expect(status()).toBe("2 of 3"));
  expect(document.querySelector(".docs-find-active")?.textContent).toBe("Launch plan");
  fireEvent.change(screen.getByLabelText("Replace"), { target: { value: "start" } });
  // On a linked item, Replace goes on to the next words without changing anything.
  fireEvent.click(screen.getByRole("button", { name: "Replace" }));
  await waitFor(() => expect(status()).toBe("3 of 3"));
  expect(editor.getText()).toBe("launch Launch plan and launch");
  fireEvent.click(screen.getByRole("button", { name: "Replace all" }));
  await waitFor(() => expect(status()).toBe("Replaced 2"));
  expect(editor.getText()).toBe("start Launch plan and start");
  fireEvent.click(screen.getByRole("button", { name: "Next match" }));
  await waitFor(() => expect(status()).toBe("1 of 1"));
  fireEvent.click(screen.getByRole("button", { name: "Replace all" }));
  expect(status()).toBe("1 of 1");
  expect(editor.getText()).toBe("start Launch plan and start");
});

it("names each checkbox with the words and linked items beside it", () => {
  const item = (words: string) =>
    `<li data-type="taskItem" data-checked="false"><p>${words}</p></li>`;
  open(
    `<ul data-type="taskList">${item(chip("Fix the labels"))}${item(`Finish the slides for<br>${chip("Harbour Map")}`)}${item("")}</ul>`,
  );
  expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"))).toEqual([
    "Fix the labels",
    "Finish the slides for Harbour Map",
    "Empty checklist item",
  ]);
});

it("says You for a linked item of the signed-in person", async () => {
  const webId = "https://alice.example/profile/card#me";
  const session = {
    webId,
    storageUrl: "https://alice.example/",
    fetch: async () =>
      new Response(`<> <http://purl.org/dc/terms/creator> <${webId}> .`, {
        headers: { "content-type": "text/turtle" },
      }),
  };
  render(
    <SessionContext value={{ status: "ready", session } as never}>
      <ChipText text={'@[Plan](https://alice.example/plan.ttl "chip:doc")'} />
    </SessionContext>,
  );
  fireEvent.focus(screen.getByRole("link", { name: "Plan" }));
  expect(await screen.findByText("Owner: You")).toBeTruthy();
  expect(screen.getByText("Document")).toBeTruthy();
});
