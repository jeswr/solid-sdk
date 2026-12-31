// AUTHORED-BY Codex GPT-6
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { PodSession } from "@/lib/session/types";
import { canTell, tellShared } from "@/lib/shared/tell";
import {
  bounded,
  SAVE_RELOAD_TIMEOUT_MS,
  SAVE_WRITE_TIMEOUT_MS,
} from "../../../shell/share/bounded";
import { createSolidDriveClient, nameOf } from "../lib/client/client";
import { changeKey } from "../lib/documents/audience";
import {
  applyToDocuments,
  checkAudienceDocuments,
  type DocumentBatch,
  sharingSession,
} from "../lib/documents/folder-sharing";
import { retryEntries } from "./folder-retries";
import { type Placement, savePlacementRetry, updatePlacement } from "./placement-offers";

/** A retry covers only the failed pairs. Each person hears once, after a confirmed grant. */
export async function sharePlacement(
  session: PodSession,
  offer: Placement,
  selected: ReadonlySet<string>,
  notify: boolean,
) {
  if (offer.busy || !offer.audience) return;
  const batches: DocumentBatch[] =
    offer.retry ??
    [...offer.audience.people, ...offer.audience.choices]
      .filter((change) => selected.has(changeKey(change)))
      .map((change) => ({ change, documents: offer.documents }));
  const client = createSolidDriveClient({
    storageUrl: session.storageUrl,
    webId: session.webId,
    fetch: createPodScopedFetch(session.storageUrl, { fetch: session.fetch }),
    provision: false,
  });
  const retry: DocumentBatch[] = [];
  const inviting = new Map(offer.inviting);
  const told = new Set(offer.told);
  const missed = [...offer.missed];
  const remaining = new Set(offer.remaining);
  updatePlacement(offer, { busy: true, notify, preflightError: undefined });
  if (!offer.retry) {
    try {
      for (const [index, { change, documents }] of batches.entries()) {
        if (!change.kind) continue;
        const checked = await bounded(
          (signal) =>
            checkAudienceDocuments(session, client, offer.folder, change, documents, signal),
          SAVE_WRITE_TIMEOUT_MS,
          "Document access check",
        );
        for (const message of checked.remaining) remaining.add(message);
        batches[index] = { change, documents: checked.documents };
      }
    } catch (error) {
      updatePlacement(offer, {
        busy: false,
        preflightError:
          error instanceof Error
            ? `Couldn't verify document access. ${error.message}`
            : "Couldn't verify document access. Nothing was changed.",
      });
      return;
    }
  }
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
            told: entries.flatMap(({ webId }) => (webId && told.has(webId) ? [webId] : [])),
            inviting: Object.fromEntries(
              entries.flatMap(({ webId, files }) =>
                webId
                  ? [
                      [
                        webId,
                        files.flatMap(([, url]) =>
                          url && inviting.get(webId)?.has(url) ? [url] : [],
                        ),
                      ],
                    ]
                  : [],
              ),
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
    const asked = new Set(webId ? inviting.get(webId) : undefined);
    if (webId) inviting.set(webId, asked);
    const result = await bounded(
      (signal) =>
        applyToDocuments(session, client, offer.folder, batch, signal, asked, {
          placement: true,
          retry: !!offer.retry,
        }),
      SAVE_WRITE_TIMEOUT_MS,
      "Document sharing",
    ).catch(() => undefined);
    if (!result) {
      retry.push(batch);
      remember(index + 1);
      continue;
    }
    if (result.failed.length) retry.push({ change: batch.change, documents: result.failed });
    for (const message of result.remaining) remaining.add(message);
    if (!webId) {
      remember(index + 1);
      continue;
    }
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
  updatePlacement(offer, { busy: false, retry, inviting, told, missed, remaining: [...remaining] });
}
