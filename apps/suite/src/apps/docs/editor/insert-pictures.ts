// AUTHORED-BY Claude Opus 5.6
import { TextSelection } from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { podImageAddress, uploadPodImage } from "../lib/editor/image-upload";
import { insertionAnchor } from "../lib/editor/insertion-anchor";
import { validateImage } from "../lib/editor/logic";
import type { StoredDocument } from "../lib/model";
import { docContainerUrls } from "../lib/model/layout";
import type { RichImageTransfer } from "./image-transfer";
import { sendPicture } from "./pending-pictures";
import type { DocumentPersistence } from "./persistence";
import { pictureOwner } from "./picture-queue";
import { letGoOfPictures, savePicture } from "./picture-uploads";

/** A picture that is in the document and has no description yet. */
export interface UndescribedPicture {
  readonly src: string;
  readonly file: File;
}

/** Where the picture with this address is in the document. */
export function picturePosition(editor: Editor, src: string): number | undefined {
  let found: number | undefined;
  editor.state.doc.descendants((node, position) => {
    if (found === undefined && node.type.name === "image" && node.attrs.src === src)
      found = position;
    return found === undefined;
  });
  return found;
}

/** What is done next is its own step to undo. */
export function newUndoStep(editor: Editor): void {
  yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing();
}

/** A new picture and a replacement both get an address of their own. This
 * starts the device copy before the document points at the new address. */
export function queuePicture(runtime: DocumentPersistence, stored: StoredDocument, file: File) {
  const error = validateImage(file);
  if (error) throw new Error(error);
  const owner = pictureOwner(runtime.session, stored);
  const { assets } = docContainerUrls(stored.url);
  const id = crypto.randomUUID();
  const src = podImageAddress(file, assets, id);
  if (owner) sendPicture(runtime.session, runtime.store, owner, src, file, id);
  else savePicture(src, file, () => uploadPodImage(file, assets, runtime.session.fetch, id));
  return src;
}

/** Writing goes on after the picture, and never replaces it. */
function writeAfter(editor: Editor, src: string) {
  const { doc, tr } = editor.state;
  const position = picturePosition(editor, src);
  if (position === undefined) return;
  const after = doc.resolve(position + 1);
  editor.view.dispatch(tr.setSelection(TextSelection.near(after)).scrollIntoView());
}

/**
 * Puts pictures in the document at the cursor straight away and saves their bytes afterwards.
 * `rich` is pasted text with pictures in it, which goes in whole, as one step to undo. Returns
 * the pictures that came without a description, or undefined when the document itself couldn't
 * be saved, which leaves nowhere to keep them: pasted text then goes in without its pictures.
 */
export async function insertPictures(
  editor: Editor,
  runtime: DocumentPersistence,
  file: File,
  rich?: RichImageTransfer,
): Promise<UndescribedPicture[] | undefined> {
  const pictures = rich?.images ?? [{ file, elements: [], alt: "" }];
  const anchor = insertionAnchor(editor);
  const put = (run: () => void) => {
    newUndoStep(editor);
    // Somebody who went on writing elsewhere meanwhile stays there.
    const moved = !anchor.selection.eq(editor.state.selection);
    if (moved) anchor.insert(run);
    else run();
    newUndoStep(editor);
    return moved;
  };
  const paste = () => rich && editor.view.pasteHTML(rich.fragment.innerHTML);
  try {
    if (!runtime.stored) {
      runtime.change(editor.getHTML(), editor.getJSON());
      await runtime.flush("picture");
      // If a save that was already in flight waited for the title, start one
      // explicitly for this picture when the first finishes.
      if (!runtime.stored && !editor.isDestroyed) await runtime.flush("picture");
    }
    if (editor.isDestroyed || runtime.readOnly || runtime.session.active?.() === false) return [];
    if (!runtime.stored) {
      for (const { elements } of pictures) for (const element of elements) element.remove();
      if (rich) put(paste);
      return undefined;
    }
    const stored = runtime.stored;
    const owner = pictureOwner(runtime.session, stored);
    const undescribed: UndescribedPicture[] = [];
    const placed = pictures.map((picture) => {
      const src = queuePicture(runtime, stored, picture.file);
      for (const element of picture.elements) {
        element.setAttribute("src", src);
        if (!picture.alt.trim()) element.removeAttribute("alt");
      }
      if (!picture.alt.trim()) undescribed.push({ src, file: picture.file });
      return src;
    });
    const [src] = placed as [string];
    const moved = put(
      rich ? paste : () => editor.commands.insertContent({ type: "image", attrs: { src } }),
    );
    void letGoOfPictures(
      placed.filter((address) => picturePosition(editor, address) === undefined),
      owner,
    );
    if (!rich && !moved) writeAfter(editor, src);
    return undescribed.filter((picture) => picturePosition(editor, picture.src) !== undefined);
  } finally {
    anchor.release();
  }
}
