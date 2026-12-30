// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
/** A recording inside the note editor. The player itself is apart, so a list needs no editor. */
import { Button, IconButton, Input, toast } from "@jeswr/suite-ui";
import {
  type Editor,
  type EditorEvents,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from "@tiptap/react";
import { Pencil, Trash2 } from "lucide-react";
import { type FocusEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { accessDenied, NO_ACCESS } from "../lib/model/errors";
import { readLabel, recordingLabel } from "../lib/recordings";
import { imagesHtml } from "../lib/ui/capture";
import { useSavingAccount } from "../lib/ui/download";
import type { RestoreBody } from "../state/use-note-draft";
import { RecordingPlayer } from "./recording-player";

/** An unresolved name stays beside the recording, including when Close is pressed. */
export function reviewRecordingName(editor: Editor | null) {
  const field = editor?.view.dom.querySelector<HTMLInputElement>("[data-name-conflict] input");
  field?.focus();
  return !!field;
}

/** A recording in the text of a note, which whoever may change the note can name and take out. */
function RecordingInNote({
  node,
  editor,
  updateAttributes,
  deleteNode,
  getPos,
  selected,
  fetchImpl,
  restoreBody,
}: NodeViewProps & { fetchImpl: typeof fetch; restoreBody: RestoreBody | undefined }) {
  const session = useSavingAccount();
  const label = String(node.attrs.alt ?? "");
  const { name } = readLabel(label);
  const [naming, setNaming] = useState<{ start: string; value: string }>();
  const explanation = useId();
  const rename = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const editable = editor.isEditable;
  const isNaming = naming !== undefined;
  useEffect(() => {
    if (isNaming) {
      field.current?.focus();
      field.current?.select();
    }
  }, [isNaming]);
  // The node can be refreshed while the field is open. Only a change from
  // what the person started with is theirs, even when the saved name changed.
  const wanted = naming && recordingLabel(naming.value);
  const changed = isNaming && wanted !== recordingLabel(naming.start) && wanted !== name;
  const conflict = changed && naming.start !== name;
  const done = (keep: boolean, returnFocus = true, replace = false) => {
    if (!naming) return true;
    if (keep && changed) {
      if (!editor.isEditable || editor.isDestroyed) return false;
      const pos = getPos();
      const current = pos === undefined ? null : editor.state.doc.nodeAt(pos);
      if (!current || current.attrs.src !== node.attrs.src) return false;
      const latest = readLabel(String(current.attrs.alt ?? ""));
      if (latest.name !== name || (conflict && !replace)) return false;
      updateAttributes({ alt: recordingLabel(naming.value, latest.seconds) });
    }
    setNaming(undefined);
    if (returnFocus) requestAnimationFrame(() => rename.current?.focus());
    return true;
  };
  const leaveName = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) done(true, false);
  };
  // Back can remove the whole editor without moving focus out of the name field first.
  const saveName = useEffectEvent(() => done(true, false));
  useEffect(() => {
    if (!changed) return;
    const save = () => saveName();
    const release = warnBeforeLeaving(undefined, { save: async () => save() });
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      release();
    };
  }, [changed]);
  return (
    <NodeViewWrapper
      className="notes-recording"
      contentEditable={false}
      data-selected={selected || undefined}
    >
      <RecordingPlayer src={String(node.attrs.src)} label={label} fetchImpl={fetchImpl}>
        {editable && !isNaming && (
          <>
            <IconButton
              ref={rename}
              label={`Rename ${name}`}
              variant="ghost"
              onClick={() => setNaming({ start: name, value: name })}
            >
              <Pencil size={16} aria-hidden="true" />
            </IconButton>
            <IconButton
              label={`Remove ${name}`}
              variant="ghost"
              onClick={() => {
                if (!editor.isEditable) return;
                const pos = getPos();
                if (pos === undefined) return;
                // Follow this gap through later typing. Undoing the last editor command
                // here could otherwise erase words the person just added.
                const count = () => {
                  let copies = 0;
                  editor.state.doc.descendants((other) => {
                    if (other.type === node.type && other.attrs.src === node.attrs.src) copies++;
                  });
                  return copies;
                };
                const before = count();
                const original = editor.getHTML();
                deleteNode();
                const without = editor.getHTML();
                const restore = (body: string) => {
                  if (body === without) return original;
                  // The editor's gap no longer belongs to this version. Preserve
                  // all later edits and avoid duplicating an already restored file.
                  const src = String(node.attrs.src);
                  const parsed = new window.DOMParser().parseFromString(body, "text/html");
                  const copies = [...parsed.images].filter(
                    (image) => image.getAttribute("src") === src,
                  );
                  return copies.length >= before ? body : body + imagesHtml([{ src, alt: label }]);
                };
                editor.commands.focus();
                let gap = pos;
                const follow = ({
                  transaction,
                  appendedTransactions,
                }: EditorEvents["transaction"]) => {
                  for (const applied of [transaction, ...appendedTransactions])
                    gap = applied.mapping.map(gap, -1);
                };
                editor.on("transaction", follow);
                const release = () => {
                  editor.off("transaction", follow);
                };
                toast.success("Recording removed", {
                  className: "notes-recording-removed",
                  onDismiss: release,
                  onAutoClose: release,
                  action: {
                    label: "Undo",
                    onClick: async () => {
                      release();
                      if (session?.active?.() === false) return;
                      if (!editor.isDestroyed && editor.isEditable && editor.view.dom.isConnected) {
                        if (count() < before) editor.commands.insertContentAt(gap, node.toJSON());
                        return;
                      }
                      try {
                        if (!restoreBody) throw new Error("The note has closed");
                        await restoreBody(restore);
                      } catch (error) {
                        if (session?.active?.() === false) return;
                        toast.error(
                          accessDenied(error) ? NO_ACCESS : "Couldn't restore the recording.",
                        );
                      }
                    },
                  },
                });
              }}
            >
              <Trash2 size={16} aria-hidden="true" />
            </IconButton>
          </>
        )}
      </RecordingPlayer>
      {isNaming && (
        <span
          className="notes-voice-rename"
          data-undo-scope="native"
          data-name-conflict={conflict || undefined}
        >
          {conflict && (
            <span role="alert" id={explanation}>
              Someone else named this recording “{name}”. Which name would you like to keep?
            </span>
          )}
          <Input
            ref={field}
            aria-label="Name of the recording"
            aria-describedby={conflict ? explanation : undefined}
            value={naming.value}
            maxLength={120}
            onBlur={leaveName}
            onChange={(event) => setNaming({ ...naming, value: event.target.value })}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !["Enter", "Escape"].includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              done(event.key === "Enter");
            }}
          />
          {conflict && (
            <Button variant="outline" onClick={() => done(false)} onBlur={leaveName}>
              Use saved name
            </Button>
          )}
          <Button
            variant="outline"
            onMouseDown={(event) => {
              // Hiding the keyboard on press can move Save before the click arrives.
              if (document.documentElement.hasAttribute("data-phone-keyboard"))
                event.preventDefault();
            }}
            onClick={() => done(true, true, conflict)}
            onBlur={leaveName}
          >
            {conflict ? "Keep my name" : "Save name"}
          </Button>
        </span>
      )}
    </NodeViewWrapper>
  );
}

export function recordingNodeView(fetchImpl: typeof fetch, restoreBody?: RestoreBody) {
  return ReactNodeViewRenderer(
    (props: NodeViewProps) => (
      <RecordingInNote {...props} fetchImpl={fetchImpl} restoreBody={restoreBody} />
    ),
    {
      // Another recording in the same place is another player.
      update: ({ oldNode, newNode, updateProps }) => {
        if (newNode.type !== oldNode.type || newNode.attrs.src !== oldNode.attrs.src) return false;
        updateProps();
        return true;
      },
    },
  );
}
