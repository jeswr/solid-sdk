// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import Image from "@tiptap/extension-image";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { normaliseImageDestination } from "../lib/editor/destination";
import {
  captionFromHtml,
  figureAttributes,
  figureImageAttributes,
  imageAlignment,
  imageCaption,
} from "../lib/editor/image-figure";
import { readPodImage } from "../lib/editor/image-upload";
import { docContainerUrls, isDirectChild } from "../lib/model";
import type { ImageConsent } from "./document-fetch";
import { displayImageBlob } from "./image-blob";
import { imageHandle } from "./image-handle";
import { imageLinkFromHtml, normaliseImageLink } from "./image-link";
import { picturePosition } from "./insert-pictures";
import { pictureInDocument, pictureUpload, watchPictureUpload } from "./picture-uploads";

/** When a picture is asked for again. A co-author can see it before all of it has been saved. */
const READ_AGAIN = [2_000, 8_000, 30_000, 60_000, 120_000, 300_000];

/** Names the host before anything is requested from it. */
function imagePrompt(src: string, alt: string, images: ImageConsent): HTMLElement {
  const { host } = new URL(src);
  const prompt = document.createElement("span");
  prompt.className = "docs-image-prompt";
  prompt.contentEditable = "false";
  const note = document.createElement("span");
  note.textContent = `${alt ? `“${alt}”` : "This image"} is stored on ${host}. Loading it tells that site you opened this document.`;
  const button = (label: string, act: () => void) => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.addEventListener("click", act);
    return element;
  };
  prompt.append(
    note,
    button(`Load image from ${host}`, () => images.allow(src)),
    button("Load all images in this document", () => images.allowAll()),
  );
  return prompt;
}
/** Says that a picture put in here is on this device only, with a way to save it. */
function unsavedNote(retry: () => void, kept: boolean, refused: boolean): HTMLElement {
  const note = document.createElement("span");
  note.className = "docs-image-prompt";
  note.contentEditable = "false";
  note.setAttribute("role", "alert");
  const text = document.createElement("span");
  text.textContent = refused
    ? "You don't have access to save this picture. " +
      (kept ? "It’s saved on this device." : "Keep this page open until it is saved.")
    : kept
      ? "This picture is saved on this device. We’ll keep trying to upload it."
      : "We couldn't save this picture. Keep this page open until it is saved.";
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Try again";
  button.addEventListener("click", retry);
  note.append(text, button);
  return note;
}
/** The stored src stays a pod URL; authenticated bytes are displayed only in the node view. */
export function privateImage(
  fetchImpl: typeof fetch,
  acceptSource = normaliseImageDestination,
  images?: ImageConsent,
) {
  return Image.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        link: { default: null, rendered: false, parseHTML: imageLinkFromHtml },
        caption: { default: null, rendered: false, parseHTML: captionFromHtml },
      };
    },
    renderHTML(props) {
      // TextAlign renders its style onto the image's attributes; it belongs on the figure.
      const { style: _style, ...attributes } = props.HTMLAttributes;
      const image = this.parent?.({ ...props, HTMLAttributes: attributes }) as DOMOutputSpec;
      const link = normaliseImageLink(props.node.attrs.link);
      const media: DOMOutputSpec = link ? ["a", link, image] : image;
      const figure = figureAttributes(props.node.attrs);
      if (!figure) return media;
      const caption = imageCaption(props.node.attrs.caption);
      return caption
        ? ["figure", figure, media, ["figcaption", caption]]
        : ["figure", figure, media];
    },
    parseHTML() {
      return [
        {
          tag: "figure",
          getAttrs: (element) => {
            const attrs = figureImageAttributes(element, acceptSource);
            if (!attrs) return false;
            const image = element.querySelector("img") as HTMLElement;
            return { ...attrs, link: imageLinkFromHtml(image) };
          },
        },
        {
          tag: "img[src]",
          getAttrs: (element) => {
            const src = acceptSource(element.getAttribute("src") ?? "");
            return src ? { src } : false;
          },
        },
      ];
    },
    addNodeView() {
      return ({ node, editor, getPos }) => {
        const dom = document.createElement("img");
        // Keep a stable node-view root while link wrappers and presentation
        // attributes change; the loaded image belongs to this source URL.
        const wrapper = document.createElement("span");
        wrapper.className = "docs-image";
        wrapper.append(dom);
        const caption = document.createElement("span");
        caption.className = "docs-image-caption";
        let anchor: HTMLAnchorElement | undefined;
        let prompt: HTMLElement | undefined;
        let unsaved: HTMLElement | undefined;
        let current = node;
        let selected = false;
        /** A picture waiting for consent is hidden, so it has no size to change. */
        const offerResize = () => {
          if (selected && editor.isEditable && !dom.hidden) handle.show();
          else handle.hide();
        };
        const present = () => {
          const alt = String(current.attrs.alt ?? "");
          dom.alt =
            dom.dataset.docsImageState === "error"
              ? alt
                ? `Image unavailable: ${alt}`
                : "Image unavailable"
              : current.attrs.alt == null
                ? "Image without a description"
                : alt;
          dom.style.width = current.attrs.width ? `${current.attrs.width}px` : "100%";
          for (const key of ["title", "height"]) {
            const value: unknown = current.attrs[key];
            if (value == null) dom.removeAttribute(key);
            else dom.setAttribute(key, String(value));
          }
          const link = normaliseImageLink(current.attrs.link);
          if (link) {
            if (!anchor) {
              anchor = document.createElement("a");
              // Editing uses the link popover; viewers keep native navigation,
              // including the click generated by keyboard activation.
              anchor.addEventListener("click", (event) => {
                if (editor.isEditable) event.preventDefault();
              });
              anchor.append(dom);
            }
            for (const key of ["href", "title", "target", "rel", "class"]) {
              const value = link[key];
              if (value == null) anchor.removeAttribute(key);
              else anchor.setAttribute(key, value);
            }
          } else anchor = undefined;
          const text = imageCaption(current.attrs.caption);
          caption.textContent = text ?? "";
          if (dom.dataset.docsImageState === "loading") dom.setAttribute("aria-busy", "true");
          else dom.removeAttribute("aria-busy");
          const waiting = dom.dataset.docsImageState === "waiting";
          dom.hidden = waiting;
          const parts: Node[] = [anchor ?? dom];
          if (waiting && prompt) parts.push(prompt);
          if (unsaved) parts.push(unsaved);
          if (text) parts.push(caption);
          if (
            wrapper.childNodes.length !== parts.length ||
            parts.some((part, index) => wrapper.childNodes[index] !== part)
          )
            wrapper.replaceChildren(...parts);
          const align = imageAlignment(current.attrs.textAlign);
          if (align) wrapper.dataset.align = align;
          else delete wrapper.dataset.align;
        };
        let objectUrl: string | undefined;
        let alive = true;
        const abort = new AbortController();
        dom.dataset.docsImageState = "loading";
        dom.className = "docs-private-image";
        present();
        const src = acceptSource(String(node.attrs.src));
        const owner = images?.pictureOwner?.();
        let failures = 0;
        let again: ReturnType<typeof setTimeout> | undefined;
        const load = () => {
          clearTimeout(again);
          if (!alive || !src) return;
          dom.dataset.docsImageState = "loading";
          present();
          offerResize();
          const upload = pictureUpload(src, owner);
          void (upload ? displayImageBlob(upload.file) : readPodImage(src, fetchImpl, abort.signal))
            .then((blob) => {
              if (alive) {
                objectUrl = rasterBlobUrl(blob);
                dom.src = objectUrl;
                dom.dataset.docsImageState = "loaded";
                present();
              }
            })
            .catch(() => {
              if (!alive) return;
              dom.dataset.docsImageState = "error";
              present();
              // An upload can resume days later. Keep asking at a low rate only for
              // this document's own assets, never for an outside tracking image.
              const wait =
                READ_AGAIN[failures++] ??
                (owner && isDirectChild(src, docContainerUrls(owner.url).assets)
                  ? READ_AGAIN.at(-1)
                  : undefined);
              if (wait) again = setTimeout(load, wait);
            });
        };
        // Every failed request shares this recovery path. Pending and loaded
        // views retain their bytes/request; destroyed views cannot retry.
        const handle = imageHandle(dom, wrapper, (width) => {
          const position = getPos();
          if (typeof position !== "number" || !editor.isEditable) return;
          // The stored height belongs to the old width; without one the picture keeps its shape.
          editor.commands.command(({ tr }) => {
            tr.setNodeMarkup(position, undefined, { ...current.attrs, width, height: null });
            tr.setSelection(NodeSelection.create(tr.doc, position));
            return true;
          });
        });
        const reconnect = () => {
          if (dom.dataset.docsImageState === "error") load();
        };
        window.addEventListener("online", reconnect);
        let unsubscribe: (() => void) | undefined;
        const showUpload = () => {
          const upload = src ? pictureUpload(src, owner) : undefined;
          unsaved = upload?.failed
            ? unsavedNote(
                () => {
                  // Retry removes its own button. Keep the keyboard on this page.
                  if (unsaved?.contains(document.activeElement)) editor.view.focus();
                  upload.send();
                },
                upload.kept,
                upload.refused,
              )
            : undefined;
          present();
        };
        const unwatch = src ? watchPictureUpload(src, showUpload, owner) : undefined;
        if (src) pictureInDocument(src, true, owner);
        showUpload();
        if (src && images && !pictureUpload(src, owner) && !images.allowed(src)) {
          prompt = imagePrompt(src, String(node.attrs.alt ?? ""), images);
          dom.dataset.docsImageState = "waiting";
          present();
          unsubscribe = images.subscribe(() => {
            if (!images.allowed(src)) return;
            unsubscribe?.();
            load();
          });
        } else if (src) load();
        else {
          dom.dataset.docsImageState = "error";
          present();
        }
        return {
          dom: wrapper,
          update(next) {
            if (next.type !== current.type || next.attrs.src !== current.attrs.src) return false;
            current = next;
            present();
            offerResize();
            return true;
          },
          selectNode() {
            wrapper.classList.add("ProseMirror-selectednode");
            selected = true;
            offerResize();
          },
          deselectNode() {
            wrapper.classList.remove("ProseMirror-selectednode");
            selected = false;
            offerResize();
          },
          // The handle and the prompt's buttons are controls, so the editor ignores their events.
          stopEvent: ({ target }) =>
            handle.element.contains(target as Node) ||
            !!prompt?.contains(target as Node) ||
            !!unsaved?.contains(target as Node),
          destroy() {
            alive = false;
            clearTimeout(again);
            unwatch?.();
            // Closing the document takes the picture off the page as well, and it is still in it.
            if (src && pictureUpload(src, owner))
              queueMicrotask(() => {
                if (!editor.isDestroyed)
                  pictureInDocument(src, picturePosition(editor, src) !== undefined, owner);
              });
            handle.hide();
            window.removeEventListener("online", reconnect);
            unsubscribe?.();
            abort.abort();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
          },
        };
      };
    },
  });
}
