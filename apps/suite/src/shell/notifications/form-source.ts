// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
import type { FormReaderSession } from "@/apps/forms/lib/data/open-store";
import { formHref } from "@/apps/forms/lib/form-url";
import { knownForms, newSince, onAnswers } from "@/apps/forms/lib/seen";
import { mapConcurrent } from "@/lib/parallel";
import type { NotificationSource, SuiteNotification } from "../lib/notifications-model";

/**
 * One notice per form. The account's own, previously visited forms can have new answers.
 * Only folder metadata and the author's form title reach this source, never answer bodies.
 */
export function createFormNotificationSource(session: FormReaderSession): NotificationSource {
  const folder = new URL("forms/", session.storageUrl).href;
  return {
    id: "form-answers",
    optional: true,
    live: true,
    subscribe: (refresh) => onAnswers(session.webId, refresh),
    async list(signal) {
      signal.throwIfAborted();
      const seen = knownForms(session.webId, folder);
      if (!seen.size) return [];
      const [{ formCandidates, readCandidate }, { listedArrivals }, { answerChecks }] =
        await Promise.all([
          import("@/apps/forms/lib/data/browse"),
          import("@/apps/forms/lib/data/store"),
          import("@/apps/forms/lib/data/open-store"),
        ]);
      signal.throwIfAborted();
      const { storage, urls } = await formCandidates(session);
      // Four batches of three answer reads across all forms. Preserve
      // completed comparisons if the source deadline interrupts a refresh.
      const budget = { remaining: 12 };
      const checks = answerChecks(session);
      const items = await mapConcurrent(
        urls.filter((url) => seen.has(url)),
        async (url): Promise<SuiteNotification | undefined> => {
          signal.throwIfAborted();
          try {
            const arrivals = await listedArrivals(
              storage,
              `${url}#form`,
              true,
              undefined,
              checks,
              budget,
            );
            const since = seen.get(url);
            if (!since || !newSince(arrivals.times, since)) return;
            signal.throwIfAborted();
            const form = await readCandidate(storage, url);
            if (form.deleted) return;
            const times = await arrivals.distinct(form, signal, since.when);
            const latest = times[0];
            const count = newSince(times, since, arrivals.times);
            if (!latest || !count) return;
            const title = form.label?.trim() || "Untitled form";
            return {
              id: `forms:${url}:${latest.getTime()}:${times.filter((at) => at?.getTime() === latest.getTime()).length}:${count}`,
              app: "forms",
              kind: "system",
              title: `${count} new ${count === 1 ? "answer" : "answers"} to “${title}”`,
              createdAt: latest,
              href: `${formHref(url, folder)}&view=answers`,
              read: false,
            };
          } catch {
            // A missing or unreadable form does not hide answers for the others.
            return undefined;
          }
        },
        3,
      );
      signal.throwIfAborted();
      return items.filter((item): item is SuiteNotification => item !== undefined);
    },
  };
}
