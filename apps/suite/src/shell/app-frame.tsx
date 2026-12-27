// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import type { AppSlug } from "@jeswr/suite-ui";
import {
  type ComponentProps,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { SuiteFrame, type SuiteFrameProps } from "@/components/interim-shell/suite-frame";
import { appFolder, hasAppFolder } from "@/lib/app-folder";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { LazyGuard, LazyShell } from "./app-frame-loaders";
import { BootFrame } from "./boot-frame";
import { PickerHost } from "./pickers/picker-host";
import { AppSearch } from "./search/app-search";
import { useOptionalAccounts } from "./session/accounts-context";
import type { SuiteAccount } from "./session/types";

/** Whether this app uses the authenticated web shell rather than the preview frame. */
export function useAppShell() {
  return !!useOptionalAccounts();
}

type AppFrameProps = Omit<SuiteFrameProps, "app"> & {
  app: AppSlug;
  pageTitle?: string | undefined;
  /** Advertise a controlled pane even while its content is unmounted. */
  detailsOpen?: boolean;
  detailsTitle?: string;
  onDetailsOpenChange?: (open: boolean) => void;
  /** The app lays out its own edges and details heading, so the shell adds neither. */
  flush?: boolean;
  /** What this page searches for, kept in the header's box. */
  searchQuery?: string | undefined;
  /** One open document: its title replaces the app name, and search makes room for its actions. */
  editor?: boolean;
};

/** Preserve standalone previews while real app routes share shell authentication. */
export function AppSessionGuard({
  children,
  sidebar = true,
}: {
  children: React.ReactNode;
  /** False for an app without a sidebar, so the outline that comes first has none either. */
  sidebar?: boolean;
}) {
  const loading = <BootFrame sidebar={sidebar} />;
  const accounts = useOptionalAccounts();
  const opened = useRef<SuiteAccount | null>(null);
  const active = accounts?.active;
  // An app that was open must keep its edits while sign-in is renewed. On a cold
  // start, mounting it would expose cached data and enable window shortcuts and
  // dialogs outside the shell's inert content before a sign-in was ever accepted.
  const keepOpen =
    accounts?.status === "expired" &&
    active &&
    opened.current?.id === active.id &&
    opened.current.webId === active.webId &&
    opened.current.storageUrl === active.storageUrl;
  useLayoutEffect(() => {
    if (!keepOpen) opened.current = accounts?.status === "ready" ? accounts.active : null;
  }, [accounts, keepOpen]);
  return accounts && accounts.status !== "ready" && !keepOpen ? (
    <Suspense fallback={loading}>
      <LazyGuard loading={loading}>{null}</LazyGuard>
    </Suspense>
  ) : (
    children
  );
}

/** Render session states consistently while each app supplies its own content. */
export function PodSessionGate({
  loading,
  signedOut,
  error,
  children,
}: {
  loading: ReactNode;
  signedOut: ReactNode;
  /** `mode` names the session kind that failed to open (demo pod or extension). */
  error: (cause: unknown, mode: PodSession["mode"]) => ReactNode;
  children: (session: PodSession) => ReactNode;
}) {
  const state = usePodSessionState();
  switch (state.status) {
    case "loading":
      return loading;
    case "signed-out":
      return signedOut;
    case "error":
      return error(state.error, state.mode);
    case "ready":
      return children(state.session);
  }
}

/** Once an app is on screen, see who can read its folder, before the person's first save. */
function useFolderCheck(app: AppSlug) {
  const state = usePodSessionState();
  const session = state.status === "ready" ? state.session : undefined;
  useEffect(() => {
    if (!session || !hasAppFolder(app)) return;
    const inspect = () => void appFolder(session, app).inspect();
    if (typeof requestIdleCallback !== "function") {
      const timer = setTimeout(inspect, 1_000);
      return () => clearTimeout(timer);
    }
    const idle = requestIdleCallback(inspect, { timeout: 3_000 });
    return () => cancelIdleCallback(idle);
  }, [session, app]);
}

/** Apps retain their sidebar and details; the shell owns global navigation and account UI. */
export function AppFrame({
  pageTitle,
  detailsOpen,
  detailsTitle,
  onDetailsOpenChange,
  flush: flushProp = false,
  editor = false,
  searchQuery,
  ...props
}: AppFrameProps) {
  const t = useT();
  const accounts = useOptionalAccounts();
  const pod = usePodSessionState();
  useFolderCheck(props.app);
  const flush = flushProp || editor;
  const title = pageTitle ?? t(`apps.${props.app}`);
  if (!accounts) return <SuiteFrame {...props} context={props.context ?? title} />;
  return (
    // A cold load paints a placeholder while the shell chunk arrives (#620 F14).
    <Suspense fallback={<BootFrame sidebar={props.sidebar !== null} />}>
      <LazyShell
        app={props.app}
        pageTitle={title}
        sidebar={
          props.sidebar === null
            ? null
            : {
                label: t("shell.appNavigation", { name: title }),
                sections: [],
                header: props.sidebar,
              }
        }
        heading="content"
        flush={flush}
        context={props.context}
        contextOnly={editor}
        actions={props.actions}
        search={
          editor ? null : props.search ? (
            <AppSearch app={props.app} search={props.search} />
          ) : undefined
        }
        {...(searchQuery === undefined ? {} : { searchQuery })}
        {...(props.details || detailsOpen !== undefined
          ? {
              details: {
                title: detailsTitle ?? t("shell.details"),
                children: detailsOpen === false ? null : props.details,
                bare: flush,
                ...(props.detailsReturnFocus ? { returnFocus: props.detailsReturnFocus } : {}),
                open: detailsOpen ?? true,
                onOpenChange:
                  onDetailsOpenChange ?? ((open: boolean) => !open && props.onDetailsClose?.()),
              },
            }
          : {})}
      >
        {props.children}
        {pod.status === "ready" && <PickerHost session={pod.session} />}
      </LazyShell>
    </Suspense>
  );
}

/**
 * The app's own page heading. The shell prints none, so level 1 is the page's one h1. `shell.css`
 * gives it the suite's one size.
 */
export function AppHeading({ level = 1, ...props }: ComponentProps<"h1"> & { level?: 1 | 2 }) {
  const Heading = level === 2 ? "h2" : "h1";
  return <Heading {...(level === 1 ? { "data-page-heading": "" } : {})} {...props} />;
}
