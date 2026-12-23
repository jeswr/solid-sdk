// AUTHORED-BY Codex (GPT-6.1 Sol)
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import type { FormsStore } from "../lib/data/store";
import { FormsController } from "./controller";

interface FormsContextValue {
  session: PodSession;
  controller: FormsController;
}
const Context = createContext<FormsContextValue | null>(null);

/** Forms and the SHACL runtime load when a session opens them, not with the shell. */
const openSessionStore = async (session: PodSession) =>
  (await import("../lib/data/open-store")).openFormsStore(session);

export function FormsProvider({
  session,
  store,
  openStore = openSessionStore,
  children,
}: {
  session: PodSession;
  store?: FormsStore;
  openStore?: (session: PodSession) => Promise<FormsStore>;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState<FormsStore>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (store) return;
    setFailed(false);
    setOpened(undefined);
    void openStore(session).then(
      (result) => {
        if (live) setOpened(result);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [session, store, openStore]);
  const active = store ?? opened;
  const controller = useMemo(
    () =>
      active
        ? new FormsController(active, () =>
            toast.error("Couldn't save your form. Your draft is still open; try saving again."),
          )
        : undefined,
    [active],
  );
  useEffect(() => {
    if (controller) void controller.load();
  }, [controller]);
  if (failed) return <div role="alert">Couldn't open your forms. Reload to try again.</div>;
  if (!controller) return <p role="status">Opening your forms…</p>;
  return <Context value={{ session, controller }}>{children}</Context>;
}
export function useForms() {
  const value = useContext(Context);
  if (!value) throw new Error("FormsProvider is required");
  return value;
}
export function useFormsState() {
  const { controller } = useForms();
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}
