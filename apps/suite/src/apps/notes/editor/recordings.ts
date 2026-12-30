// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  type Extensions,
  type Node,
  type NodeViewProps,
  type NodeViewRenderer,
  NodeViewWrapper,
  ReactNodeViewRenderer,
} from "@tiptap/react";
import { createElement } from "react";
import { RecordingInNote } from "../components/recording-in-note";
import { noteImageSource } from "../lib/images";
import { isRecording } from "../lib/recordings";
import type { RestoreBody } from "../state/use-note-draft";
import { drawingImages } from "./drawing-images";
import { notesExtensions } from "./extensions";

// The list's capture bar also plays recordings. Only an open editor needs Tiptap.
function recordingNodeView(fetchImpl: typeof fetch, restoreBody?: RestoreBody) {
  return ReactNodeViewRenderer(
    (props: NodeViewProps) =>
      createElement(
        NodeViewWrapper,
        {
          className: "notes-recording",
          contentEditable: false,
          "data-selected": props.selected || undefined,
        },
        createElement(RecordingInNote, { ...props, fetchImpl, restoreBody }),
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

/** The schema of `notesExtensions`, in which a stored recording shows as a player. */
export function noteViewExtensions(
  http: typeof fetch,
  podRoot?: string,
  restoreBody?: RestoreBody,
): Extensions {
  const drawings = drawingImages(http);
  return notesExtensions(drawings.read, podRoot).map((extension) =>
    extension.name === "image"
      ? (extension as Node).extend({
          addNodeView() {
            const picture = drawings.observe(this.parent?.() as NodeViewRenderer);
            const recording = recordingNodeView(http, restoreBody);
            // HTML parsing checks the address already. A command or a remote edit can
            // also insert an image directly, without going through the HTML parser.
            return (props) => {
              const src = String(props.node.attrs.src);
              return isRecording(src) && podRoot && noteImageSource(src, podRoot) === src
                ? recording(props)
                : picture(props);
            };
          },
        })
      : extension,
  );
}
