// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useAppSearchItems } from "@/shell/search/search-context";
import type { FormAccess } from "../lib/data/access";
import { type FormsLibrary, openForms } from "../lib/data/open-store";
import { eraseExpired, hasExpired } from "../lib/data/remove";
import type { StoredForm } from "../lib/data/store";
import { formHref } from "../lib/form-url";
import { hasClosedEverywhere } from "../lib/questions";
import { countNew } from "../lib/seen";

/** A form in the list. Who can answer and how many have arrive after the form itself. */
export interface FormEntry extends StoredForm {
  access?: FormAccess | "unknown";
  answers?: number;
  /** How many of them arrived since they were last looked at on this device. */
  fresh?: number;
}
interface FormsState {
  status: "loading" | "ready" | "error";
  entries: FormEntry[];
  skipped: number;
}
interface FormsValue extends FormsState {
  /** Deleted forms that can still be brought back, the last one deleted first. */
  trash: FormEntry[];
  session: PodSession;
  /** Undefined until the person's forms folder is open. */
  library: FormsLibrary | undefined;
  reload(): void;
  /** Add a form, or what is newly known about one. */
  put(form: StoredForm | FormEntry): void;
  drop(url: string): void;
  /** Show a form again after `drop`. */
  restore(form: FormEntry): void;
}
const FormsContext = createContext<FormsValue | undefined>(undefined);

/**
 * Who can answer a form. Once the last day its author chose has ended everywhere, a form that is
 * still open is closed on the storage too: until then only the answer page turned people away.
 */
async function readAccess({ access, store }: FormsLibrary, { url, model }: StoredForm) {
  try {
    const found = await access.read(model.shape);
    // Deleted while another tab or device was opening it, and not brought back since.
    if (model.deleted && found.status !== "closed" && (await store.read(url)).model.deleted) {
      await access.close(model.shape);
      return { status: "closed" as const };
    }
    if (found.status !== "open" || !hasClosedEverywhere(model)) return found;
    // When it can't be closed now, it is tried again the next time Forms opens.
    return await access.close(model.shape).then(
      () => ({ status: "closed" as const, was: found.audience }),
      () => found,
    );
  } catch {
    return "unknown" as const;
  }
}

/** Keep the storage locations available after the form itself has gone. */
export function reportKept(urls: string[]) {
  const paths = urls.filter(
    (url) => !url.endsWith("/") || !urls.some((other) => other !== url && other.startsWith(url)),
  );
  toast.warning("Forms kept items it could not verify", {
    description: (
      <span style={{ overflowWrap: "anywhere" }}>
        {paths.slice(0, 2).map((url) => (
          <span key={url} style={{ display: "block" }}>
            {new URL(url).pathname}
          </span>
        ))}
        {paths.length > 2 && `And ${paths.length - 2} more in the same form’s folders.`}
      </span>
    ),
    closeButton: true,
    duration: Number.POSITIVE_INFINITY,
  });
}

export function FormsProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const [library, setLibrary] = useState<FormsLibrary>();
  const [state, setState] = useState<FormsState>({ status: "loading", entries: [], skipped: 0 });
  const [attempt, setAttempt] = useState(0);
  const dropped = useRef(new Set<string>());
  const put = useCallback((form: StoredForm | FormEntry) => {
    setState((current) => {
      if (dropped.current.has(form.url)) return current;
      const known = current.entries.find((entry) => entry.url === form.url);
      const entries = known
        ? current.entries.map((entry) => (entry === known ? { ...entry, ...form } : entry))
        : [form, ...current.entries];
      return { ...current, entries };
    });
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the read
  useEffect(() => {
    let live = true;
    const load = async () => {
      const opened = await openForms(session);
      if (!live) return;
      setLibrary(opened);
      const { forms, skipped, pictured } = await opened.store.list();
      if (!live) return;
      const newest = forms.sort(
        (a, b) => (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0),
      );
      setState((current) => ({
        status: "ready",
        // What is already known about a form stays while it is checked again.
        entries: newest
          .filter(({ url }) => !dropped.current.has(url))
          .map((form) => ({
            ...current.entries.find((entry) => entry.url === form.url),
            ...form,
          })),
        skipped: skipped.length,
      }));
      for (const form of newest) {
        const { url, model } = form;
        if (!live) return;
        const [access, arrivals] = await Promise.all([
          readAccess(opened, form),
          opened.store.arrivalSummary(model).catch(() => undefined),
        ]);
        if (!live) return;
        setState((current) => ({
          ...current,
          entries: current.entries.map((entry) =>
            entry.url === url
              ? {
                  ...entry,
                  access,
                  ...(arrivals && {
                    answers: arrivals.times.length,
                    fresh: countNew(session.webId, url, arrivals.times, arrivals.listed),
                  }),
                }
              : entry,
          ),
        }));
      }
      for (const form of newest) {
        if (!live) return;
        // Tried again the next time Forms opens.
        if (pictured.has(form.url)) await opened.store.tidyPictures(form).catch(() => {});
      }
      // One that can't be deleted now stays in the trash, and is tried again another time.
      for (const form of newest) {
        if (!live) return;
        if (!hasExpired(form)) continue;
        // It can't be brought back once this has begun, so it is not offered either.
        let hidden = false;
        const hide = () => {
          hidden = true;
          setState((current) => ({
            ...current,
            entries: current.entries.filter(({ url }) => url !== form.url),
          }));
        };
        const kept = await eraseExpired(opened, form, hide, reportKept).catch(() =>
          // A partial deletion can only be finished. Recheck before offering Restore.
          hidden ? opened.store.read(form.url).catch(() => undefined) : form,
        );
        // What the person did here in the meantime is newer than a form that was only looked at.
        if (kept && (hidden || !kept.model.deleted)) put(kept);
      }
    };
    load().catch(() => {
      // A list that is already showing stays; only a first load that fails has nothing to show.
      if (live)
        setState((current) =>
          current.status === "ready" ? current : { ...current, status: "error" },
        );
    });
    return () => {
      live = false;
    };
  }, [session, attempt, put]);
  const kept = useMemo(() => state.entries.filter(({ model }) => !model.deleted), [state.entries]);
  const trash = useMemo(
    () =>
      state.entries
        .filter(({ model }) => model.deleted)
        .sort((a, b) => String(b.model.deleted).localeCompare(String(a.model.deleted))),
    [state.entries],
  );
  useAppSearchItems(
    session.webId,
    "forms",
    state.status === "ready"
      ? kept.map(({ url, model, modified }) => ({
          id: url,
          title: model.label ?? "Untitled form",
          body: model.description ?? "",
          type: "document",
          app: "forms",
          href: formHref(url, library?.store.formsFolder ?? ""),
          owner: session.webId,
          ...(modified && { modified }),
        }))
      : undefined,
  );
  const value = useMemo<FormsValue>(
    () => ({
      ...state,
      entries: kept,
      trash,
      session,
      library,
      put,
      reload() {
        setState((current) =>
          current.status === "error" ? { ...current, status: "loading" } : current,
        );
        setAttempt((count) => count + 1);
      },
      drop(url) {
        dropped.current.add(url);
        setState((current) => ({
          ...current,
          entries: current.entries.filter((entry) => entry.url !== url),
        }));
      },
      restore(form) {
        dropped.current.delete(form.url);
        put(form);
      },
    }),
    [state, kept, trash, session, library, put],
  );
  return <FormsContext.Provider value={value}>{children}</FormsContext.Provider>;
}

export function useForms(): FormsValue {
  const value = useContext(FormsContext);
  if (!value) throw new Error("useForms needs a FormsProvider");
  return value;
}
/** The open library. Only inside screens shown once the forms have loaded. */
export function useLibrary(): FormsLibrary {
  const { library } = useForms();
  if (!library) throw new Error("The forms are not open yet");
  return library;
}
