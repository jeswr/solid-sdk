// AUTHORED-BY GPT-6.3 Astra
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import { answersFolder } from "../form-url";
import { formFrom, hasClosed } from "../questions";
import { type FormReaderSession, formReader } from "./open-store";
import { MAX_FORM_BYTES, MAX_LISTING_BYTES } from "./store";

export interface FormLink {
  label: string;
  shape: string;
}

/** Existing forms with a matching answers folder. No setup writes, answers or quiz keys. */
export async function formCandidates(session: FormReaderSession) {
  const { storage, access } = await formReader(session);
  const folder = new URL("forms/", session.storageUrl).href;
  const documents = new Set<string>();
  const folders = new Set<string>();
  try {
    for await (const entry of storage.listAll(folder, {
      revalidate: true,
      maxBytes: MAX_LISTING_BYTES,
    })) {
      if (entry.kind === "container") folders.add(entry.url);
      else if (
        entry.url.startsWith(folder) &&
        /^[a-z0-9][\w-]*\.ttl$/i.test(entry.url.slice(folder.length))
      )
        documents.add(entry.url);
    }
  } catch (error) {
    if (!(error instanceof StorageError && error.code === "not-found")) throw error;
  }
  const urls = [...documents].filter((url) => folders.has(answersFolder(url)));
  return { storage, access, urls };
}

export async function readCandidate(storage: StorageClient, url: string) {
  const shape = `${url}#form`;
  const { dataset } = await storage.readRdf(url, { revalidate: true, maxBytes: MAX_FORM_BYTES });
  return formFrom(dataset, shape);
}

/** Offer links only where anyone can already answer. An unavailable check never opens a form. */
export async function availableForms(session: PodSession) {
  const { storage, access, urls } = await formCandidates(session);
  let incomplete = false;
  const listed = await mapConcurrent(
    urls,
    async (url) => {
      try {
        const shape = `${url}#form`;
        const current = await access.read(shape);
        if (current.status !== "open" || current.audience.kind !== "anyone") return;
        const form = await readCandidate(storage, url);
        if (!form.deleted && !hasClosed(form))
          return { shape, label: form.label?.trim() || "Untitled form" };
      } catch {
        incomplete = true;
      }
    },
    3,
  );
  const forms = listed
    .filter((one): one is FormLink => !!one)
    .sort((a, b) => a.label.localeCompare(b.label));
  return { forms, incomplete };
}
