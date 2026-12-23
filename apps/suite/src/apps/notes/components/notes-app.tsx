// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { IconButton, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { Grid2X2, List } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { TemplateLauncher } from "@/components/templates/template-picker";
import { decodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { ShortcutsProvider } from "@/shell/shortcuts/provider";
import type { NoteFailure, StoredNote } from "../lib/model/store";
import { noteSearchHref, parseNoteSearch } from "../lib/search-filters";
import { noteLink } from "../lib/shared-note";
import { NotesProvider, useNotesContext } from "../state/notes-context";
import { useNoteReminders } from "../state/reminders";
import { NoteDialog } from "./note-dialog";
import { NoteFailures } from "./note-failures";
import { NotesGrid } from "./notes-grid";
import { NotesDeviceStatus, NotesLoadError, NotesMissingState } from "./notes-states";
import { SharedNote } from "./shared-note";
import { NotesSidebar } from "./sidebar";

const purged = new Set<string>();
function NotesRoutes() {
  const pathname = useRoutePathname();
  const filters = parseNoteSearch(useSearchParams());
  const { notes, active, archived, trashed, refresh } = useNotesContext();
  const reference = pathname.startsWith("/notes/n/")
    ? pathname.slice("/notes/n/".length)
    : undefined;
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
  if (reference && (invalid || (ready && !selected))) return <NotesMissingState />;
  if (reference && !selected)
    return (
      <div className="notes-workspace">
        <h1>Note</h1>
        {active.error || archived.error || trashed.error ? (
          <NotesLoadError retry={() => void refresh()} />
        ) : (
          <LoadingSkeleton preset="list" />
        )}
      </div>
    );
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
      {reference && selected && !invalid && <NoteDialog key={reference} note={selected} />}
    </>
  );
}
function NotesChrome({ children }: { children: ReactNode }) {
  const filters = parseNoteSearch(useSearchParams());
  const router = useRouter();
  const { store, session, refresh, prefs, updatePrefs, notes, openNote, offline, offlineChanges } =
    useNotesContext();
  const [purgeFailures, setPurgeFailures] = useState<NoteFailure[]>([]);
  useNoteReminders(
    session.webId,
    notes,
    (note) => openNote(note, document.getElementById("main-content") ?? document.body),
    store,
  );
  useEffect(() => {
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
        setPurgeFailures(result.failed);
        if (result.deleted.length) void refresh();
      },
      () => toast.error("Couldn't clear expired notes from Trash"),
    );
  }, [store, session.webId, refresh]);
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
        onSubmit: (q) => router.push(noteSearchHref({ ...filters, q })),
      }}
      actions={
        <>
          <TemplateLauncher app="notes" session={session} beforeOpen={refresh} />
          <IconButton
            label={prefs.view === "grid" ? "List view" : "Grid view"}
            variant="ghost"
            aria-pressed={prefs.view === "list"}
            onClick={() =>
              updatePrefs((value) => ({ ...value, view: value.view === "grid" ? "list" : "grid" }))
            }
          >
            {prefs.view === "grid" ? (
              <List size={20} aria-hidden="true" />
            ) : (
              <Grid2X2 size={20} aria-hidden="true" />
            )}
          </IconButton>
        </>
      }
    >
      <NotesDeviceStatus
        savedAt={offline.fromDevice}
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
            <SharedNote
              reference={reference}
              podRoot={root}
              {...(state.session.mode === "solid" &&
                state.session.grantResource && {
                  account: {
                    id: state.session.accountId ?? state.session.webId,
                    fetch: state.session.fetch,
                    grant: state.session.grantResource,
                  },
                })}
            />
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
        <NotesLoadError retry={() => location.reload()} />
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
    <NotesProvider key={state.session.webId} session={state.session}>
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
