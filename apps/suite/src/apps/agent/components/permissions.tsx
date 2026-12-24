// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Mandate } from "@jeswr/agent-mandate";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import { CalendarCheck, FlaskConical, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useLeftUnsaved } from "../../../shell/unsaved/use-left-unsaved";
import { accountBinding } from "../lib/accounts";
import { formatDate, formatWhen } from "../lib/format";
import { useAgentQuery, useAgentWorkspace, useSteady } from "../lib/hooks";
import { signedRecipients } from "../lib/mandate-rules";
import {
  AgentIdentityError,
  activateMandate,
  agentIdentity,
  buildEditorMandate,
  type EditorValues,
  editorDefaults,
  editorSchema,
  editorValues,
  lastSignedMandate,
  loadVerifiedMandate,
  type MandateHistory,
  mandateHistory,
  PendingRevocation,
  previewMandate,
  revokeMandate,
  testsTemplate,
} from "../lib/mandates";
import { loadedRecords, readAccounts } from "../lib/readers";
import { useApprovalDevice } from "./approval-key-setup-sheet";
import { lostPermissions } from "./memories";
import { PermissionEditor } from "./permission-editor";
import { MandateDescription } from "./permission-summary";
import { DisabledAction, Screen, StaleNotice } from "./states";

export { MandateDescription } from "./permission-summary";

const STARTERS = [
  {
    id: "tests",
    title: "Try it out",
    body: "It writes replies and suggests bookings, and asks you before every one. It can't spend money or sign anything.",
    Icon: FlaskConical,
  },
  {
    id: "meetings",
    title: "Book free meetings for me",
    body: "It books appointments that cost nothing by itself, and asks about the rest.",
    Icon: CalendarCheck,
  },
  {
    id: "custom",
    title: "Choose for myself",
    body: "Go through each choice, starting from what you have now.",
    Icon: SlidersHorizontal,
  },
] as const;
type Starter = (typeof STARTERS)[number]["id"];
interface Editing {
  starter: Starter;
  note: string;
}
const HISTORY: Record<MandateHistory["status"], string> = {
  active: "In use now",
  replaced: "Replaced",
  revoked: "Stopped",
  expired: "Ended",
  unchecked: "Couldn't be checked",
  unreadable: "Couldn't be read",
};

const SAVED = "Your permissions have been saved.";

export function PermissionsScreen({ history = false }: { history?: boolean }) {
  const { client, session } = useAgentWorkspace();
  const device = useApprovalDevice();
  const leftUnsaved = useLeftUnsaved(session);
  const latest = useAgentQuery(client.workspace, async (c) => {
    // Permissions are signed for whoever the introduction names, so a stranger's ends here.
    let stranger: string | undefined;
    const agent = await agentIdentity(c, session.webId).catch((error) => {
      if (!(error instanceof AgentIdentityError)) throw error;
      stranger = error.url;
      return undefined;
    });
    const [accounts, mandate] = await Promise.all([
      readAccounts(c),
      stranger ? undefined : loadVerifiedMandate(c, session),
    ]);
    if (accounts.some((a) => "error" in a)) throw new Error("An account could not be read");
    // With no current permission, keep the owner's last signed memory choice (e.g. OFF).
    const remembered = mandate ?? (await lastSignedMandate(c, session).catch(() => undefined));
    return {
      accounts: loadedRecords(accounts),
      agent,
      mandate,
      remembered,
      stranger,
    };
  });
  const previous = useSteady(
    useAgentQuery(client.paths.mandates, (c) => mandateHistory(c, session)),
    client.paths.mandates,
  );
  // What is on screen, and anything half filled in, stays while it is read again. The exception
  // is what was read before new permissions were signed, which must never pass for the new ones.
  const query = useSteady(latest, client.workspace);
  const [replaced, setReplaced] = useState<object>();
  const outdated = query.status === "ready" && query.data === replaced;
  const data = query.status === "ready" && !outdated ? query.data : undefined;
  const shown = useRef<object>(undefined);
  shown.current = data;
  const form = useForm<EditorValues>({
    resolver: zodResolver(editorSchema),
    defaultValues: editorDefaults(new Date(), data?.remembered),
  });
  const { resetField, getFieldState } = form;
  useEffect(() => {
    if (data && !getFieldState("memoryScope").isDirty)
      resetField("memoryScope", {
        defaultValue: editorDefaults(new Date(), data.remembered).memoryScope,
      });
  }, [data, resetField, getFieldState]);
  const [editing, setEditing] = useState<Editing | undefined>();
  const workspace = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ mandate: Mandate; turtle: string } | undefined>();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  /** What was just changed, in place of the buttons that changed it. */
  const [saved, setSaved] = useState("");
  const savedNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (saved) savedNotice.current?.focus();
  }, [saved]);
  const [stopping, setStopping] = useState(false);
  const stopButton = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<PendingRevocation | undefined>();
  const accountHashes =
    data?.accounts.flatMap((a) => (a.channelHandleHash ? [a.channelHandleHash] : [])) ?? [];
  // Any app can save an account in the pod, so only those the owner has signed for are ticked.
  const signedFor = signedRecipients(data?.remembered);
  const chosenBefore = accountHashes.filter((hash) => signedFor.has(hash));
  const bindings = [...new Set(data?.accounts.map(accountBinding) ?? [])];
  const focusWorkspace = () => requestAnimationFrame(() => workspace.current?.focus());
  const show = (next: Editing | undefined, review?: typeof preview) => {
    setEditing(next);
    setPreview(review);
    setSaved("");
    setError("");
    // What was asked for opens below the choices, so take the person there.
    focusWorkspace();
  };
  const describe = async (mandate: Mandate) => {
    // Templates keep the person's last memory choice; the form shows it and can change it.
    const next =
      data?.remembered?.memoryScope === undefined || mandate.memoryScope !== undefined
        ? mandate
        : { ...mandate, memoryScope: editorDefaults(new Date(), data.remembered).memoryScope };
    return { mandate: next, turtle: await previewMandate(next, client) };
  };
  const options = (agent: string, recipientHashes: string[]) => ({
    id: `${client.paths.mandates}${crypto.randomUUID()}.trig`,
    ownerWebId: session.webId,
    agentWebId: agent,
    recipientHashes,
    now: new Date(),
  });
  const failed = () => setError("Couldn't prepare your permissions. Try again.");
  const start = (starter: Starter) => {
    if (!data?.agent) return;
    setError("");
    if (starter === "tests") {
      // It asks before every message, so naming an account here lets nothing through by itself.
      const recipients = chosenBefore.length ? chosenBefore : accountHashes;
      if (!recipients.length) {
        setError("Connect one of your accounts first, so your agent has somewhere to write to.");
        return;
      }
      void describe(testsTemplate(options(data.agent, recipients))).then(
        (review) => show(undefined, review),
        failed,
      );
      return;
    }
    const current = starter === "custom" && data.mandate && editorValues(data.mandate);
    form.reset(
      current || {
        ...editorDefaults(new Date(), data.remembered),
        bindings,
        recipients: chosenBefore,
        BookAppointment: starter === "meetings" ? "auto" : "ask",
      },
    );
    show({
      starter,
      note:
        starter === "custom" && data.mandate && !current
          ? "Some of your current permissions can't be shown in this form, so it starts from the usual choices. Signing replaces everything you have now."
          : "",
    });
  };
  const makePreview = form.handleSubmit(async (values) => {
    if (!data?.agent) return;
    setError("");
    setSaved("");
    try {
      const review = await describe(
        buildEditorMandate(values, options(data.agent, values.recipients)),
      );
      setPreview(review);
      focusWorkspace();
    } catch {
      failed();
    }
  });
  const run = (action: () => Promise<unknown>, message: string, notice = SAVED) => {
    if (inFlight.current) return;
    void device.requireKey(() => {
      if (inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      setError("");
      setSaved("");
      setPending(undefined);
      void action()
        .then(
          () => {
            setSaved(notice);
            setPreview(undefined);
            setEditing(undefined);
            setReplaced(shown.current);
            query.reload();
            previous.reload();
            toast.success(message);
          },
          (error) => {
            setPreview(undefined);
            query.reload();
            previous.reload();
            leftUnsaved(lostPermissions(error));
            if (error instanceof PendingRevocation) {
              setPending(error);
              setError(error.message);
            } else {
              setError(
                "Couldn't save your permissions. The previous ones still apply. Review and sign again.",
              );
            }
          },
        )
        .finally(() => {
          inFlight.current = false;
          setBusy(false);
        });
    });
  };
  if (history)
    return (
      <Screen
        title="Earlier permissions"
        lead="Every set of permissions you have signed for your agent."
        back={{ href: "/agent/permissions", label: "Permissions" }}
      >
        {previous.status === "loading" && <LoadingSkeleton label="Loading earlier permissions" />}
        {previous.status === "error" && (
          <ErrorState error="unreachable" actions={{ retry: previous.reload }} />
        )}
        <StaleNotice query={previous} />
        {previous.status === "ready" && !previous.data.length && (
          <EmptyState
            title="No permissions yet"
            body="Each set you sign is kept here, so you can see what your agent was allowed to do and when."
          />
        )}
        <ul className="agent-list">
          {(previous.status === "ready" ? previous.data : []).map((row) => (
            <li className="agent-card" key={row.id}>
              <div className="agent-card-head">
                <h2>
                  {row.validFrom && row.validUntil
                    ? `${formatDate(row.validFrom)} to ${formatDate(row.validUntil)}`
                    : "Dates unknown"}
                </h2>
                <Badge variant={row.status === "active" ? "secondary" : "outline"}>
                  {HISTORY[row.status]}
                </Badge>
              </div>
              {row.signedAt && (
                <p className="agent-muted">
                  Signed <time dateTime={row.signedAt}>{formatWhen(row.signedAt)}</time>
                </p>
              )}
              <details>
                <summary>Details</summary>
                <dl className="agent-facts">
                  <dt>Signed with key</dt>
                  <dd>{row.key}</dd>
                  {row.signedBy && (
                    <>
                      <dt>Signed by</dt>
                      <dd>{row.signedBy}</dd>
                    </>
                  )}
                </dl>
              </details>
            </li>
          ))}
        </ul>
      </Screen>
    );
  // Ending permissions gives nobody anything, so a stranger's name must not take that away.
  const standing =
    !!data?.stranger &&
    (previous.status === "error" ||
      (previous.status === "ready" && previous.data.some(({ status }) => status === "active")));
  const stop = (
    <div className="agent-card-foot">
      <Button
        ref={stopButton}
        variant="outline"
        disabled={busy || !!pending}
        onClick={() => setStopping(true)}
      >
        Stop using these permissions
      </Button>
      <p className="agent-muted">Your agent then can't do anything until you give it new ones.</p>
    </div>
  );
  return (
    <Screen title="Permissions" lead="What your agent may do, and what it has to ask you about.">
      {(query.status === "loading" || (outdated && !query.failed)) && (
        <LoadingSkeleton label="Loading permissions" />
      )}
      {!outdated && <StaleNotice query={query} />}
      {(query.status === "error" || (outdated && query.failed)) && (
        <div role="alert" className="agent-notice">
          <p>Couldn't read your permissions.</p>
          <Button variant="outline" onClick={query.reload}>
            Try again
          </Button>
        </div>
      )}
      {error && (
        <div role="alert" className="agent-notice" data-tone="bad">
          <p>{error}</p>
          {pending && (
            <Button disabled={busy} onClick={() => run(pending.retry, "Permissions updated")}>
              Try again
            </Button>
          )}
        </div>
      )}
      {saved && (
        <p
          ref={savedNotice}
          role="status"
          tabIndex={-1}
          className="agent-notice agent-focus-target"
          data-tone="good"
        >
          {saved}
        </p>
      )}
      {data && (
        <>
          <section className="agent-card" aria-labelledby="agent-current-permissions">
            <div className="agent-card-head">
              <h2 id="agent-current-permissions">What it may do now</h2>
              <Link href="/agent/permissions/history">Earlier permissions</Link>
            </div>
            {data.mandate ? (
              <>
                <MandateDescription mandate={data.mandate} accounts={data.accounts} />
                {stop}
              </>
            ) : data.stranger ? (
              <>
                <div className="agent-notice" data-tone="bad" role="alert">
                  <p>
                    <strong>Something in your pod says your agent is somebody else.</strong> You
                    can't see or change its permissions here until that is put right, because they
                    could go to a stranger. You can still stop your agent in Settings
                    {standing && ", or stop its permissions below"}. If you didn't write that file
                    yourself, delete it. Then, on your agent's computer, run <code>awp setup</code>{" "}
                    again.
                  </p>
                  <details>
                    <summary>Technical details</summary>
                    <p>
                      The file is <code>{data.stranger}</code>
                    </p>
                  </details>
                </div>
                {standing && stop}
              </>
            ) : (
              <p>Nothing. Your agent needs permissions from you before it can act.</p>
            )}
          </section>
          <section className="agent-section" aria-labelledby="agent-change-permissions">
            <div>
              <h2 id="agent-change-permissions">
                {data.mandate ? "Change what it may do" : "Give it permissions"}
              </h2>
              <p className="agent-muted">
                Pick a starting point. You see exactly what it means before you sign anything.
              </p>
            </div>
            {!data.agent && !data.stranger && (
              <p role="status" className="agent-notice">
                Your agent hasn't checked in yet. Start it once, then come back to give it
                permissions.
              </p>
            )}
            <div className="agent-starters">
              {STARTERS.map(({ id, title, body, Icon }) => (
                <div key={id} className="agent-starter">
                  <Icon size={20} aria-hidden="true" />
                  <button
                    type="button"
                    aria-describedby={`agent-starter-${id}`}
                    disabled={!data.agent || busy || !!pending}
                    onClick={() => start(id)}
                  >
                    {title}
                  </button>
                  <p id={`agent-starter-${id}`}>{body}</p>
                </div>
              ))}
            </div>
          </section>
          {(preview || editing) && (
            <div ref={workspace} tabIndex={-1} className="agent-focus-target">
              {preview ? (
                <section className="agent-card" aria-labelledby="agent-review-permissions">
                  <div>
                    <h2 id="agent-review-permissions">Review your permissions</h2>
                    <p className="agent-muted">
                      Nothing changes until you sign. Signing replaces what your agent may do now.
                    </p>
                  </div>
                  <MandateDescription mandate={preview.mandate} accounts={data.accounts} />
                  <details>
                    <summary>Technical details</summary>
                    <pre>{preview.turtle}</pre>
                  </details>
                  <div className="agent-card-foot">
                    {data.agent ? (
                      <Button
                        disabled={busy || !!pending}
                        onClick={() =>
                          run(
                            () => activateMandate(client, session, preview.mandate),
                            "Permissions saved",
                          )
                        }
                      >
                        {busy ? "Signing…" : "Sign and start using"}
                      </Button>
                    ) : (
                      <DisabledAction tip="Start your agent once first">
                        Sign and start using
                      </DisabledAction>
                    )}
                    <Button
                      variant="outline"
                      disabled={busy || !!pending}
                      onClick={() => setPreview(undefined)}
                    >
                      {editing ? "Back to edit" : "Cancel"}
                    </Button>
                  </div>
                </section>
              ) : (
                <PermissionEditor
                  key={editing?.starter}
                  form={form}
                  accounts={data.accounts}
                  bindings={bindings}
                  note={editing?.note ?? ""}
                  disabled={!data.agent || busy || !!pending}
                  onSubmit={makePreview}
                  onCancel={() => setEditing(undefined)}
                />
              )}
            </div>
          )}
        </>
      )}
      <AlertDialog open={stopping} onOpenChange={setStopping}>
        <AlertDialogContent
          className="agent-app"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            stopButton.current?.focus();
          }}
        >
          <AlertDialogTitle>Stop using these permissions?</AlertDialogTitle>
          <AlertDialogDescription>
            Your agent then can't do anything for you, including what you have already approved. To
            start again you choose and sign new permissions.
          </AlertDialogDescription>
          <div className="agent-row">
            <AlertDialogCancel>Keep them</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                setStopping(false);
                run(
                  () => revokeMandate(client, session),
                  "Permissions stopped",
                  "Your agent has no permissions now, so it can't do anything until you give it new ones.",
                );
              }}
            >
              Stop using them
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </Screen>
  );
}
