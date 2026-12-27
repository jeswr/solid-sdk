// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { Extensions, Node, NodeViewRenderer } from "@tiptap/react";
import { recordingNodeView } from "../components/recording-player";
import { noteImageSource } from "../lib/images";
import { isRecording } from "../lib/recordings";
import { notesExtensions } from "./extensions";

/** The schema of `notesExtensions`, in which a stored recording shows as a player. */
export const noteViewExtensions = (http: typeof fetch, podRoot?: string): Extensions =>
  notesExtensions(http, podRoot).map((extension) =>
    extension.name === "image"
      ? (extension as Node).extend({
          addNodeView() {
            const picture = this.parent?.() as NodeViewRenderer;
            const recording = recordingNodeView(http);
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
