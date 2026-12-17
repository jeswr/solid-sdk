// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { type AppSlug, LoadingSkeleton } from "@jeswr/suite-ui";
import { type ComponentProps, lazy, type ReactNode, Suspense } from "react";
import {
  SearchBox,
  SuiteFrame,
  type SuiteFrameProps,
} from "@/components/interim-shell/suite-frame";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { loadGuard, loadShell } from "./app-frame-loaders";
import { useOptionalAccounts } from "./session/accounts-context";

// The native export keeps its sign-in placeholder (mobile auth integration pending), so its
// apps stay on the interim frame instead of the shell's web sign-in redirect.
const nativeTarget = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
function useShellAccounts() {
  const accounts = useOptionalAccounts();
  return nativeTarget ? null : accounts;
}

/** Whether this app uses the authenticated web shell rather than the preview frame. */
export function useAppShell() {
  return !!useShellAccounts();
}

type AppFrameProps = Omit<SuiteFrameProps, "app"> & {
  app: AppSlug;
  pageTitle?: string | undefined;
  /** Advertise a controlled pane even while its content is unmounted. */
  detailsOpen?: boolean;
  detailsTitle?: string;
  onDetailsOpenChange?: (open: boolean) => void;
};

const Shell = lazy(async () => ({ default: (await loadShell()).SuiteShell }));
const Guard = lazy(async () => ({
  default: (await loadGuard()).SessionGuard,
}));

/** Preserve standalone/native previews while real app routes share shell authentication. */
export function AppSessionGuard({ children }: { children: React.ReactNode }) {
  const accounts = useShellAccounts();
  return accounts && (accounts.status === "loading" || accounts.status === "signed-out") ? (
    <Suspense>
      <Guard>{children}</Guard>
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

/** Apps retain their sidebar and details; the shell owns global navigation and account UI. */
export function AppFrame({
  pageTitle,
  detailsOpen,
  detailsTitle,
  onDetailsOpenChange,
  ...props
}: AppFrameProps) {
  const t = useT();
  const accounts = useShellAccounts();
  if (!accounts) return <SuiteFrame {...props} />;
  const title = pageTitle ?? t(`apps.${props.app}`);
  return (
    // A cold load paints a placeholder while the shell chunk arrives (#620 F14).
    <Suspense fallback={<LoadingSkeleton preset="list" label={t("common.loading")} />}>
      <Shell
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
        context={props.context}
        actions={props.actions}
        search={props.search ? <SearchBox search={props.search} /> : undefined}
        {...(props.details || detailsOpen !== undefined
          ? {
              details: {
                title: detailsTitle ?? t("shell.details"),
                children: detailsOpen === false ? null : props.details,
                open: detailsOpen ?? true,
                onOpenChange:
                  onDetailsOpenChange ?? ((open: boolean) => !open && props.onDetailsClose?.()),
              },
            }
          : {})}
      >
        {props.children}
      </Shell>
    </Suspense>
  );
}

/** ShellFrame supplies the page h1; app content keeps its heading in standalone previews. */
export function AppHeading({ level = 1, ...props }: ComponentProps<"h1"> & { level?: 1 | 2 }) {
  const accounts = useShellAccounts();
  const Heading = level === 2 ? (accounts ? "h3" : "h2") : accounts ? "h2" : "h1";
  return <Heading {...props} />;
}
