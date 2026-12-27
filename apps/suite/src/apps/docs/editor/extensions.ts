// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex

import { createChipExtension } from "@jeswr/suite-sdk/chips/tiptap";
import Collaboration from "@tiptap/extension-collaboration";
import Highlight from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { CharacterCount, Placeholder } from "@tiptap/extensions";
import { DOMSerializer } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import {
  type Attribute,
  Extension,
  type Mark,
  type MarkViewRenderer,
  type Node,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import type { Doc } from "yjs";
import { codeWhitespaceTextblocks, compatibleCodeExtensions } from "../lib/editor/code-mark";
import { CommentDecorations, CommentMark } from "../lib/editor/comment-decorations";
import { normaliseDestination, normaliseImageDestination } from "../lib/editor/destination";
import {
  footnoteId,
  footnotesFromHtml,
  noteExtensions,
  takeFootnotes,
} from "../lib/editor/footnotes";
import { normaliseHtmlLists } from "../lib/editor/html-lists";
import { itemName } from "../lib/editor/item-name";
import { editorShortcut, validLink } from "../lib/editor/logic";
import { insertPagePart, withPageParts } from "../lib/editor/page-parts";
import { parseDocumentHtml } from "../lib/editor/parse-html";
import { normalisePastedHtml } from "../lib/editor/paste-html";
import { Suggestions } from "../lib/editor/suggestions";
import { normaliseTableSpan } from "../lib/editor/table-spans";
import { Autoformat } from "./autoformat";
import { caretKeys } from "./caret-keys";
import { CursorLayer } from "./cursors";
import type { ImageConsent } from "./document-fetch";
import { FindDecorations } from "./find-plugin";
import { Footnotes, footnoteStorage } from "./footnotes";
import { clearFormatting, indentDocument, stepFontSize } from "./formatting";
import { lastParagraph } from "./last-paragraph";
import { protectiveLinkRel } from "./link-rel";
import { privateImage } from "./private-image";
import { SuggestionDelete, SuggestionInsert } from "./suggestion-marks";
import { textStyleExtensions } from "./text-style";

const SafeStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) =>
      extension.name === "trailingNode"
        ? extension.extend({ addProseMirrorPlugins: () => [lastParagraph()] })
        : extension.name === "orderedList"
          ? extension.extend({
              addAttributes(this: { parent: () => Record<string, Attribute> }) {
                const attrs = this.parent();
                return {
                  ...attrs,
                  type: {
                    ...attrs.type,
                    // HTML's type selector is case insensitive. A data attribute
                    // lets CSS distinguish a/A and i/I across browser engines.
                    renderHTML: (attributes: Record<string, unknown>) => ({
                      type: attributes.type,
                      "data-list-type": attributes.type,
                    }),
                  },
                };
              },
            })
          : extension.name === "horizontalRule"
            ? withPageParts(extension as Node)
            : extension.name === "codeBlock"
              ? extension.extend({ marks: "suggestionInsert suggestionDelete" })
              : extension.name === "link"
                ? (extension as Mark).extend({
                    // Register alongside the node views. Adding this through a later plugin
                    // redraws every node on startup, including pictures already loading.
                    addMarkView(): MarkViewRenderer {
                      return ({ mark, view, inline }) => {
                        const id = footnoteId(mark.attrs.href);
                        const doc = view.dom.ownerDocument;
                        if (!id && mark.type.spec.toDOM)
                          return DOMSerializer.renderSpec(doc, mark.type.spec.toDOM(mark, inline));
                        const dom = doc.createElement("span");
                        if (id) dom.dataset.footnote = id;
                        return { dom };
                      };
                    },
                    addAttributes(this: { parent: (() => Record<string, Attribute>) | undefined }) {
                      const attrs = this.parent?.() ?? {};
                      return {
                        ...attrs,
                        rel: {
                          ...attrs.rel,
                          parseHTML: (element: HTMLElement) =>
                            protectiveLinkRel(element.getAttribute("rel")),
                          renderHTML: (attrs: Record<string, unknown>) => ({
                            rel: protectiveLinkRel(attrs.rel),
                          }),
                        },
                      };
                    },
                  })
                : extension,
    );
  },
});

const PasteDestinations = Extension.create({
  name: "docsPasteDestinations",
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        props: {
          transformPastedHTML(html) {
            // A template preserves clipboard fragments such as table rows and
            // keeps pasted images inert until the editor's node view handles them.
            const fragment = document.createElement("template");
            fragment.innerHTML = html;
            // Their links to each other would be lost with the other addresses inside the page.
            footnoteStorage(editor).pasted = footnotesFromHtml(
              takeFootnotes(fragment.content),
              (note) => parseDocumentHtml(note, noteExtensions),
            );
            normalisePastedHtml(fragment.content);
            normaliseHtmlLists(fragment.content);
            for (const element of fragment.content.querySelectorAll("ins, del")) {
              if (element.getAttributeNames().some((key) => key.startsWith("data-suggestion-")))
                element.replaceWith(...element.childNodes);
            }
            for (const element of fragment.content.querySelectorAll("*"))
              for (const key of element.getAttributeNames())
                if (key.startsWith("data-suggestion-")) element.removeAttribute(key);
            for (const element of fragment.content.querySelectorAll("a[href], img[src]")) {
              const key = element.tagName === "A" ? "href" : "src";
              const url = element.getAttribute(key) as string;
              const destination =
                key === "src" ? normaliseImageDestination(url) : normaliseDestination(url);
              if (destination) element.setAttribute(key, destination);
              else element.removeAttribute(key);
            }
            return fragment.innerHTML;
          },
        },
      }),
    ];
  },
});

const EditorKeys = Extension.create({
  name: "docsKeys",
  // Reads the caret before any other extension handles the key.
  priority: 1000,
  addProseMirrorPlugins() {
    return [caretKeys()];
  },
  addKeyboardShortcuts() {
    return {
      "Mod-Enter": () => insertPagePart(this.editor, "page-break"),
      "Alt-Shift-5": () => this.editor.commands.toggleStrike(),
      "Mod-.": () => this.editor.commands.toggleSuperscript(),
      "Mod-,": () => this.editor.commands.toggleSubscript(),
      "Mod-]": () => indentDocument(this.editor, 1) || true,
      "Mod-[": () => indentDocument(this.editor, -1) || true,
      // With Shift held the key itself is ">" or "<".
      "Mod->": () => stepFontSize(this.editor, 1),
      "Mod-<": () => stepFontSize(this.editor, -1),
      "Mod-e": () => this.editor.commands.toggleCode(),
      "Mod-Shift-h": () => this.editor.commands.toggleHighlight(),
      "Mod-Shift-b": () => this.editor.commands.toggleBlockquote(),
      "Mod-Alt-c": () => this.editor.commands.toggleCodeBlock(),
      "Mod-Shift-l": () => this.editor.commands.setTextAlign("left"),
      "Mod-Shift-e": () => this.editor.commands.setTextAlign("center"),
      "Mod-Shift-r": () => this.editor.commands.setTextAlign("right"),
      "Mod-Shift-j": () => this.editor.commands.setTextAlign("justify"),
      // The same clear as Format > Clear formatting, including block layout.
      "Mod-\\": () => {
        clearFormatting(this.editor);
        return true;
      },
      Tab: () => {
        const e = this.editor;
        // Tab in the last cell adds a row, as in other editors, instead of leaving the document.
        if (e.isActive("table"))
          return e.commands.goToNextCell() || e.chain().addRowAfter().goToNextCell().run();
        if (e.isActive("taskItem")) {
          if (e.state.selection.$from.depth >= 7) return true;
          e.commands.sinkListItem("taskItem");
          return true;
        }
        // The first item has nothing to go under; the key still belongs to the list.
        return e.commands.sinkListItem("listItem") || e.isActive("listItem");
      },
      "Shift-Tab": () =>
        this.editor.isActive("table")
          ? this.editor.commands.goToPreviousCell() || true
          : this.editor.commands.liftListItem(
              this.editor.isActive("taskItem") ? "taskItem" : "listItem",
            ),
    };
  },
});
const boundedTableSpans = {
  addAttributes(this: { parent: (() => Record<string, Attribute>) | undefined }) {
    const attrs = this.parent?.() ?? {};
    return {
      ...attrs,
      ...Object.fromEntries(
        ["colspan", "rowspan"].map((key) => [
          key,
          {
            ...attrs[key],
            parseHTML: (element: HTMLElement) => normaliseTableSpan(element.getAttribute(key)) ?? 1,
          },
        ]),
      ),
    };
  },
};

const AccessibleTaskItem = TaskItem.extend({
  addNodeView() {
    const create = this.parent?.();
    if (!create) return null;
    return (props) => {
      const view = create(props);
      const checkbox = (view.dom as HTMLElement).querySelector<HTMLInputElement>(
        ':scope > label > input[type="checkbox"]',
      );
      const change = (event: Event) => {
        if (
          !checkbox ||
          checkbox.ownerDocument.activeElement !== checkbox ||
          !props.editor.isEditable
        )
          return;
        // The inherited change handler calls focus(), asynchronously moving
        // keyboard users back to the stale text caret. Update the live task
        // without scheduling editor focus when the checkbox owns focus.
        event.stopImmediatePropagation();
        props.editor.commands.command(({ tr }) => {
          const position = props.getPos();
          if (typeof position !== "number") return false;
          const node = tr.doc.nodeAt(position);
          if (node?.type !== props.node.type) return false;
          tr.setNodeMarkup(position, undefined, { ...node.attrs, checked: checkbox.checked });
          return true;
        });
      };
      checkbox?.addEventListener("change", change, true);
      return {
        ...view,
        destroy: () => {
          checkbox?.removeEventListener("change", change, true);
          view.destroy?.();
        },
        // Controls own their keyboard events. Let native checkbox navigation and
        // activation run without editing the stale ProseMirror text selection.
        stopEvent: (event) => {
          if (event.target instanceof HTMLInputElement && event.target.type === "checkbox") {
            // Document commands use the editor's shared handler; native control
            // navigation/activation still bypasses text editing keymaps.
            return !(
              event instanceof KeyboardEvent &&
              event.type === "keydown" &&
              (event.key === "Escape" ||
                editorShortcut(
                  event.key,
                  event.ctrlKey || event.metaKey,
                  event.shiftKey,
                  event.altKey,
                ))
            );
          }
          return view.stopEvent?.(event) ?? false;
        },
      };
    };
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        view(view) {
          const sync = () => {
            for (const checkbox of view.dom.querySelectorAll<HTMLInputElement>(
              'li[data-checked] > label > input[type="checkbox"]',
            ))
              if (checkbox.disabled === view.editable) checkbox.disabled = !view.editable;
          };
          sync();
          // Permission changes also update the view when setEditable suppresses
          // editor events. New and nested task node views share this invariant.
          return { update: sync };
        },
      }),
    ];
  },
});

/** Pass `images` wherever the document is shown; without it, every image loads. */
export function baseExtensions(fetchImpl: typeof fetch, images?: ImageConsent, doc?: Doc) {
  return [
    createChipExtension(),
    SafeStarterKit.configure({
      code: false,
      paragraph: false,
      undoRedo: false,
      heading: false,
      link: {
        openOnClick: false,
        HTMLAttributes: { rel: "noopener noreferrer" },
        isAllowedUri: (url) => validLink(url) !== null,
      },
    }),
    ...compatibleCodeExtensions,
    ...codeWhitespaceTextblocks,
    TableKit.configure({
      table: { resizable: true, cellMinWidth: 32 },
      tableCell: false,
      tableHeader: false,
    }),
    TableCell.extend(boundedTableSpans),
    TableHeader.extend(boundedTableSpans),
    TaskList,
    AccessibleTaskItem.configure({
      nested: true,
      // The item's own words: items nested in it have checkboxes of their own.
      a11y: {
        checkboxLabel: (node) => itemName(node.firstChild ?? node) || "Empty checklist item",
      },
    }),
    // A selected image aligns with the same actions; see lib/editor/image-figure.ts.
    TextAlign.configure({ types: ["heading", "paragraph", "image"] }),
    Highlight,
    ...textStyleExtensions,
    Subscript,
    Superscript,
    privateImage(fetchImpl, undefined, images),
    Placeholder.configure({ placeholder: "Start writing, or type / for ideas…" }),
    CharacterCount,
    PasteDestinations,
    EditorKeys,
    Autoformat,
    FindDecorations,
    CommentMark,
    CommentDecorations,
    SuggestionInsert,
    SuggestionDelete,
    Suggestions,
    Footnotes.configure({ document: doc ?? null }),
  ];
}
export function editorExtensions(doc: Doc, fetchImpl: typeof fetch, images?: ImageConsent) {
  return [
    ...baseExtensions(fetchImpl, images, doc),
    Collaboration.configure({ document: doc, field: "prosemirror" }),
    CursorLayer,
  ];
}
