// AUTHORED-BY Codex GPT-6.1-Sol
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { type Editor, Extension, Mark } from "@tiptap/react";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import type { DocumentComment } from "../model/comments";
import { markedRange, resolveCommentAnchor } from "./comment-anchors";

import { suggestionAction } from "./suggestions";

// The identity belongs to the CRDT. Only a loaded annotation can create
// clickable decorations, and exported or pasted HTML carries no annotation IRI.
export const CommentMark = Mark.create({
  name: "comment",
  inclusive: false,
  excludes: "",
  addAttributes: () => ({ id: { default: null, rendered: false } }),
  renderHTML: () => ["span", 0],
});

export function restoreCommentMarks(editor: Editor, roots: DocumentComment[]) {
  const { state } = editor;
  const type = state.schema.marks.comment;
  if (!type) return;
  const tr = state.tr;
  for (const { url, anchor } of roots) {
    if (!anchor || markedRange(state.doc, url) !== undefined) continue;
    const range = resolveCommentAnchor(state, anchor, url, false);
    if (!range || state.doc.textBetween(range.from, range.to, "\n", "\ufffc") !== anchor.exact)
      continue;
    let allowed = true;
    state.doc.nodesBetween(range.from, range.to, (node, _pos, parent) => {
      if (
        node.isInline &&
        (!parent?.type.allowsMarkType(type) ||
          node.marks.some((mark) => mark.type.excludes(type) || type.excludes(mark.type)))
      )
        allowed = false;
    });
    // Never save a truncated selector or remove unrelated formatting.
    if (allowed) tr.addMark(range.from, range.to, type.create({ id: url }));
  }
  if (tr.docChanged)
    editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(suggestionAction, true));
}
export function removeCommentMark(editor: Editor, id: string) {
  const { state } = editor;
  const type = state.schema.marks.comment;
  if (!type) return;
  const tr = state.tr.removeMark(0, state.doc.content.size, type.create({ id }));
  if (tr.docChanged)
    editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(suggestionAction, true));
}

interface CommentDecorationsMeta {
  comments: DocumentComment[];
  active?: string | undefined;
  activate?: ((url: string) => void) | undefined;
}
interface CommentDecorationsState extends CommentDecorationsMeta {
  decorations: DecorationSet;
}
export const commentKey = new PluginKey<CommentDecorationsState>("docsComments");
function build(state: EditorState, data: CommentDecorationsMeta): DecorationSet {
  const decorations: Decoration[] = [];
  for (const comment of data.comments) {
    const range = comment.anchor && resolveCommentAnchor(state, comment.anchor, comment.url);
    if (range)
      decorations.push(
        Decoration.inline(
          range.from,
          range.to,
          {
            class: `docs-comment-anchor${data.active === comment.url ? " docs-comment-anchor-active" : ""}`,
            "data-comment-id": comment.url,
          },
          { inclusiveStart: false, inclusiveEnd: false },
        ),
      );
  }
  return DecorationSet.create(state.doc, decorations);
}
/**
 * Yjs anchors are resolved only while ProseMirror and Yjs agree: on new comment
 * data and on changes the sync binding applied from Yjs. A local edit reaches
 * Yjs only after this state is computed, so local edits map the existing
 * decorations through the transaction instead of resolving against a lagging doc.
 */
export function createCommentPlugin() {
  return new Plugin<CommentDecorationsState>({
    key: commentKey,
    state: {
      init: () => ({ comments: [], decorations: DecorationSet.empty }),
      apply: (tr, previous, _old, state) => {
        const meta = tr.getMeta(commentKey) as CommentDecorationsMeta | undefined;
        if (meta) return { ...meta, decorations: build(state, meta) };
        if (!tr.docChanged) return previous;
        if (tr.getMeta(ySyncPluginKey)?.isChangeOrigin)
          return { ...previous, decorations: build(state, previous) };
        return { ...previous, decorations: previous.decorations.map(tr.mapping, tr.doc) };
      },
    },
    props: {
      decorations: (state) => commentKey.getState(state)?.decorations,
      handleClick(view, _pos, event) {
        const element = (event.target as Element).closest<HTMLElement>("[data-comment-id]");
        if (!element) return false;
        commentKey.getState(view.state)?.activate?.(element.dataset.commentId as string);
        return true;
      },
    },
  });
}
export const CommentDecorations = Extension.create({
  name: "docsComments",
  addProseMirrorPlugins: () => [createCommentPlugin()],
});
