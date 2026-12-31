// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { appFolder, appFolderFetch } from "@/lib/app-folder";
import { usePodSessionState } from "@/lib/session/pod-session";
import { sessionToast } from "@/lib/session/session-toast";
import { useDateRefresh } from "@/lib/use-date-format";
import { reportAppQueue } from "@/shell/lib/app-queues";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { sectionContacts } from "../lib/list";
import { ContactsController, type ContactsData } from "./controller";
import {
  contactLabels,
  decodeContactRef,
  forgetStars,
  readStars,
  shownLabels,
  starredContacts,
  starsKey,
  toggleStar,
} from "./data";
import { browserIntentStorage } from "./journal";
import { dismissedKey, dismissGroup, findDuplicates, keepDismissed, readDismissed } from "./merge";
import { NotDuplicatesFile } from "./not-duplicates";
import { ContactsReadCache, contactsCacheKey } from "./offline-cache";
import { ContactsOutbox, contactsOutboxKey } from "./outbox";
import { searchableContact, withLabels } from "./search-fields";

function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null; /* Private browsing may block it. */
  }
}

const Context = createContext<ContactsController | null>(null);
interface Starred {
  stars: ReadonlySet<string>;
  toggle(id: string): void;
  /** Stars the kept contact if a merged-away one was starred. Returns the undo. */
  merge(kept: string, others: readonly string[]): () => void;
}
const StarsContext = createContext<Starred>({
  stars: new Set(),
  toggle: () => {},
  merge: () => () => {},
});
const DismissedContext = createContext<{
  dismissed: ReadonlySet<string>;
  dismiss(contactIds: readonly string[]): void;
}>({ dismissed: new Set(), dismiss: () => {} });
export function ContactsProvider({ children }: { children: ReactNode }) {
  const session = usePodSessionState();
  // Settings > Offline ("Keep my recent items available offline") also governs this copy. While
  // the account's settings are still loading it is unknown (null), and nothing is written yet.
  const preferences = useOptionalPreferences();
  const keepOffline = !preferences
    ? true
    : preferences.ready
      ? preferences.preferences.offline
      : null;
  const connection = useConnectionState();
  // Read at fetch time: the saved copy stands in only while the device is known to be offline.
  const latestConnection = useRef(connection);
  latestConnection.current = connection;
  const cache = useMemo(
    () =>
      session.status === "ready"
        ? new ContactsReadCache(
            browserStorage(),
            contactsCacheKey(session.session.webId, session.session.storageUrl),
            {
              enabled: null,
              offline: () =>
                latestConnection.current !== "online" || globalThis.navigator?.onLine === false,
            },
          )
        : null,
    [session],
  );
  useEffect(() => {
    if (keepOffline !== null) cache?.setEnabled(keepOffline);
  }, [cache, keepOffline]);
  const controller = useMemo(() => {
    if (session.status !== "ready") return null;
    const pod = session.session;
    const notify = sessionToast(pod);
    const controller = new ContactsController(
      appFolderFetch(pod, "contacts"),
      session.session.storageUrl,
      session.session.webId,
      (message) => notify.error(message, { duration: Infinity }),
      browserIntentStorage,
      (token) => {
        const url = "queued" in token ? token.url : token.person.url;
        const { people, trash } = controller.getSnapshot().data;
        const name =
          trash.find(({ data }) => data.original === url)?.data.contact.name ??
          people.find((person) => person.url === url)?.data.name;
        notify(name ? `Deleted '${name}'` : "Contact deleted", {
          duration: 10_000,
          ...("queued" in token
            ? { description: "It moves to Trash once your changes are saved." }
            : {}),
          action: {
            label: "Undo",
            onClick: () => {
              void controller.undo(token).catch(() => {});
            },
          },
        });
      },
      cache,
      new ContactsOutbox(
        browserStorage(),
        contactsOutboxKey(session.session.webId, session.session.storageUrl),
      ),
      (folder) => appFolder(pod, "contacts", folder).prepare(),
      pod.mode === "demo" ? "book.ttl" : "index.ttl",
    );
    return controller;
  }, [session, cache]);
  // Photos shown during this visit are let go of when it ends.
  useEffect(() => () => controller?.photos.clear(), [controller]);
  // Back online: replace the saved copy with the pod's contacts (and resume pending changes).
  // Gone offline after a load failed (before the shell noticed): try again from the saved copy.
  useEffect(() => {
    controller?.setOnline(connection !== "offline");
    const snapshot = controller?.getSnapshot();
    if (connection === "online" && snapshot?.offline) void controller?.refresh();
    if (connection === "offline" && (snapshot?.status === "error" || snapshot?.refreshError))
      void controller?.refresh();
  }, [connection, controller]);
  // The shell's sync status counts the changes waiting in Contacts' own queue.
  useEffect(() => {
    if (!controller) return;
    let release = reportAppQueue("contacts", controller.queuedItems());
    const unsubscribe = controller.subscribe(() => {
      release = reportAppQueue("contacts", controller.queuedItems());
    });
    return () => {
      unsubscribe();
      release();
    };
  }, [controller]);
  const [stars, setStars] = useState<ReadonlySet<string>>(new Set());
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // Consecutive dismissals before a re-render must build on each other.
  const latestDismissed = useRef(dismissed);
  latestDismissed.current = dismissed;
  // The choices this person made on other devices, joined with those made here.
  const choices = useMemo(
    () =>
      session.status === "ready"
        ? new NotDuplicatesFile(session.session.fetch, session.session.storageUrl)
        : null,
    [session],
  );
  const joinDismissed = useCallback(() => {
    if (!choices || session.status !== "ready") return;
    const { webId } = session.session;
    void choices.join(latestDismissed.current).then(
      (all) => {
        const joined = new Set([...all, ...latestDismissed.current]);
        if (joined.size === latestDismissed.current.size) return;
        latestDismissed.current = joined;
        setDismissed(joined);
        try {
          keepDismissed(localStorage, webId, joined);
        } catch {
          /* They are read again on the next visit. */
        }
      },
      () => {
        /* What was chosen here stays on this device, and joins the rest on the next visit. */
      },
    );
  }, [choices, session]);
  useEffect(() => {
    if (session.status !== "ready" || !controller) return;
    const { session: pod } = session;
    const syncStars = () => {
      try {
        setStars(readStars(localStorage, pod.webId));
      } catch {
        setStars(new Set());
      }
    };
    const syncDismissed = () => {
      try {
        latestDismissed.current = readDismissed(localStorage, pod.webId);
      } catch {
        latestDismissed.current = new Set();
      }
      setDismissed(latestDismissed.current);
    };
    syncStars();
    syncDismissed();
    void controller.refresh();
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = pod.subscribe((url) => {
      // The controller reads what it writes itself.
      if (controller.isWriting(url)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        void controller.refresh();
      }, 60);
    });
    const sync = (event: StorageEvent) => {
      if (event.key === starsKey(pod.webId)) syncStars();
      if (event.key === dismissedKey(pod.webId)) syncDismissed();
      if (event.key === contactsOutboxKey(pod.webId, pod.storageUrl)) controller.outboxChanged();
      if (event.key?.startsWith(`solid-suite:contacts:intent:${encodeURIComponent(pod.webId)}:`)) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          void controller.refresh();
        }, 60);
      }
    };
    addEventListener("storage", sync);
    return () => {
      unsubscribe();
      clearTimeout(timer);
      removeEventListener("storage", sync);
    };
  }, [session, controller]);
  if (session.status === "signed-out") return <p role="status">Sign in to open your Contacts</p>;
  if (session.status === "error")
    return <div role="alert">This browser couldn't open the demo pod's storage.</div>;
  if (!controller || session.status !== "ready") return <div role="status">Opening Contacts…</div>;
  const { webId } = session.session;
  /** Change what only this device keeps. */
  const toggleLocal = (id: string) => {
    try {
      // Start from what is stored now: a merge can finish long after the stars it was given.
      setStars(toggleStar(localStorage, webId, readStars(localStorage, webId), id));
    } catch {
      toast.error("This browser could not save your starred contacts.");
    }
  };
  const starred = (id: string) => {
    try {
      return readStars(localStorage, webId).has(id);
    } catch {
      return false;
    }
  };
  return (
    <Context value={controller}>
      <StarsContext
        value={{
          stars,
          toggle: (id) => {
            const { groups } = controller.getSnapshot().data;
            if (!starredContacts(groups, stars).has(id))
              void controller.star([id]).then((kept) => {
                // Not in the address book yet: kept on this device until it can be.
                if (!kept.length && !starred(id)) toggleLocal(id);
              });
            else {
              if (starred(id)) toggleLocal(id);
              void controller.unstar(id).catch(() => {});
            }
          },
          merge: (kept, others) => {
            // A star in the address book goes with the labels that the merge joins.
            if (starred(kept) || !others.some(starred)) return () => {};
            toggleLocal(kept);
            return () => {
              if (starred(kept)) toggleLocal(kept);
            };
          },
        }}
      >
        <DeviceKeeper
          controller={controller}
          connected={connection !== "offline"}
          stars={stars}
          onReady={joinDismissed}
          onKept={(ids) => {
            try {
              setStars(forgetStars(localStorage, webId, ids));
            } catch {
              /* The copy on this device stays, which changes nothing. */
            }
          }}
        />
        <DismissedContext
          value={{
            dismissed,
            dismiss: (contactIds) => {
              try {
                latestDismissed.current = dismissGroup(
                  localStorage,
                  session.session.webId,
                  latestDismissed.current,
                  contactIds,
                );
                setDismissed(latestDismissed.current);
              } catch {
                toast.error("This browser could not remember that these contacts are different.");
              }
              joinDismissed();
            },
          }}
        >
          {/* What is open belongs to one account: a file being imported never moves to another. */}
          <Fragment key={JSON.stringify([webId, session.session.storageUrl])}>{children}</Fragment>
        </DismissedContext>
      </StarsContext>
    </Context>
  );
}
/** How long after the contacts are shown the choices made on other devices are read. */
const OTHER_DEVICES_DELAY = 500;
/** Once the pod can take what only this device has: moves stars to the address book, and `onReady`. */
function DeviceKeeper({
  controller,
  connected,
  stars,
  onReady,
  onKept,
}: {
  controller: ContactsController;
  connected: boolean;
  stars: ReadonlySet<string>;
  /** The address book is open and the pod can be reached. */
  onReady(): void;
  onKept(ids: readonly string[]): void;
}) {
  const { status, data } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const ready = connected && status === "ready" && data.book !== null;
  const waiting = useRef(stars);
  waiting.current = stars;
  const kept = useRef(onKept);
  kept.current = onKept;
  const opened = useRef(onReady);
  opened.current = onReady;
  // Once per visit and connection: an address book that refuses them isn't asked over and over.
  useEffect(() => {
    if (!ready) return;
    void controller.star([...waiting.current]).then((ids) => {
      if (ids.length) kept.current(ids);
    });
    // Not part of opening Contacts, so it waits its turn.
    const timer = setTimeout(() => opened.current(), OTHER_DEVICES_DELAY);
    return () => clearTimeout(timer);
  }, [ready, controller]);
  return null;
}
/** The same data with the labels a person manages, worked out once for everything that reads it. */
const shown = new WeakMap<ContactsData, ContactsData>();
function withShownLabels(data: ContactsData): ContactsData {
  let result = shown.get(data);
  if (!result) {
    const groups = shownLabels(data.groups);
    result = groups.length === data.groups.length ? data : { ...data, groups };
    shown.set(data, result);
  }
  return result;
}
function useController() {
  useDateRefresh();
  const controller = useContext(Context);
  if (!controller) throw new Error("ContactsProvider required");
  return controller;
}
export function useAddressBook() {
  const controller = useController();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  return {
    ...state,
    data: withShownLabels(state.data),
    /** With the label that keeps the stars, so that an exported file has them too. */
    allGroups: state.data.groups,
    book: state.data.book,
    /** Where the address book is, or will be: the first change makes it. */
    bookUrl: controller.addressBookUrl,
    canSelectBook: controller.canSelectBook,
    selectBook: (url: string) => controller.selectBook(url),
    retry: () => controller.refresh(),
    discardQueued: () => controller.discardQueued(),
  };
}
export function useGroups() {
  return useAddressBook().data.groups;
}
export function useContacts() {
  const state = useAddressBook();
  const people = useMemo(() => state.data.people.map(searchableContact), [state.data.people]);
  const contacts = useMemo(
    () => withLabels(people, state.data.groups),
    [people, state.data.groups],
  );
  return {
    ...state,
    contacts,
    sections: useMemo(() => sectionContacts(contacts), [contacts]),
    labels: (id: string) => contactLabels(id, state.data.groups),
  };
}
export function useContact(ref: string) {
  const state = useAddressBook();
  let url: string | undefined;
  try {
    url = decodeContactRef(state.bookUrl, ref);
  } catch {
    /* Invalid references render the not-found state without fetching. */
  }
  return { ...state, contact: state.data.people.find((person) => person.url === url) };
}
export function useContactMutations() {
  return useController();
}
/** Likely duplicate groups over the visible (optimistic) people, minus dismissed pairs. */
export function useDuplicates() {
  const { data } = useAddressBook();
  const { dismissed, dismiss } = useContext(DismissedContext);
  const groups = useMemo(() => findDuplicates(data.people, dismissed), [data.people, dismissed]);
  return { groups, dismiss };
}
const nothing = () => () => {};
export function useStarred() {
  const starred = useContext(StarsContext);
  const controller = useContext(Context);
  const groups = useSyncExternalStore(
    controller?.subscribe ?? nothing,
    () => controller?.getSnapshot().data.groups,
    () => undefined,
  );
  const stars = useMemo(
    () => (groups ? starredContacts(groups, starred.stars) : starred.stars),
    [groups, starred.stars],
  );
  return { ...starred, stars };
}
