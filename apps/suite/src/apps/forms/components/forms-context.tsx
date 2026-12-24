// AUTHORED-BY Claude Opus 5.6
"use client";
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
import type { StoredForm } from "../lib/data/store";
import { formHref } from "../lib/form-url";
import { followForm, forgetForm, noteForm } from "../lib/new-answers";

/** A form in the list. Who can answer and how many have arrive after the form itself. */
export interface FormEntry extends StoredForm {
  access?: FormAccess | "unknown";
  answers?: number;
  /** How many of them the author hasn't looked at. */
  fresh?: number;
}
interface FormsState {
  status: "loading" | "ready" | "error";
  entries: FormEntry[];
  skipped: number;
}
interface FormsValue extends FormsState {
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

export function FormsProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const [library, setLibrary] = useState<FormsLibrary>();
  const [state, setState] = useState<FormsState>({ status: "loading", entries: [], skipped: 0 });
  const [attempt, setAttempt] = useState(0);
  const dropped = useRef(new Set<string>());
  const put = useCallback(
    (form: StoredForm | FormEntry) => {
      followForm(session.webId, form);
      setState((current) => {
        if (dropped.current.has(form.url)) return current;
        const known = current.entries.find((entry) => entry.url === form.url);
        const entries = known
          ? current.entries.map((entry) => (entry === known ? { ...entry, ...form } : entry))
          : [form, ...current.entries];
        return { ...current, entries };
      });
    },
    [session.webId],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the read
  useEffect(() => {
    let live = true;
    const load = async () => {
      const opened = await openForms(session);
      if (!live) return;
      setLibrary(opened);
      const { forms, skipped } = await opened.store.list();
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
      for (const { url, model } of newest) {
        if (!live) return;
        const [access, arrived] = await Promise.all([
          opened.access.read(model.shape).catch(() => "unknown" as const),
          opened.store.arrivals(model.shape).catch(() => undefined),
        ]);
        if (!live) return;
        const open = typeof access === "object" && access.status === "open";
        const title = model.label ?? "Untitled form";
        const fresh = arrived && noteForm(session.webId, model.shape, { title, open }, arrived);
        setState((current) => ({
          ...current,
          entries: current.entries.map((entry) =>
            entry.url === url
              ? { ...entry, access, ...(arrived && { answers: arrived.length, fresh: fresh ?? 0 }) }
              : entry,
          ),
        }));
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
  }, [session, attempt]);
  useAppSearchItems(
    session.webId,
    "forms",
    state.status === "ready"
      ? state.entries.map(({ url, model, modified }) => ({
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
        forgetForm(session.webId, `${url}#form`);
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
    [state, session, library, put],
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
