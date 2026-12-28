// AUTHORED-BY GPT-6.3 Astra
import type { NodeViewRenderer } from "@tiptap/react";
import { DRAWING_BYTES, strokesIn } from "../lib/drawing/png";
import type { Drawing } from "../lib/drawing/strokes";
import { readCappedBlob } from "../lib/images";

interface Picture {
  version?: Promise<Drawing | undefined>;
}
const images = new WeakMap<Node, Picture>();
export const editorDrawing = (dom: Node | null) => (dom ? images.get(dom)?.version : undefined);

/** The image view owns its request. Inspect the same response before the view
 * consumes it. A new request replaces the result, including for ordinary PNGs. */
export function drawingImages(http: typeof fetch) {
  // privateImage starts its read as it builds each view. Its retries share
  // the same signal. Two copies of a URL can be displaying different bytes.
  let starting: Picture | undefined;
  const requests = new WeakMap<AbortSignal, Picture>();
  const read: typeof fetch = (input, init) => {
    const response = http(input, init);
    const signal = init?.signal;
    const file = starting ?? (signal && requests.get(signal));
    if (file) {
      if (signal) requests.set(signal, file);
      file.version = response.then(async (answer) => {
        if (!answer.ok) throw answer;
        return strokesIn(await readCappedBlob(answer.clone(), DRAWING_BYTES));
      });
      // A failure is reported only if this picture is selected.
      void file.version.catch(() => {});
    }
    return response;
  };
  const observe =
    (render: NodeViewRenderer): NodeViewRenderer =>
    (props) => {
      if (!props.editor.isEditable || !/\.png$/i.test(props.node.attrs.src)) return render(props);
      starting = {};
      try {
        const view = render(props);
        images.set(view.dom, starting);
        return view;
      } finally {
        starting = undefined;
      }
    };
  return { read, observe };
}
