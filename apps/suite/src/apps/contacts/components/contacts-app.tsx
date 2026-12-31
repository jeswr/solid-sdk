// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Toaster } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { sessionToast } from "@/lib/session/session-toast";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { mayLeave } from "@/shell/lib/leave-warning";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { useAppSearchItems } from "@/shell/search/search-context";
import { useShortcut } from "@/shell/shortcuts/provider";
import type { ListContact } from "../lib/list";
import {
  ContactsProvider,
  useAddressBook,
  useContactMutations,
  useContacts,
} from "../state/contacts-context";
import { decodeContactRef, encodeContactRef } from "../state/data";
import { searchItems } from "../state/search-fields";
import { UsageProvider } from "../state/use-usage";
import { ContactDetail } from "./contact-detail";
import { ContactNotices } from "./contact-load-error";
import { ContactsList } from "./contacts-list";
import { ContactsSidebar } from "./contacts-sidebar";

function MigrationBanner() {
  const { data } = useAddressBook();
  const mutations = useContactMutations();
  const [dismissed, setDismissed] = useState(false);
  const [moving, setMoving] = useState(false);
  const session = usePodSessionState();
  const notify = sessionToast(session.status === "ready" ? session.session : undefined);
  if (dismissed || !data.flat.length) return null;
  return (
    <section className="con-migration" aria-label="Contacts saved by another app">
      <p>
        {data.flat.length === 1
          ? "Another app saved 1 contact outside your address book"
          : `Another app saved ${data.flat.length} contacts outside your address book`}
      </p>
      <Button
        variant="outline"
        size="sm"
        disabled={moving}
        onClick={() => {
          setMoving(true);
          void mutations
            .migrate()
            .then(({ moved, failed }) => {
              notify(
                failed
                  ? `${moved} moved. We couldn't confirm ${failed} ${failed === 1 ? "move" : "moves"}. Check your address book before trying again.`
                  : moved === 1
                    ? "1 contact moved into your address book."
                    : `${moved} contacts moved into your address book.`,
              );
            })
            // The controller says why the address book couldn't be made.
            .catch(() => {})
            .finally(() => setMoving(false));
        }}
      >
        {moving ? "Moving…" : data.flat.length === 1 ? "Move it here" : "Move them here"}
      </Button>
      <button
        type="button"
        className="con-icon"
        aria-label="Dismiss this message"
        onClick={() => setDismissed(true)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </section>
  );
}
/** Lets the header's box list matching people while someone types. */
function HeaderSearch() {
  const { contacts, bookUrl: address, status } = useContacts();
  const session = usePodSessionState();
  const webId = session.status === "ready" ? session.session.webId : "";
  const bookUrl = status === "ready" ? address : undefined;
  const items = useMemo(
    () => (bookUrl ? searchItems(contacts, bookUrl, webId) : undefined),
    [contacts, bookUrl, webId],
  );
  useAppSearchItems(webId, "contacts", items);
  return null;
}
/** Inside the frame, where the suite's keyboard shortcuts are. */
function NewContactKey({ when, run }: { when: boolean; run(): void }) {
  useShortcut({
    id: "contacts.new",
    keys: "c",
    label: "New contact",
    group: "Contacts",
    run,
    when: () => when && !isShortcutLayerTarget(document.activeElement),
  });
  return null;
}
function ContactsChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname().replace(/\/+$/, "");
  const router = useRouter();
  const params = useSearchParams();
  const state = useAddressBook();
  const match = /^\/contacts\/c\/([^/]+)$/.exec(pathname);
  const ref = match?.[1];
  const adding = pathname === "/contacts/new" || pathname === "/contacts/scan";
  const formRoute = adding || /^\/contacts\/c\/[^/]+\/edit$/.test(pathname);
  const [wide, setWide] = useState(false);
  const returnPath = useRef("/contacts");
  const openedId = useRef<string | null>(null);
  // The list filters while someone types. The address follows once they pause, so that going back
  // and reloading find the same list.
  const sought = params.get("q") ?? "";
  const [typed, setTyped] = useState<string>();
  const written = useRef(sought);
  /** What Enter was last pressed for. Going to a search from a link counts too. */
  const entered = useRef(sought);
  /** The search that typing put in the address, until something else is gone to. */
  const following = useRef<string>(undefined);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Puts what was typed in the address, while that is still to be done. */
  const unwritten = useRef<() => void>(undefined);
  const forget = useCallback(() => {
    clearTimeout(pause.current);
    unwritten.current = undefined;
  }, []);
  // Whatever someone does next may go elsewhere, so the address is written first: afterwards it
  // would take them back to the list.
  useEffect(() => {
    const write = (event: Event) => {
      if (
        event instanceof KeyboardEvent &&
        event.key !== "Escape" &&
        event.target instanceof HTMLInputElement
      )
        return;
      const run = unwritten.current;
      forget();
      run?.();
    };
    // Back can come before the page has caught up with the search it leaves, which would then stay
    // in the box: nothing else would tell that the address changed.
    const back = () => {
      forget();
      following.current = undefined;
      const q = new URLSearchParams(window.location.search).get("q") ?? "";
      if (q === written.current) return;
      written.current = q;
      setTyped(undefined);
    };
    addEventListener("click", write, true);
    addEventListener("keydown", write, true);
    addEventListener("popstate", back);
    return () => {
      forget();
      removeEventListener("click", write, true);
      removeEventListener("keydown", write, true);
      removeEventListener("popstate", back);
    };
  }, [forget]);
  useEffect(() => {
    // Another address than the one written here: that one says what to look for.
    if (sought === written.current) return;
    written.current = sought;
    following.current = undefined;
    forget();
    setTyped(undefined);
  }, [sought, forget]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Another page is the trigger.
  useEffect(() => {
    forget();
    following.current = undefined;
  }, [pathname]);
  const restoreFocus = useRef(false);
  const listHost = useRef<HTMLDivElement>(null);
  /** The best match of the search in the list, once it is shown. */
  const bestMatch = useRef<ListContact>(undefined);
  /** The address's own choices, with this to look for. */
  const withQuery = (text: string) => {
    const next = new URLSearchParams(params.toString());
    const q = text.trim();
    if (q) next.set("q", q);
    else next.delete("q");
    written.current = q;
    return next.toString() && `?${next}`;
  };
  /**
   * Another search of the same list. One search is one step to go back from, however long someone
   * pauses while typing it: the address follows the typing, and Enter ends it.
   */
  const searchFor = (text: string, typing: boolean) => {
    const same = following.current !== undefined && following.current === written.current;
    const href = pathname + withQuery(text);
    following.current = typing ? text.trim() : undefined;
    if (href === pathname + window.location.search) return;
    // An open card has its own way back to the list.
    if (same || basePath !== pathname) window.history.replaceState(null, "", href);
    else window.history.pushState(null, "", href);
  };
  const open = (contact: ListContact) => {
    openedId.current = contact.id;
    forget();
    const query = withQuery(typed ?? sought);
    returnPath.current = basePath + query;
    router.push(`/contacts/c/${encodeContactRef(state.bookUrl, contact.id)}${query}`);
  };
  useEffect(() => {
    const query = matchMedia("(min-width: 1024px)");
    const change = () => setWide(query.matches);
    change();
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  const listRoute =
    pathname === "/contacts" ||
    pathname === "/contacts/starred" ||
    pathname === "/contacts/frequent" ||
    pathname.startsWith("/contacts/label/");
  if (listRoute) returnPath.current = pathname + (params.toString() ? `?${params.toString()}` : "");
  if (adding) returnPath.current = "/contacts";
  const basePath: string =
    ref || formRoute ? (returnPath.current.split("?")[0] as string) : pathname;
  // biome-ignore lint/correctness/useExhaustiveDependencies: Another view is the trigger.
  useEffect(() => {
    forget();
    setTyped(undefined);
  }, [basePath]);
  const close = () => {
    restoreFocus.current = true;
    router.push(returnPath.current);
  };
  /** The contact is gone, so going back must not return to its card. */
  const leave = () => {
    restoreFocus.current = true;
    router.replace(returnPath.current);
  };
  // Route completion makes the mobile list visible. Its virtual rows may arrive (or be replaced)
  // after layout, and a hidden row ignores focus(); keep retrying by identity until focus has
  // stuck for a few frames, without stealing focus the user has since moved elsewhere.
  useEffect(() => {
    const host = listHost.current;
    if (!listRoute || !restoreFocus.current || !host) return;
    let frame = 0;
    let attempts = 0;
    let settled = 0;
    let waitingForRow = false;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let focused: HTMLElement | undefined;
    const observer = new MutationObserver(() => {
      settled = 0;
      schedule();
    });
    function find() {
      const person = [...(host?.querySelectorAll<HTMLElement>("[data-contact-id]") ?? [])].find(
        (element) => element.dataset.contactId === openedId.current,
      );
      waitingForRow = !!openedId.current && !person;
      return (
        person?.closest<HTMLElement>("[data-collection-item]") ??
        host?.querySelector<HTMLElement>("[data-collection-item][tabindex='0']") ??
        host?.querySelector<HTMLElement>("[data-collection-item]") ??
        // Nobody is listed: what the empty list offers. The + above it isn't shown everywhere.
        host?.querySelector<HTMLElement>(
          ".con-list .suite-async-state button, .con-list .suite-async-state a",
        ) ??
        host?.querySelector<HTMLElement>(".con-list button, .con-list a")
      );
    }
    function movedElsewhere() {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || active === focused) return false;
      // The shell puts focus on the page itself when the card that had it goes away.
      if (active.contains(host)) return false;
      // Inside the list, only a different element than the one we focused is a user move.
      if (host?.contains(active)) return focused !== undefined;
      return active.isConnected && (active.checkVisibility?.() ?? true);
    }
    function stop() {
      restoreFocus.current = false;
      clearTimeout(deadline);
      observer.disconnect();
      cancelAnimationFrame(frame);
      frame = 0;
    }
    function attempt() {
      frame = 0;
      if (movedElsewhere()) return stop();
      const target = find();
      // No row yet: wait for the list to render (the observer reschedules on mutation).
      if (!target) return;
      if (document.activeElement !== target) {
        settled = 0;
        target.focus({ preventScroll: true });
      }
      focused = target;
      if (document.activeElement === target) settled += 1;
      attempts += 1;
      if (attempts > 120) return stop();
      if (settled >= 3) {
        // A fallback can be stable while the virtual table is still measuring.
        // Wait for mutations, without polling or moving focus after a user action.
        if (waitingForRow) deadline ??= setTimeout(stop, 2000);
        else stop();
        return;
      }
      schedule();
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(attempt);
    }
    observer.observe(host, { childList: true, subtree: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(deadline);
      observer.disconnect();
    };
  }, [listRoute]);
  useEffect(() => {
    if (!ref) return;
    const key = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("[role='alertdialog']") &&
        !(event.target as HTMLElement).closest("[role='combobox'][aria-expanded='true']")
      ) {
        event.preventDefault();
        close();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  let openId: string | undefined;
  try {
    if (ref) openId = `${decodeContactRef(state.bookUrl, ref)}#this`;
  } catch {
    /* An invalid link opens the not-found card, and marks no row. */
  }
  const detail = ref ? (
    <ContactDetail contactRef={ref} onClose={close} onDeleted={leave} />
  ) : undefined;
  const awaitingChoice = state.awaitingChoice;
  const filter = (text: string) => {
    setTyped(text);
    forget();
    // Another search: its first Enter keeps to the matches.
    if (text.trim() !== entered.current) entered.current = "";
    // The address changes before the router renders it. Typing the previous
    // search again in that gap must put it back in the address as well.
    if (text.trim() === written.current) return;
    const write = () => {
      unwritten.current = undefined;
      searchFor(text, true);
      returnPath.current = basePath + withQuery(text);
    };
    unwritten.current = write;
    pause.current = setTimeout(write, 400);
  };
  return (
    <AppFrame
      app="contacts"
      flush
      sidebar={<ContactsSidebar />}
      search={{
        placeholder: "Search Contacts",
        action: basePath,
        scopeLabel: "Contacts",
        query: typed ?? sought,
        ...(formRoute ? {} : { onChange: filter }),
        suggest: true,
        onSubmit: (q) => {
          if (formRoute && !mayLeave()) return;
          forget();
          // Enter keeps to the matches; Enter again opens the first of them.
          const again = q && q === entered.current;
          entered.current = q;
          if (again && bestMatch.current) open(bestMatch.current);
          else {
            // Going to another search of the same list through the router asks the server for the
            // page, and on a label the address book then loads again.
            if (basePath !== pathname) router.push(basePath + withQuery(q));
            else searchFor(q, false);
          }
        },
      }}
      details={wide ? detail : undefined}
      onDetailsClose={close}
    >
      <HeaderSearch />
      <NewContactKey when={!formRoute} run={() => router.push("/contacts/new")} />
      <div className="con-app">
        <div className="con-save" role="status" aria-live="polite">
          {state.saving ? "Saving…" : ""}
        </div>
        <ContactNotices />
        {state.offline && (
          <section className="con-migration" aria-label="Offline copy">
            <p>
              You're offline. These are the contacts saved on this device. You can add, edit, label
              and delete contacts; other changes can be made when you reconnect.
            </p>
            <Button variant="outline" onClick={() => void state.retry()}>
              Try again
            </Button>
          </section>
        )}
        {state.queued !== undefined && (
          <section className="con-queued-bar" aria-label="Changes on this device">
            <p className="con-queued" role="status">
              {state.queued === 1
                ? "1 change waits on this device"
                : `${state.queued} changes wait on this device`}
              {awaitingChoice
                ? " for review."
                : state.queuedOffline
                  ? " and will be saved when you're back online."
                  : state.saving
                    ? state.queued === 1
                      ? " and is being saved."
                      : " and are being saved."
                    : ": your contacts couldn't be saved yet."}
            </p>
            {!state.queuedOffline && !state.saving && !awaitingChoice && (
              <Button variant="outline" size="sm" onClick={() => void state.retry()}>
                Try again
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={state.saving}
              onClick={() => {
                if (
                  window.confirm(
                    state.queued === 1
                      ? "Discard the change waiting on this device? It won't be saved."
                      : `Discard the ${state.queued} changes waiting on this device? They won't be saved.`,
                  )
                )
                  state.discardQueued();
              }}
            >
              Discard
            </Button>
          </section>
        )}
        {(listRoute || ref || (formRoute && wide)) && (
          <>
            <div
              ref={listHost}
              className={ref && !wide ? "con-list-host con-hidden" : "con-list-host"}
            >
              <MigrationBanner />
              <ContactsList
                path={basePath}
                query={typed ?? sought}
                openId={openId}
                onOpen={open}
                bestMatch={bestMatch}
              />
            </div>
            {!wide && detail}
          </>
        )}
        {!listRoute && !ref && children}
      </div>
    </AppFrame>
  );
}
export function ContactsApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <ContactsProvider>
          <UsageProvider>
            <ContactsChrome>{children}</ContactsChrome>
          </UsageProvider>
        </ContactsProvider>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
