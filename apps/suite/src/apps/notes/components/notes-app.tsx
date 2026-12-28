// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Dialog, DialogContent, DialogTitle, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { lazyEditor } from "@/components/lazy-editor";
import { decodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { useCreateIntent } from "@/shell/create-intent";
import { ShortcutsProvider } from "@/shell/shortcuts/provider";
import { useConnectionState } from "@/shell/sync/connection-state";
import { noteChoices } from "../lib/links";
import type { NoteFailure, StoredNote } from "../lib/model/store";
import { noteSearchHref, parseNoteSearch } from "../lib/search-filters";
import { noteHref, noteLink } from "../lib/shared-note";
import { focusCapture } from "../state/focus-capture";
import { NotesBehind, NotesProvider, useNotesContext } from "../state/notes-context";
import { useNoteReminders } from "../state/reminders";
import { NoteFailures } from "./note-failures";
import { NotesGrid } from "./notes-grid";
import { NotesDeviceStatus, NotesLoadError, NotesMissingState, NotesUnread } from "./notes-states";
import { SharedNotes } from "./shared-notes";
import { NotesSidebar } from "./sidebar";
import { WaitingElsewhere } from "./waiting-elsewhere";

function OpeningNote({ title }: { title?: string }) {
  const { closeNote } = useNotesContext();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeNote();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{title ?? "Opening note…"}</DialogTitle>
        {title && <Button onClick={() => location.reload()}>Reload</Button>}
        <Button variant="outline" onClick={closeNote}>
          Back to Notes
        </Button>
      </DialogContent>
    </Dialog>
  );
}
const NoteDialog = lazyEditor(async () => (await import("./note-dialog")).NoteDialog, OpeningNote);
const SharedNote = lazyEditor(
  async () => (await import("./shared-note")).SharedNote,
  ({ title }) => (
    <div className="notes-workspace" role="alert">
      <h1>{title}</h1>
      <Button onClick={() => location.reload()}>Reload</Button>
    </div>
  ),
);
const purged = new Set<string>();
function NotesRoutes() {
  const route = useRoutePathname();
  const search = useSearchParams().toString();
  const { notes, active, archived, trashed, refresh, session } = useNotesContext();
  const reference = route.startsWith("/notes/n/") ? route.slice("/notes/n/".length) : undefined;
  // The note covers its list. Switching that list to the inbox drops search filters, the
  // loaded pages and the original card that should get focus when the dialog closes.
  const list = useRef({ path: "/notes", search: "" });
  useLayoutEffect(() => {
    if (!reference) list.current = { path: route, search };
  }, [reference, route, search]);
  const pathname = reference ? list.current.path : route;
  const filters = parseNoteSearch(reference ? list.current.search : search);
  let url: string | undefined;
  let invalid = false;
  if (reference) {
    try {
      url = decodeRef(reference);
    } catch {
      invalid = true;
    }
  }
  const found = notes.find((note) => note.url === url);
  // Keep the dialog mounted while a move settles and the router leaves its former URL.
  const resolved = useRef<{ reference: string; note: StoredNote } | undefined>(undefined);
  if (found && reference) resolved.current = { reference, note: found };
  if (!reference) resolved.current = undefined;
  const selected =
    found ?? (resolved.current?.reference === reference ? resolved.current?.note : undefined);
  const ready =
    !active.loading &&
    !archived.loading &&
    !trashed.loading &&
    !active.error &&
    !archived.error &&
    !trashed.error;
  // A link written before its note was archived, deleted or brought back still opens it.
  const choices = ready && url && !selected ? noteChoices(notes, url) : [];
  const moved = choices.length === 1 ? choices[0]?.url : undefined;
  const router = useRouter();
  useEffect(() => {
    if (moved && session.active?.() !== false) router.replace(noteHref(moved), { scroll: false });
  }, [moved, router, session]);
  if (choices.length > 1)
    return (
      <div className="notes-workspace">
        <div className="notes-page-heading">
          <h1>Which note did you mean?</h1>
        </div>
        <p>More than one note could match this old link.</p>
        <ul>
          {choices.map((note) => (
            <li key={note.url}>
              <Link className="notes-link-choice" href={noteHref(note.url)}>
                {note.title || "Untitled note"} ·{" "}
                {note.location === "trashed"
                  ? "Trash"
                  : note.location === "archived"
                    ? "Archive"
                    : "Notes"}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  if (reference && (invalid || (ready && !selected && !moved))) return <NotesMissingState />;
  if (reference && !selected)
    return (
      <div className="notes-workspace">
        <h1>Note</h1>
        {active.error || archived.error || trashed.error ? (
          <NotesLoadError
            error={active.error || archived.error || trashed.error}
            retry={() => void refresh()}
          />
        ) : (
          <LoadingSkeleton preset="list" />
        )}
      </div>
    );
  if (route === "/notes/shared") return <SharedNotes />;
  let label: string | undefined;
  if (pathname.startsWith("/notes/label/")) {
    try {
      label = decodeURIComponent(pathname.slice("/notes/label/".length));
    } catch {
      label = "";
    }
  }
  return (
    <>
      <NotesBehind covered={!!reference}>
        <NotesGrid
          view={
            pathname === "/notes/reminders"
              ? "reminders"
              : pathname === "/notes/archive"
                ? "archived"
                : pathname === "/notes/trash"
                  ? "trashed"
                  : pathname === "/notes/search"
                    ? "search"
                    : label !== undefined
                      ? "label"
                      : "active"
          }
          {...(label === undefined ? {} : { label })}
          filters={filters}
        />
      </NotesBehind>
      {reference && selected && !invalid && (
        <Suspense fallback={<OpeningNote />}>
          <NoteDialog key={reference} note={selected} />
        </Suspense>
      )}
    </>
  );
}
function NotesChrome({ children }: { children: ReactNode }) {
  const filters = parseNoteSearch(useSearchParams());
  const router = useRouter();
  const { store, session, refresh, notes, openNote, offline, offlineChanges, elsewhere, unread } =
    useNotesContext();
  const [purgeFailures, setPurgeFailures] = useState<NoteFailure[]>([]);
  const connection = useConnectionState();
  useNoteReminders(
    session.webId,
    notes,
    (note) => openNote(note, document.getElementById("main-content") ?? document.body),
    store,
    () => router.push("/notes/reminders"),
  );
  useEffect(() => {
    if (connection !== "online") return;
    const key = `suite.notes.purged.${session.webId}.${store.containers.active}`;
    if (purged.has(key)) return;
    purged.add(key);
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch {
      /* The tab marker remains effective. */
    }
    void store.purgeTrash(30).then(
      (result) => {
        if (session.active?.() === false) return;
        setPurgeFailures(result.failed);
        if (result.deleted.length) void refresh();
      },
      () => {
        // The page itself says when notes can't be reached. The next visit clears them.
        purged.delete(key);
        try {
          sessionStorage.removeItem(key);
        } catch {
          /* As above. */
        }
      },
    );
  }, [store, session, refresh, connection]);
  // The sidebar's New note comes here from views that have no box to write in.
  useCreateIntent({ note: focusCapture });
  return (
    <AppFrame
      app="notes"
      flush
      sidebar={<NotesSidebar />}
      search={{
        placeholder: "Search notes",
        action: "/notes/search",
        scopeLabel: "in Notes",
        query: filters.q,
        suggest: true,
        onSubmit: (q) => router.push(noteSearchHref({ ...filters, q })),
      }}
    >
      <NotesDeviceStatus
        savedAt={offline.fromDevice}
        missing={offline.missing}
        queued={offline.queued}
        changes={offlineChanges.changes}
        sending={offline.sending || offlineChanges.sending}
        onRetry={() => {
          void offline.retry();
          void offlineChanges.retry();
        }}
        onDiscard={(capture) => {
          const entry = offline.queued.find((item) => item.id === capture.id);
          if (entry) offline.discard(entry);
        }}
        onDiscardChange={(change) => {
          const entry = offlineChanges.changes.find((item) => item.id === change.id);
          if (entry) offlineChanges.discard(entry);
        }}
      />
      <WaitingElsewhere waiting={elsewhere} />
      <NotesUnread count={unread} retry={() => void refresh()} />
      <NotesRoutes />
      <NoteFailures failures={purgeFailures} />
      {children}
    </AppFrame>
  );
}
function SessionGate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  const pathname = useRoutePathname();
  const reference = pathname.startsWith("/notes/n/")
    ? pathname.slice("/notes/n/".length)
    : undefined;
  if (reference && state.status === "ready") {
    const root = state.session.storageUrl;
    try {
      const link = noteLink(reference, root);
      if (link.foreign)
        return (
          <AppFrame app="notes" flush sidebar={null}>
            <Suspense fallback={<LoadingSkeleton label="Opening note…" preset="document" />}>
              <SharedNote
                reference={reference}
                podRoot={root}
                {...(state.session.mode === "solid" &&
                  state.session.grantResource && {
                    account: {
                      id: state.session.accountId ?? state.session.webId,
                      fetch: state.session.fetch,
                      grant: state.session.grantResource,
                      session: state.session,
                    },
                  })}
              />
            </Suspense>
          </AppFrame>
        );
    } catch (error) {
      return (
        <AppFrame app="notes" flush sidebar={null}>
          <NotesMissingState detail={(error as Error).message} />
        </AppFrame>
      );
    }
  }
  if (state.status === "loading")
    return (
      <div className="notes-boot" role="status">
        Opening your Notes…
      </div>
    );
  if (state.status === "error")
    return (
      <div className="notes-boot">
        <h1>Can't open your Notes</h1>
        <NotesLoadError error={state.error} retry={() => location.reload()} />
      </div>
    );
  // Native builds start signed out until native sign-in lands.
  if (state.status === "signed-out")
    return (
      <div className="notes-boot">
        <h1>Notes</h1>
        <p role="status">Sign in to open your Notes</p>
      </div>
    );
  return (
    // One WebID can move to another storage, and what one storage's notes keep never mixes.
    <NotesProvider
      key={`${state.session.webId} ${state.session.storageUrl}`}
      session={state.session}
    >
      <NotesChrome>{children}</NotesChrome>
    </NotesProvider>
  );
}
// Notes toasts render in the shell's toast region, which stays mounted across navigation, so
// a notice raised here (for example while signing out) is not lost when the route leaves /notes.
export function NotesApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <ShortcutsProvider>
          <SessionGate>{children}</SessionGate>
        </ShortcutsProvider>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
