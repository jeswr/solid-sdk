// AUTHORED-BY Claude Opus 5.6
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import type { NotificationSource, SuiteNotification } from "@/shell/lib/notifications-model";
import { formHref } from "../form-url";
import { newest, newSince, readNotes } from "../new-answers";
import { openStorage } from "./open-store";
import { createFormsStore } from "./store";

type Person = Pick<PodSession, "mode" | "webId" | "storageUrl" | "fetch">;

/**
 * "2 new answers to …" in the suite's notifications, for the open forms noted on this device. Only
 * the folder is listed: no answer is read here, and nothing anyone wrote in one is shown.
 */
export function createAnswerNotices(person: Person): NotificationSource {
  const formsFolder = new URL("forms/", person.storageUrl).href;
  let store: ReturnType<typeof open> | undefined;
  const open = async () =>
    createFormsStore({
      storage: await openStorage(person),
      formsFolder,
      copiesFolder: () => Promise.reject(new Error("Nothing is kept from here")),
    });
  return {
    id: "form-answers",
    optional: true,
    async list(signal) {
      const forms = Object.entries(readNotes(person.webId)).filter(
        ([shape, { open }]) => open && shape.startsWith(formsFolder),
      );
      if (!forms.length) return [];
      store ??= open();
      const opened = await store.catch((error) => {
        store = undefined;
        throw error;
      });
      const notices = await mapConcurrent(
        forms,
        async ([shape, { title, seen }]): Promise<SuiteNotification[]> => {
          signal.throwIfAborted();
          // One folder that can't be listed must not hide what arrived in the others.
          const arrived = await opened.arrivals(shape).catch(() => []);
          const count = newSince(seen, arrived);
          if (!count) return [];
          const latest = newest(arrived);
          const url = shape.replace(/#.*$/, "");
          return [
            {
              // A later answer makes it unread again.
              id: `form-answers:${shape}:${latest}`,
              kind: "system",
              app: "forms",
              category: "answers",
              target: { id: url, title },
              title: `${count === 1 ? "A new answer" : `${count} new answers`} to “${title}”`,
              href: `${formHref(url, formsFolder)}&view=answers`,
              createdAt: new Date(latest),
              read: false,
            },
          ];
        },
        4,
      );
      return notices.flat();
    },
  };
}
