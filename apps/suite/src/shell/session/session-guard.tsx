// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Alert, AlertDescription, AlertTitle, Button } from "@jeswr/suite-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { BootFrame } from "../boot-frame";
import { useOnline } from "../lib/use-online";
import { useAccounts } from "./accounts-provider";
import { ReauthDialog } from "./reauth-dialog";
import styles from "./session-guard.module.css";

/** Apps nest one guard inside another; only the outer one shows the notice. */
const Guarded = createContext(false);

/** The session could not be checked: say what still works, never that it ended. */
function UncheckedNotice() {
  const { active, unverified, reauth } = useAccounts();
  const online = useOnline();
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  if (!unverified || hidden) return null;
  const signIn = async () => {
    setSigningIn(true);
    setError("");
    try {
      await reauth();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Please try again.");
    } finally {
      setSigningIn(false);
    }
  };
  return (
    <Alert role="status" className={styles.notice}>
      <AlertTitle>{online ? "Your sign-in hasn't been checked yet" : "You're offline"}</AlertTitle>
      <AlertDescription>
        <p>
          {online &&
            `We couldn't reach your sign-in provider${active ? ` for ${active.name}` : ""}. `}
          You can still see what is saved on this device. Some changes can't be made until your
          sign-in is checked. Those saved here are sent then.
        </p>
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}>
          <Button
            size="sm"
            disabled={unverified.checking || signingIn}
            onClick={() => void unverified.retry()}
          >
            {unverified.checking ? "Checking…" : "Try again"}
          </Button>
          {online && active?.kind === "solid" && (
            <Button size="sm" variant="outline" disabled={signingIn} onClick={() => void signIn()}>
              Sign in again
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setHidden(true)}>
            Hide
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

/** `loading` stands in until the session is known; by default the outline of the shell. */
export function SessionGuard({
  children,
  loading = <BootFrame />,
}: {
  children: ReactNode;
  loading?: ReactNode;
}) {
  const { status, active } = useAccounts();
  const nested = useContext(Guarded);
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const router = useRouter();
  const opened = useRef<string | undefined>(undefined);
  if (status === "ready") opened.current = active?.id;
  useEffect(() => {
    if (status === "signed-out")
      router.replace(`/signin?next=${encodeURIComponent(pathname + (search ? `?${search}` : ""))}`);
  }, [status, pathname, search, router]);
  if (status === "loading" || status === "signed-out") return loading;
  return (
    <Guarded value={true}>
      <div inert={status === "expired"}>{children}</div>
      {status === "expired" && <ReauthDialog opened={!!active && opened.current === active.id} />}
      {!nested && <UncheckedNotice key={active?.id} />}
    </Guarded>
  );
}
