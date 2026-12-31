// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
import { JournalPhotoLeftError, type JournalStore, openJournal } from "@jeswr/solid-journal";
import { NO_ACCESS } from "@/lib/bin";
import type { PodSession } from "@/lib/session/pod-session";

/**
 * A failed clean-up keeps the privacy error as its cause, not the DELETE response.
 * Retain a refusal only for the matching upload. Concurrent imports may fail differently.
 */
export function photoCleanup() {
  const denied = new Set<string>();
  return {
    refused: (url: string) => denied.add(url),
    watch(store: JournalStore) {
      const attach = store.attach.bind(store);
      store.attach = async (file) => {
        try {
          return await attach(file);
        } catch (error) {
          if (error instanceof JournalPhotoLeftError && denied.delete(error.url)) {
            // Connected saves see the status. The offline queue retains only the message.
            Object.assign(error, { status: 403, message: `${NO_ACCESS} ${error.message}` });
          }
          throw error;
        }
      };
      return store;
    },
  };
}

/** Shared storage, access control and Type Index work belongs to the model package. */
export async function openJournalData(session: PodSession) {
  const cleanup = photoCleanup();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await session.fetch(input, init);
    if (response.status === 403 && init?.method === "DELETE" && !String(input).endsWith(".ttl"))
      cleanup.refused(String(input));
    return response;
  };
  return cleanup.watch(
    await openJournal(fetch, session.storageUrl, session.webId, {
      solidFixture: session.mode === "demo",
    }),
  );
}
