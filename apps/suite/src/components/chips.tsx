// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { containedResources } from "@jeswr/ldp-container";
import {
  type ChipRef,
  chipQuery,
  createChipPeople,
  createChipSearch,
  resolveChip,
  chipHref as sdkChipHref,
} from "@jeswr/suite-sdk/chips";
import { createChipExtension } from "@jeswr/suite-sdk/chips/tiptap";
import { isOwnPodIri, podScopedFetch } from "@jeswr/suite-sdk/pod-scoped-fetch";
import {
  Chip,
  type ChipRange,
  type ChipSearch,
  ChipEditorTools as SharedChipEditorTools,
  ChipText as SharedChipText,
  ChipTextarea as SharedChipTextarea,
} from "@jeswr/suite-ui/chips";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import {
  type Editor,
  type EditorEvents,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
} from "@tiptap/react";
import { type ComponentProps, useCallback, useEffect, useMemo } from "react";
import { ContactsModel } from "@/apps/contacts/lib/model";
import { noteAddresses, noteChoices } from "@/apps/notes/lib/links";
import { isDemoAddress } from "@/lib/demo-pod/constants";
import { suitePageFor } from "@/lib/pod-links";
import { encodeRef } from "@/lib/refs";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { useOptionalShellSearchSource } from "@/shell/search/search-context";

export const chipHref = (ref: ChipRef) => sdkChipHref(ref, encodeRef);

/** A numbered sibling can be the note that had the old address. In that
 * case keep the link's own words and let Notes present the choices. */
async function ambiguousNote(iri: string, moved: string, fetch: typeof globalThis.fetch) {
  const folder = new URL(".", moved).href;
  try {
    const { dataset } = await fetchRdf(folder, { fetch, headers: { "cache-control": "no-cache" } });
    const files = containedResources(dataset, folder).map(({ id }) => ({ url: id }));
    return noteChoices(files, iri).length > 1;
  } catch (error) {
    // Some stores serve the file without a container resource.
    return (error as { status?: number }).status !== 404;
  }
}

export function SuiteChip({
  reference,
  ...editing
}: { reference: ChipRef } & Pick<
  ComponentProps<typeof Chip>,
  "selected" | "onSelect" | "onRemove"
>) {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  const authenticatedFetch = session?.fetch;
  const storageUrl = session?.storageUrl;
  const demo = session?.mode === "demo";
  const webId = session?.webId;
  const transport = useMemo(() => {
    if (!authenticatedFetch || !storageUrl) return undefined;
    const scoped = podScopedFetch(authenticatedFetch, storageUrl);
    // The demo's fictional people exist only inside it, so the web can't answer for them.
    return demo
      ? (((input, init) =>
          isDemoAddress(input instanceof Request ? input.url : String(input))
            ? authenticatedFetch(input, init)
            : scoped(input, init)) satisfies typeof fetch)
      : scoped;
  }, [authenticatedFetch, storageUrl, demo]);
  const resolve = useMemo(
    () =>
      transport && storageUrl
        ? async (ref: ChipRef) => {
            const active = () => session?.active?.() !== false;
            const unavailable = { ...ref, readable: false, icon: "lock" as const };
            if (!active()) return unavailable;
            const at = (iri: string) =>
              resolveChip(iri, { fetch: transport, label: ref.label, kind: ref.kind });
            let live = await at(ref.iri);
            if (!active()) return unavailable;
            // A note that was archived or brought back has another address, and its link still
            // opens it. One in Trash was deleted.
            if (live.gone && ref.kind === "note" && isOwnPodIri(ref.iri, storageUrl))
              for (const iri of noteAddresses(ref.iri)) {
                if (
                  ref.iri.split("#")[0] === iri ||
                  iri.includes("/.trash/") ||
                  !isOwnPodIri(iri, storageUrl)
                )
                  continue;
                const moved = await at(iri + new URL(ref.iri).hash);
                if (!active()) return unavailable;
                if (moved.readable) {
                  live = await ambiguousNote(ref.iri, iri, transport)
                    ? { ...ref, readable: true, icon: ref.kind }
                    : { ...moved, iri: ref.iri };
                  if (!active()) return unavailable;
                  break;
                }
              }
            return live.owner && live.owner === webId ? { ...live, owner: "You" } : live;
          }
        : undefined,
    [transport, webId, storageUrl, session],
  );
  return (
    <Chip
      {...editing}
      reference={reference}
      resolve={resolve}
      href={(storageUrl && suitePageFor(reference, storageUrl)) || chipHref(reference)}
      resolveOnMount={!!session && isOwnPodIri(reference.iri, session.storageUrl)}
    />
  );
}

function ChipNode({ node, editor, getPos }: NodeViewProps) {
  const { iri, kind, label } = node.attrs;
  const reference = useMemo(() => ({ iri, kind, label }) as ChipRef, [iri, kind, label]);
  // The browser can turn the selected node into a text selection around it, which is the same here.
  const selected = useEditorState({
    editor,
    selector: ({ editor }) => {
      const { from, to } = editor.state.selection;
      return to - from === 1 && getPos() === from;
    },
  });
  // Asked at the time of the click: an editor can turn read-only without drawing its nodes again.
  const select = useCallback(() => {
    const position = getPos();
    if (!editor.isEditable || position === undefined) return false;
    editor.view.focus();
    return editor.commands.setNodeSelection(position);
  }, [editor, getPos]);
  // The item's name stays in the text, as ordinary words.
  const remove = () => {
    const position = getPos();
    if (!editor.isEditable || position === undefined) return;
    const words = label ? [editor.schema.text(label)] : [];
    editor.view.dispatch(editor.state.tr.replaceWith(position, position + 1, words));
    editor.view.focus();
  };
  return (
    <NodeViewWrapper as="span" contentEditable={false}>
      <SuiteChip
        reference={reference}
        selected={selected}
        onSelect={select}
        onRemove={editor.isEditable ? remove : undefined}
      />
    </NodeViewWrapper>
  );
}
export function suiteChipExtension() {
  return createChipExtension().extend({
    addNodeView() {
      return ReactNodeViewRenderer(ChipNode);
    },
    addProseMirrorPlugins() {
      return [
        ...(this.parent?.() ?? []),
        new Plugin({
          props: {
            // A click on an item selects it. Typing then goes on after it, and doesn't replace it.
            handleTextInput: (view, from, to, text) => {
              const { doc, tr } = view.state;
              if (to - from !== 1 || doc.nodeAt(from)?.type.name !== this.name) return false;
              view.dispatch(
                tr
                  .setSelection(TextSelection.create(tr.doc, to))
                  .insertText(text, to)
                  .scrollIntoView(),
              );
              return true;
            },
          },
        }),
      ];
    },
    addKeyboardShortcuts() {
      return {
        // An item selected with the arrow keys shows its card, with the card's link focused.
        Enter: ({ editor }) => {
          const { $from, from, to } = editor.state.selection;
          if (to - from !== 1 || $from.nodeAfter?.type.name !== this.name) return false;
          const item = editor.view.nodeDOM(from);
          const link = item instanceof HTMLElement && item.querySelector("a");
          if (!link) return false;
          link.click();
          return true;
        },
      };
    },
  });
}

const PICK_ITEM = "suitePickItem";
/** Offers the items that "@" does, at the cursor. */
export function pickItem(editor: Editor) {
  // The menu this was chosen from gives the text its focus back first; the list then takes it.
  setTimeout(() => {
    if (editor.isDestroyed || !editor.isEditable) return;
    editor.view.dispatch(editor.state.tr.setMeta(PICK_ITEM, true));
  }, 60);
}
export function useChipSearch(session?: PodSession, webIdsOnly = false) {
  const source = useOptionalShellSearchSource();
  const people = useMemo(
    () =>
      session
        ? createChipPeople({
            ...session,
            contacts: async () => {
              const model = new ContactsModel(session.fetch, session.storageUrl);
              const entries = await model.loadPeople(await model.loadAddressBook());
              const loaded = await Promise.allSettled(
                entries.data.slice(0, 100).map(async (entry) => {
                  const person = await model.loadContact(entry.id);
                  if (webIdsOnly && !person.data.webId) return undefined;
                  return {
                    iri: person.data.webId ?? entry.id,
                    label: person.data.name,
                    kind: "person" as const,
                    card: entry.id,
                  };
                }),
              );
              return loaded.flatMap((result) =>
                result.status === "fulfilled" && result.value ? [result.value] : [],
              );
            },
          })
        : undefined,
    [session, webIdsOnly],
  );
  return useMemo<ChipSearch>(() => {
    const find = createChipSearch(webIdsOnly ? undefined : source, people);
    return async (query, signal, early) => {
      if (session?.active?.() === false) return [];
      const found = await find(query, signal, (items) => {
        if (session?.active?.() !== false) early?.(items);
      });
      return session?.active?.() === false ? [] : found;
    };
  }, [source, people, webIdsOnly, session]);
}
export function ChipTextarea(props: ComponentProps<"textarea">) {
  const state = usePodSessionState();
  const search = useChipSearch(state.status === "ready" ? state.session : undefined);
  return <SharedChipTextarea {...props} search={search} />;
}
export function ChipEditorTools({
  editor,
  session,
  linkPasted,
}: {
  editor: Editor | null;
  session: PodSession;
  /** `linkPastedItems`, from the editor: apps without one show chips too, and must not load it. */
  linkPasted: (editor: Editor, session: PodSession) => () => void;
}) {
  const search = useChipSearch(session);
  useEffect(() => {
    if (!editor) return;
    return linkPasted(editor, session);
  }, [editor, session, linkPasted]);
  const adapter = useMemo(() => {
    let asked = false;
    /**
     * Where the words being completed are now. The cursor stays after them while the list is open,
     * whatever other people write meanwhile, but their position in the document doesn't.
     */
    const completed = (editor: Editor, range: ChipRange) => {
      const { doc, selection } = editor.state;
      if (range.asked) return { from: selection.from, to: selection.to };
      const { to } = selection;
      const from = to - (range.to - range.from);
      const words =
        selection.empty &&
        from >= selection.$to.start() &&
        doc.textBetween(from, to, "\n", "\ufffc") === `@${range.query}`;
      return { from: words ? from : to, to };
    };
    return editor
      ? {
          query() {
            if (asked && editor.isEditable) {
              asked = false;
              const { from, to } = editor.state.selection;
              return { query: "", from, to, asked: true };
            }
            if (
              !editor.isFocused ||
              !editor.isEditable ||
              !editor.state.selection.empty ||
              editor.isActive("codeBlock") ||
              editor.isActive("code")
            )
              return null;
            const { $from } = editor.state.selection;
            const query = chipQuery(
              $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc"),
              $from.parentOffset,
            );
            return query ? { ...query, from: $from.start() + query.from, to: $from.pos } : null;
          },
          subscribe(update: () => void) {
            editor.on("update", update);
            editor.on("selectionUpdate", update);
            const pick = ({ transaction }: EditorEvents["transaction"]) => {
              if (!transaction.getMeta(PICK_ITEM)) return;
              asked = true;
              update();
            };
            editor.on("transaction", pick);
            return () => {
              editor.off("transaction", pick);
              editor.off("update", update);
              editor.off("selectionUpdate", update);
            };
          },
          focus() {
            editor.commands.focus();
          },
          place(range: ChipRange) {
            if (editor.isDestroyed) return undefined;
            const { left, top, bottom } = editor.view.coordsAtPos(completed(editor, range).from);
            return new DOMRect(left, top, 0, bottom - top);
          },
          insert(range: ChipRange, reference: ChipRef) {
            if (!editor.isEditable) return;
            const { from, to } = completed(editor, range);
            // Selected words stay as they are and lead to the item, as they do from the Link box.
            if (range.asked && from !== to)
              editor.chain().focus().setLink({ href: reference.iri }).run();
            else
              editor
                .chain()
                .focus()
                .insertContentAt({ from, to }, [
                  { type: "chip", attrs: reference },
                  { type: "text", text: " " },
                ])
                .run();
          },
        }
      : null;
  }, [editor]);
  return <SharedChipEditorTools editor={adapter} search={search} />;
}

export function ChipText({
  text,
  plain,
}: {
  text: string;
  plain?: (value: string) => React.ReactNode;
}) {
  return (
    <SharedChipText
      text={text}
      plain={plain}
      renderChip={(reference) => <SuiteChip reference={reference} />}
    />
  );
}
