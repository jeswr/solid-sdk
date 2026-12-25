// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AccessRequestError,
  MAX_PURPOSE_LENGTH,
  MAX_REQUEST_TEXT,
} from "@jeswr/pod-access/requests-solid";
import { Button, Input, Label, RoleSelect, Textarea } from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useDateFormat } from "@/lib/use-date-format";
import { useSyncSnapshot } from "../sync/online";
import { askedBefore, rememberAsked } from "./asked-before";
import styles from "./share.module.css";
import type { ShareCapabilities, ShareRole, SharingAdapter } from "./types";

/** The adapter surface a request form needs; a full SharingAdapter satisfies it. */
export type AccessRequestAdapter = Pick<SharingAdapter, "requestAccess" | "supportsCommenter">;
export interface RequestAccessProps {
  url: string;
  adapter: AccessRequestAdapter;
  caps: Pick<ShareCapabilities, "accessRequests" | "grantPurpose" | "managerRole">;
  /** Offered when requests are unavailable; without it only the advice is shown. */
  onCopyAccountId?: (() => void | Promise<void>) | undefined;
  /** The account that asks: remembered on this device, and offered to copy when asking fails. */
  webId?: string | undefined;
  /** Whether an answer can reach this account. Never holds up the request. */
  canBeTold?: (() => Promise<boolean>) | undefined;
  /** Shown when it can't: a way to turn notices on, which calls `onReady` once they are. */
  offerNotices?: ((onReady: () => void) => ReactNode) | undefined;
  /** Ask to view only, for apps that open other people's items to read. */
  viewOnly?: boolean | undefined;
}
/** Asking the owner another way, when no request can reach them. */
const UNREACHABLE: Partial<Record<AccessRequestError["code"], string>> = {
  "no-inbox":
    "The owner can't receive requests here. Send them your Account ID and ask them to share this with you.",
  forbidden:
    "The owner isn't accepting requests. Send them your Account ID and ask them to share this with you.",
};
const SENT = "Request sent to the owner";
export function RequestAccess(props: RequestAccessProps) {
  // Reset the form before displaying another account's adapter or resource.
  const [session, setSession] = useState({ adapter: props.adapter, serial: 0 });
  if (session.adapter !== props.adapter)
    setSession({ adapter: props.adapter, serial: session.serial + 1 });
  return <RequestForm key={`${session.serial}:${props.url}`} {...props} />;
}
function RequestForm({
  url,
  adapter,
  caps,
  onCopyAccountId,
  webId,
  canBeTold,
  offerNotices,
  viewOnly = false,
}: RequestAccessProps) {
  const id = useId();
  const { formatDay } = useDateFormat();
  // Read once: sending again updates the record but shows the "sent" message instead.
  const [asked, setAsked] = useState(() =>
    webId ? askedBefore(webId).find((entry) => entry.url === url) : undefined,
  );
  const [told, setTold] = useState<boolean>();
  const [unreachable, setUnreachable] = useState(false);
  const [role, setRole] = useState<ShareRole>("viewer");
  const [message, setMessage] = useState("");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const generation = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Replacing an account adapter invalidates requests from the previous account.
  useEffect(() => {
    generation.current += 1;
    lock.current = false;
    setBusy(false);
    setStatus("");
    setError("");
    return () => {
      generation.current += 1;
    };
  }, [adapter]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const online = useSyncSnapshot().online;
  const copyAccountId =
    onCopyAccountId ?? (webId ? () => navigator.clipboard.writeText(webId) : undefined);
  const copyButton = copyAccountId && (
    <Button
      variant="outline"
      onClick={async () => {
        const epoch = generation.current;
        try {
          await copyAccountId();
          if (generation.current === epoch) setStatus("Account ID copied");
        } catch {
          if (generation.current === epoch) setError("Couldn't copy your Account ID. Try again.");
        }
      }}
    >
      Copy my Account ID
    </Button>
  );
  if (!caps.accessRequests || !adapter.requestAccess)
    return (
      <div className={styles.section}>
        <p>Ask the owner to share this with you</p>
        {copyButton}
        <p role="status">{status}</p>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  if (unreachable)
    return (
      <div className={styles.section}>
        <p role="alert">{error}</p>
        {copyButton}
        <p role="status">{status}</p>
      </div>
    );
  if (status)
    return (
      <div className={styles.section}>
        <p role="status">{status}</p>
        {told !== undefined && (
          <p>
            {told
              ? "Their answer will appear in your notifications."
              : "Open this link again later to see whether you can open it."}
          </p>
        )}
        {told === false && offerNotices?.(() => setTold(true))}
      </div>
    );
  if (asked)
    return (
      <div className={styles.section}>
        <p role="status">
          You asked the owner for access on {formatDay(new Date(asked.at))}. They haven't shared it
          with you yet.
        </p>
        <Button variant="outline" onClick={() => setAsked(undefined)}>
          Ask again
        </Button>
      </div>
    );
  return (
    <form
      className={styles.section}
      aria-label="Request access"
      onSubmit={async (event) => {
        event.preventDefault();
        const request = adapter.requestAccess;
        if (lock.current || !online || !navigator.onLine || !request) return;
        const epoch = generation.current;
        lock.current = true;
        setBusy(true);
        setError("");
        const answerable = canBeTold?.().catch(() => false);
        try {
          await request.call(adapter, url, {
            role,
            ...(message.trim() ? { message: message.trim() } : {}),
            ...(caps.grantPurpose && purpose.trim() ? { purpose: purpose.trim() } : {}),
          });
          if (webId)
            rememberAsked(webId, {
              url,
              at: Date.now(),
              page: window.location.pathname + window.location.search,
            });
          if (generation.current === epoch) setStatus(SENT);
          const reachable = await answerable;
          if (generation.current === epoch) setTold(reachable);
        } catch (cause) {
          if (generation.current !== epoch) return;
          const known = cause instanceof AccessRequestError ? UNREACHABLE[cause.code] : undefined;
          setUnreachable(known !== undefined);
          setError(known ?? "Couldn't send your request. Try again.");
        } finally {
          if (generation.current === epoch) {
            lock.current = false;
            setBusy(false);
          }
        }
      }}
    >
      {!viewOnly && (
        <RoleSelect
          label="Access wanted"
          roles={[
            "viewer",
            ...(adapter.supportsCommenter !== false ? ["commenter" as const] : []),
            "editor",
            ...(caps.managerRole ? ["manager" as const] : []),
          ]}
          value={role}
          onChange={setRole}
          disabled={busy || !online}
        />
      )}
      <Label htmlFor={`${id}-message`}>Message (optional)</Label>
      <Textarea
        id={`${id}-message`}
        value={message}
        maxLength={MAX_REQUEST_TEXT}
        onChange={(event) => setMessage(event.target.value)}
        disabled={busy || !online}
      />
      {caps.grantPurpose && (
        <>
          <Label htmlFor={`${id}-purpose`}>What is this for?</Label>
          <Input
            id={`${id}-purpose`}
            value={purpose}
            maxLength={MAX_PURPOSE_LENGTH}
            onChange={(event) => setPurpose(event.target.value)}
            disabled={busy || !online}
          />
        </>
      )}
      <p className={styles.account}>
        The owner will see your name, your Account ID and your message.
      </p>
      {!online && <p role="status">Reconnect to request access</p>}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={busy || !online}>
        {busy ? "Sending…" : "Request access"}
      </Button>
    </form>
  );
}
