// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/types";
import { canTell, tellShared } from "@/lib/shared/tell";
import {
  bounded,
  SAVE_RELOAD_TIMEOUT_MS,
  SAVE_WRITE_TIMEOUT_MS,
} from "../../../shell/share/bounded";
import { sharingSaved } from "../../docs/hooks/use-shared-label";
import { createSolidDriveClient, nameOf } from "../lib/client/client";
import {
  applyToDocuments,
  type DocumentBatch,
  sharingSession,
} from "../lib/documents/folder-sharing";
import { retryEntries } from "./folder-retries";
import {
  currentPlacement,
  type Placement,
  savePlacementRetry,
  updatePlacement,
} from "./placement-offers";

/** A retry covers only the failed pairs. Each person hears once, after a confirmed grant. */
export async function sharePlacement(
  session: PodSession,
  offer: Placement,
  selected: ReadonlySet<string>,
  notify: boolean,
) {
  if (
    offer.busy ||
    !offer.audience ||
    session.active?.() === false ||
    currentPlacement(session) !== offer
  )
    return;
  const batches =
    offer.retry ??
    offer.audience.people
      .filter((person) => selected.has(person.webId))
      .map((change) => ({ change, documents: offer.documents }));
  const client = createSolidDriveClient({
    storageUrl: session.storageUrl,
    webId: session.webId,
    fetch: createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
    provision: false,
  });
  const retry: DocumentBatch[] = [];
  const refresh = new Set<string>();
  const inviting = new Map(offer.inviting);
  const told = new Set(offer.told);
  const missed = [...offer.missed];
  updatePlacement(offer, { busy: true, notify });
  // The dialog works through one person at a time. Before moving on, store
  // only the unfinished pairs. Reserve the single notice before sending it:
  // a lost response must not make retry send it twice.
  const remember = (from: number) => {
    const entries = retryEntries([...retry, ...batches.slice(from)]);
    savePlacementRetry(
      session,
      entries.length
        ? {
            folder: offer.folder,
            entries,
            notify,
            told: entries.filter(({ webId }) => told.has(webId)).map(({ webId }) => webId),
            inviting: Object.fromEntries(
              entries.map(({ webId, files }) => [
                webId,
                files.flatMap(([, url]) => (url && inviting.get(webId)?.has(url) ? [url] : [])),
              ]),
            ),
          }
        : undefined,
    );
  };
  remember(0);
  for (const [index, batch] of batches.entries()) {
    const {
      change: { webId, role },
    } = batch;
    const asked = new Set(inviting.get(webId));
    inviting.set(webId, asked);
    const result = await bounded(
      (signal) => applyToDocuments(session, client, offer.folder, batch, signal, asked),
      SAVE_WRITE_TIMEOUT_MS,
      "Document sharing",
    ).catch(() => undefined);
    // A lost reply can still leave a grant in place. Recheck each affected
    // Docs row once, even when the folder contains several recipients.
    for (const { app, url } of batch.documents)
      if (app === "docs" && !result?.unconfirmed?.includes(url)) refresh.add(url);
    if (!result) {
      retry.push(batch);
      remember(index + 1);
      continue;
    }
    if (result.failed.length)
      retry.push({
        change: batch.change,
        documents: result.failed,
        ...(result.unconfirmed && { unconfirmed: result.unconfirmed }),
      });
    const send = role && result.added.length && notify && canTell(session) && !told.has(webId);
    if (send) told.add(webId);
    remember(index + 1);
    if (!role || !send) continue;
    const one = offer.documents.length === 1 ? offer.documents[0] : undefined;
    const failures = await bounded(
      (signal) =>
        tellShared(sharingSession(session, signal), {
          url: one?.url ?? offer.folder,
          name: one?.name ?? nameOf(offer.folder),
          role,
          people: [webId],
        }),
      SAVE_RELOAD_TIMEOUT_MS,
      "Notification",
    ).catch(() => [webId]);
    missed.push(...failures);
  }
  for (const url of refresh) sharingSaved(session, url);
  updatePlacement(offer, { busy: false, retry, inviting, told, missed });
}
