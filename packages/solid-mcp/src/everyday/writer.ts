// AUTHORED-BY Claude Opus 5.6
/**
 * Writes made by the everyday tools. They go through the same guarded {@link PodOutput} as
 * `pod_write`, are create-only or conditional on the version just read, and only add text to a
 * place whose readers were checked first.
 */
import type { Store } from "n3";
import { serializeBoundedTurtle } from "../bounded-rdf.js";
import { ownerAudience } from "../context-access.js";
import { strongWriteEtag, WRITE_CONFLICT, WRITE_ETAG_REQUIRED } from "../generic-mutation.js";
import { status } from "../memory-context.js";
import { PodOutput, podOutputError } from "../output.js";
import { withPodReadLimits } from "../pod-operation.js";
import type { PodPort } from "../pod-port.js";
import { EverydayToolError } from "./error.js";
import { type AppDocument, withAppReader } from "./reader.js";

export const ALLOW_SHARED =
  "Set true only after the person has said it is fine for other people to see this.";

async function audience(pod: PodPort, url: string) {
  try {
    return await withPodReadLimits(() => ownerAudience(pod, url, pod.webId));
  } catch {
    return "unverifiable" as const;
  }
}

function unconfirmed(error: unknown, listTool: string): unknown {
  return error instanceof EverydayToolError ||
    podOutputError(error).message !== "Pod operation failed"
    ? error
    : new EverydayToolError(
        `The pod did not confirm the save. Check with ${listTool} before trying again, so it is not saved twice.`,
      );
}

/**
 * Create a document that must not exist yet. `place` names where it goes in words, for example
 * `the list "Shopping"`. The place must be private to the owner, or shared with their consent.
 */
export async function createDocument(
  pod: PodPort,
  url: string,
  dataset: Store,
  options: { place: string; listTool: string; allowShared?: boolean | undefined },
): Promise<void> {
  const before = await audience(pod, url);
  if (before === "unverifiable")
    throw new EverydayToolError(
      `This pod could not confirm who can see ${options.place}, so nothing was saved. The person can check its sharing in their pod, or add this in the app.`,
    );
  if (before === "shared" && !options.allowShared)
    throw new EverydayToolError(
      `Other people can see ${options.place}, so nothing was saved. Ask the person whether that is fine; if it is, call again with allowShared: true.`,
    );
  const output = new PodOutput(pod);
  let etag: string | undefined;
  try {
    const result = await output.write(
      url,
      new TextEncoder().encode(serializeBoundedTurtle(dataset)),
      "text/turtle",
      { ifNoneMatch: "*" },
    );
    etag = result.etag;
  } catch (error) {
    throw unconfirmed(error, options.listTool);
  }
  if (before === "shared") return;
  // Sharing may have changed in between, or a stray access file may have been waiting for this
  // name. Take the document back rather than leave private text where others can read it.
  if ((await audience(pod, url)) === "private") return;
  let removed = false;
  if (etag && strongWriteEtag(etag))
    try {
      await output.delete(url, { ifMatch: etag });
      removed = true;
    } catch {
      // Reported below.
    }
  throw new EverydayToolError(
    removed
      ? `The pod could not confirm that ${options.place} is private, so the new item was removed again.`
      : `The item was saved in ${options.place}, but the pod could not confirm that it is private and it could not be removed. Tell the person to check its sharing.`,
  );
}

const conflicted = (error: unknown) =>
  status(error) === 412 || (error instanceof Error && error.message === WRITE_CONFLICT);

/**
 * Change an existing document: read it, apply `change`, and save only if nobody else saved in
 * between. After one conflict the change is applied afresh to the newer version; never a third
 * time, and never over a version that was not read.
 */
export async function updateDocument<T>(
  pod: PodPort,
  url: string,
  options: { listTool: string; missing: string },
  change: (document: AppDocument) => T,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const document = await withAppReader(pod, (reader) => reader.document(url));
    if (!document) throw new EverydayToolError(options.missing);
    const result = change(document);
    if (!document.etag || !strongWriteEtag(document.etag)) throw new Error(WRITE_ETAG_REQUIRED);
    try {
      await new PodOutput(pod).write(
        document.url,
        new TextEncoder().encode(serializeBoundedTurtle(document.dataset)),
        "text/turtle",
        { ifMatch: document.etag },
      );
      return result;
    } catch (error) {
      if (!conflicted(error)) throw unconfirmed(error, options.listTool);
      if (attempt > 0)
        throw new EverydayToolError(
          "Someone else kept changing this at the same time, so nothing was saved. Try again in a moment.",
        );
    }
  }
}
