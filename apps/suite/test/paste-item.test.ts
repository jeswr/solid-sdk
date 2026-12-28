// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Editor, type JSONContent } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import { linkPastedItems } from "@/components/paste-item";
import type { PodSession } from "@/lib/session/pod-session";
import { editorExtensions } from "../src/apps/docs/editor/extensions";

HTMLElement.prototype.scrollIntoView = vi.fn();
Object.defineProperty(Range.prototype, "getClientRects", { value: () => [new DOMRect()] });
Object.defineProperty(Range.prototype, "getBoundingClientRect", { value: () => new DOMRect() });

const POD = "https://alice.example/";
const ADDRESS = `${POD}docs/plan.ttl`;
let editor: Editor;
let gate: PromiseWithResolvers<Response>;
beforeEach(() => {
  vi.stubGlobal("ClipboardEvent", Event);
  gate = Promise.withResolvers();
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({ element, extensions: editorExtensions(new Doc(), vi.fn()) });
  editor.commands.setContent("<p>See</p>");
  editor.commands.insertContentAt(4, " ");
  editor.commands.setTextSelection(5);
  linkPastedItems(editor, {
    storageUrl: POD,
    webId: `${POD}#me`,
    fetch: () => gate.promise,
  } as unknown as PodSession);
});
afterEach(() => {
  editor.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function paste(text: string) {
  const event = new Event("paste") as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", {
    value: { files: [], getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  editor.view.pasteText(text, event);
}
const answer = (response: Response) => gate.resolve(response);
const titled = () =>
  new Response('<#it> <http://purl.org/dc/terms/title> "Launch plan" .', {
    headers: { "content-type": "text/turtle" },
  });
const line = () => (editor.getJSON().content?.[0]?.content ?? []) as JSONContent[];
const settled = () => new Promise((resolve) => setTimeout(resolve, 60));

it("puts the address in at once, then the item's link, which one undo takes back", async () => {
  paste(ADDRESS);
  expect(editor.getText().trim()).toBe(`See ${ADDRESS}`);
  editor.commands.insertContent(" today");
  answer(titled());
  await vi.waitFor(() => expect(line()[1]?.type).toBe("chip"));
  expect(line()[1]?.attrs).toMatchObject({ iri: `${ADDRESS}#it`, label: "Launch plan" });
  expect(line()[2]?.text).toBe(" today");
  editor.commands.undo();
  expect(editor.getText().trim()).toBe(`See ${ADDRESS} today`);
  expect(line().some((part) => part.type === "chip")).toBe(false);
});

it("follows the address when words arrive before it", async () => {
  paste(ADDRESS);
  editor.commands.insertContentAt(1, "Do ");
  answer(titled());
  await vi.waitFor(() => expect(line()[1]?.type).toBe("chip"));
  expect(line()[0]?.text).toBe("Do See ");
});

it.each([
  ["the item isn't there", () => answer(new Response(null, { status: 404 }))],
  [
    "the address was changed meanwhile",
    () => {
      editor.commands.insertContentAt(8, "x");
      answer(titled());
    },
  ],
  [
    "the paste was undone meanwhile",
    () => {
      editor.commands.undo();
      answer(titled());
    },
  ],
])("leaves the text as it is when %s", async (_, then) => {
  paste(ADDRESS);
  then();
  const text = editor.getText();
  await settled();
  expect(editor.getText()).toBe(text);
  expect(line().some((part) => part.type === "chip")).toBe(false);
});

it("links selected words to the address, and keeps it as text in code", async () => {
  answer(titled());
  editor.commands.setTextSelection({ from: 1, to: 4 });
  paste(ADDRESS);
  await settled();
  expect(line()[0]).toMatchObject({ text: "See", marks: [{ type: "link" }] });
  editor.commands.setContent("<pre><code>x</code></pre>");
  editor.commands.setTextSelection(2);
  paste(ADDRESS);
  await settled();
  expect(editor.getText()).toContain(ADDRESS);
  expect(editor.getJSON().content?.[0]?.type).toBe("codeBlock");
});
