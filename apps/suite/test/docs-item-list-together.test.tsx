// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// The list that "@" and "Link to an item" open, while somebody else writes in the same document.
import type { ChipRef } from "@jeswr/suite-sdk/chips";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import {
  act,
  cleanup,
  render,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { editorExtensions } from "../src/apps/docs/editor/extensions";
import { ChipEditorTools, pickItem } from "../src/components/chip-editor";
import { linkPastedItems } from "../src/components/paste-item";
import type { PodSession } from "../src/lib/session/pod-session";

const list = vi.hoisted(() => ({ choose: undefined as ((ref: ChipRef) => void) | undefined }));
vi.mock("@jeswr/suite-ui/chips", async (original) => {
  const { useEffect, useState } = await import("react");
  const actual = await original<typeof import("@jeswr/suite-ui/chips")>();
  type Props = Parameters<typeof actual.ChipEditorTools>[0];
  type Range = Parameters<NonNullable<Props["editor"]>["insert"]>[0];
  return {
    ...actual,
    ChipEditorTools: ({ editor }: Props) => {
      const [range, setRange] = useState<Range | null>(null);
      useEffect(
        () => editor?.subscribe(() => setRange((open) => open ?? editor.query())),
        [editor],
      );
      list.choose = range && editor ? (ref) => editor.insert(range, ref) : undefined;
      return null;
    },
  };
});
HTMLElement.prototype.scrollIntoView = vi.fn();
Object.defineProperty(Range.prototype, "getClientRects", { value: () => [new DOMRect()] });
Object.defineProperty(Range.prototype, "getBoundingClientRect", { value: () => new DOMRect() });

const bob: ChipRef = { iri: "https://bob.example/plan.ttl", kind: "doc", label: "Plan" };
const editors: Editor[] = [];
const open = (doc: Doc) => {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: editorExtensions(doc, async () => new Response(null, { status: 404 })),
  });
  editors.push(editor);
  return editor;
};
let editor: Editor;
let other: Editor;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ClipboardEvent", Event);
  const mine = new Doc();
  const theirs = new Doc();
  editor = open(mine);
  editor.commands.setContent("<p>First</p><p>Ask today</p>");
  applyUpdate(theirs, encodeStateAsUpdate(mine));
  other = open(theirs);
  theirs.on("update", (update: Uint8Array) => applyUpdate(mine, update, "remote"));
  const session = {
    storageUrl: "https://pod.example/",
    fetch: vi.fn(),
  } as unknown as PodSession;
  render(<ChipEditorTools editor={editor} session={session} linkPasted={linkPastedItems} />);
  // The editor's binding settles a moment after it opens.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
});
afterEach(() => {
  cleanup();
  for (const each of editors.splice(0)) each.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
const text = (from = editor) =>
  from.state.doc.textBetween(0, from.state.doc.content.size, "|", (leaf) => `[${leaf.type.name}]`);
const choose = () => act(async () => list.choose?.(bob));

it("puts the item where the @ is, whatever arrived before it meanwhile", async () => {
  await act(async () => {
    editor.view.focus();
    editor.commands.setTextSelection(12);
    editor.commands.insertContent("@");
  });
  expect(list.choose).toBeTypeOf("function");
  await act(async () => {
    other.commands.insertContentAt(1, "Hello! ");
  });
  expect(text()).toBe("Hello! First|Ask @today");
  await choose();
  expect(text()).toBe("Hello! First|Ask [chip] today");
});

it("replaces nothing when the words before the cursor aren't what the list was opened for", async () => {
  await act(async () => {
    editor.view.focus();
    editor.commands.setTextSelection(12);
    editor.commands.insertContent("@");
  });
  await act(async () => {
    editor.commands.setTextSelection(4);
  });
  await choose();
  expect(text()).toBe("Fir[chip] st|Ask @today");
});

it("links selected words to the item instead of replacing them", async () => {
  await act(async () => {
    editor.view.focus();
    editor.commands.setTextSelection({ from: 1, to: 6 });
    pickItem(editor);
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
  await choose();
  expect(text()).toBe("First|Ask today");
  expect(editor.getHTML()).toContain(`href="${bob.iri}"`);
});
