// AUTHORED-BY GPT-6.3 Astra
import type { JSONContent } from "@tiptap/react";
import type { PodSession } from "@/lib/session/pod-session";
import { uploadPodImage } from "../lib/editor/image-upload";
import { parseHtmlDocument } from "../lib/editor/parse-html";
import { type DocsStore, docContainerUrls, isDirectChild, type StoredDocument } from "../lib/model";
import { ResourceWriteError } from "../lib/model/errors";
import { documentScopedFetch } from "./document-fetch";
import { type PictureOwner, pendingPictures, pictureOwner, readPicture } from "./picture-queue";
import { pictureUpload, savePicture } from "./picture-uploads";

export function imageAddresses(json: JSONContent) {
  const addresses = new Set<string>();
  const visit = (node: JSONContent) => {
    if (node.type === "image" && typeof node.attrs?.src === "string") addresses.add(node.attrs.src);
    node.content?.forEach(visit);
  };
  visit(json);
  return addresses;
}

/** Check the current document before every attempt. A recovered file is never
 * redirected to another origin or into a later document with the same name. */
export function sendPicture(
  session: PodSession,
  store: DocsStore,
  owner: PictureOwner,
  src: string,
  file: Blob,
  id: string,
  kept = false,
) {
  const { assets } = docContainerUrls(owner.url);
  const http = documentScopedFetch(session, () => owner.url);
  savePicture(
    src,
    file,
    async (signal) => {
      const check = () => {
        if (
          signal.aborted ||
          session.active?.() === false ||
          session.webId !== owner.webId ||
          session.storageUrl !== owner.storageUrl
        )
          throw new DOMException("Document closed", "AbortError");
      };
      check();
      const current = await store.read(owner.url);
      if (current?.readOnly) throw new ResourceWriteError(owner.url, 403);
      if (!current || current.url !== owner.url || current.data.instanceId !== owner.instanceId)
        throw new Error("This document cannot take changes");
      return uploadPodImage(
        file,
        assets,
        (input, init) => {
          check();
          return http(input, { ...init, signal });
        },
        id,
      );
    },
    owner,
    kept,
  );
}

export async function resumePictures(
  session: PodSession,
  store: DocsStore,
  stored: StoredDocument,
  addresses: ReadonlySet<string>,
  closed: () => boolean,
) {
  const owner = pictureOwner(session, stored);
  if (!owner || !addresses.size || stored.readOnly) return;
  for (const { url, instanceId, src } of await pendingPictures(owner)) {
    if (
      url !== owner.url ||
      instanceId !== owner.instanceId ||
      !addresses.has(src) ||
      pictureUpload(src, owner)
    )
      continue;
    const pending = await readPicture(owner, src).catch(() => undefined);
    if (closed() || session.active?.() === false) return;
    if (pending) sendPicture(session, store, owner, src, pending.file, pending.id, true);
  }
}

/** Returning to the list is enough to finish uploads for owned, saved documents.
 * A shared document needs to be opened again before it can receive anything. */
export async function resumeListedPictures(
  session: PodSession,
  store: DocsStore,
  entries: readonly { url: string }[],
) {
  const pending = await pendingPictures(session);
  if (!pending.length) return;
  const listed = new Set(entries.map((entry) => entry.url));
  for (const url of new Set(pending.map((item) => item.url))) {
    if (session.active?.() === false) return;
    if (!listed.has(url) || !isDirectChild(url, store.container)) continue;
    const stored = await store.read(url).catch(() => undefined);
    if (!stored || stored.readOnly || stored.url !== url) continue;
    const { body } = parseHtmlDocument(stored.data.body);
    const addresses = new Set(
      Array.from(body.querySelectorAll("img[src]"), (image) => image.getAttribute("src") as string),
    );
    await resumePictures(session, store, stored, addresses, () => false);
  }
}
