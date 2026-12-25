// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingSkeleton,
  RadioGroup,
  RadioGroupItem,
  type SharingPerson,
  toast,
} from "@jeswr/suite-ui";
import { Mail, QrCode, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { ContactPicker } from "@/shell/share/contact-picker";
import { MissingAccounts } from "@/shell/share/missing-accounts";
import { useAccountCheck } from "@/shell/share/use-account-check";
import { emailAppLink } from "../../mail/lib/client/handoff";
import { type Audience, type FormAccess, FormAccessError, MAX_PEOPLE } from "../lib/data/access";
import { fillLink } from "../lib/form-url";
import { type FormModel, hasClosed, unfinished } from "../lib/questions";
import { type FormEntry, useForms, useLibrary } from "./forms-context";
import { LinkQr } from "./link-qr";

const audiences = {
  anyone: { name: "Anyone with the link", about: "No account needed. The link can be passed on." },
  "signed-in": {
    name: "Anyone signed in",
    about: "Anyone with an account who has the link. They agree to use it first.",
  },
  people: { name: "Only people I name", about: "They sign in with the account you name." },
} as const;
type Kind = Audience["kind"];

/** Who can answer a form, and until when, in a few words. */
export function accessText(
  access: FormAccess | "unknown" | undefined,
  form: Pick<FormModel, "closes"> = {},
): string {
  if (!isOpen(access) || !form.closes) return audienceText(access);
  return hasClosed(form)
    ? `Closed after ${formatDay(form.closes)}`
    : `${audienceText(access)} until ${formatDay(form.closes)}`;
}
export const isOpen = (access: FormAccess | "unknown" | undefined) =>
  typeof access === "object" && access.status === "open";
function audienceText(access: FormAccess | "unknown" | undefined): string {
  if (access === undefined) return "Checking…";
  if (access === "unknown") return "Couldn't check";
  if (access.status === "closed") return access.unopened ? "Not open yet" : "Closed";
  if (access.status === "custom") return "Shared another way";
  if (access.audience.kind === "anyone") return "Open to anyone";
  if (access.audience.kind === "signed-in") return "Open to people signed in";
  const { length } = access.audience.webIds;
  return `Open to ${length} ${length === 1 ? "person" : "people"}`;
}

/** A phone or tablet that can hand the link to another app. */
function useShareSheet(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    setAvailable(
      typeof navigator.share === "function" && window.matchMedia("(pointer: coarse)").matches,
    );
  }, []);
  return available;
}
function sendFillLink({ shape, label }: FormModel) {
  navigator
    .share({ title: label ?? "Form", url: fillLink(window.location.origin, shape) })
    .catch((error: unknown) => {
      // Closing the sheet is a choice, not a failure.
      if ((error as { name?: string }).name !== "AbortError") void copyFillLink(shape);
    });
}

/** An email to write in the person's own email app, about the form as it is called now. */
function emailLink({ label }: FormModel, link: string) {
  // A link to an email has a limit, and the form's own link is the part that has to fit.
  const subject = [...(label?.trim() || "A form for you")].slice(0, 80).join("");
  const text = `Please fill in this form using the link below.\n\n${link}\n`;
  const { href, paste } = emailAppLink({ to: [], cc: [], subject, text });
  if (!paste.length) return href;
  const shorter = emailAppLink({ to: [], cc: [], subject: "", text });
  return shorter.paste.length ? undefined : shorter.href;
}

export async function copyFillLink(shape: string) {
  try {
    await navigator.clipboard.writeText(fillLink(window.location.origin, shape));
    toast.success("Link copied");
  } catch {
    toast.error("Couldn't copy the link. Select it in Share and copy it from there.");
  }
}

export function ShareDialog({
  form,
  close,
  settle,
}: {
  form: FormEntry;
  close: () => void;
  /** Finish saving first, so that people see the form as it is now. False when it can't be saved. */
  settle?: () => Promise<boolean>;
}) {
  const { put, session } = useForms();
  const { access: control } = useLibrary();
  const { shape } = form.model;
  const [access, setAccess] = useState<FormAccess>();
  // A form that closed after its last day offers the same people again.
  const known = form.access;
  const was = known !== "unknown" && known?.status === "closed" ? known.was : undefined;
  const [kind, setKind] = useState<Kind>(was?.kind ?? "anyone");
  const [people, setPeople] = useState<SharingPerson[]>(
    was?.kind === "people" ? was.webIds.map((webId) => ({ webId })) : [],
  );
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState<FormAccessError>();
  const [showQr, setShowQr] = useState(false);
  const canSend = useShareSheet();
  const content = useRef<HTMLDivElement>(null);
  const show = (next: FormAccess) => {
    setAccess(next);
    put({ ...form, access: next.status === "closed" && was ? { ...next, was } : next });
    if (next.status !== "open") return;
    setKind(next.audience.kind);
    if (next.audience.kind === "people")
      setPeople(next.audience.webIds.map((webId) => ({ webId })));
  };
  const act = async (work: () => Promise<FormAccess>, done?: string) => {
    setBusy(true);
    setProblem(undefined);
    try {
      show(await work());
      if (done) toast.success(done);
    } catch (error) {
      setProblem(error instanceof FormAccessError ? error : new FormAccessError("unknown"));
      // Say what is true now rather than what was asked for.
      await control.read(shape).then(show, () => {
        setAccess(undefined);
        put({ ...form, access: "unknown" });
      });
    } finally {
      setBusy(false);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once when the dialog opens
  useEffect(() => {
    void act(() => control.read(shape));
  }, []);
  const issues = unfinished(form.model);
  const open = access?.status === "open" ? access.audience : undefined;
  // The owner can always answer, so naming them adds nobody.
  const others = people.flatMap(({ webId }) => (webId === session.webId ? [] : [webId]));
  const accounts = useAccountCheck(
    people.map(({ webId }) => webId),
    // People from Contacts come with a name, and people who can answer already were chosen before.
    new Set([
      ...people.flatMap(({ webId, displayName }) => (displayName ? [webId] : [])),
      ...(open?.kind === "people" ? open.webIds : []),
    ]),
  );
  const unknown = kind === "people" ? accounts.missing : [];
  const wanted: Audience = kind === "people" ? { kind, webIds: others } : { kind };
  const changed = JSON.stringify(wanted) !== JSON.stringify(open);
  const ready =
    !issues.length &&
    (kind !== "people" || (!accounts.checking && others.length > 0 && others.length <= MAX_PEOPLE));
  const link = fillLink(window.location.origin, shape);
  const email = emailLink(form.model, link);
  return (
    <Dialog open onOpenChange={(value) => !value && !busy && close()}>
      <DialogContent
        ref={content}
        tabIndex={-1}
        className="fm-share"
        aria-busy={busy}
        onOpenAutoFocus={(event) => {
          // Start at the title: what can be done is still being checked.
          event.preventDefault();
          content.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Who can answer</DialogTitle>
          <DialogDescription>
            People you choose can see the questions and send answers. Only you can read the answers.
          </DialogDescription>
        </DialogHeader>
        <p role="alert" className="fm-problem">
          {problem?.message}
        </p>
        {!access ? (
          busy ? (
            <LoadingSkeleton label="Checking who can answer…" />
          ) : (
            <Button variant="outline" onClick={() => void act(() => control.read(shape))}>
              Try again
            </Button>
          )
        ) : access.status === "custom" ? (
          <>
            <p>
              This form or its answers were shared in another way, perhaps from Files. Make them
              private again before you open the form here. Your answers are kept.
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await control.close(shape);
                  return { status: "closed" };
                }, "Only you can see this form")
              }
            >
              Make it private
            </Button>
          </>
        ) : (
          <>
            <p role="status">
              <strong>{accessText(access, form.model)}</strong>
              {!open && ". Nobody else can see this form."}
            </p>
            {open && (
              <div className="fm-field">
                <Label htmlFor="fm-link">Link to send people</Label>
                <div className="fm-link">
                  <Input
                    id="fm-link"
                    readOnly
                    value={link}
                    onFocus={(event) => event.target.select()}
                  />
                  <Button variant="outline" onClick={() => void copyFillLink(shape)}>
                    Copy link
                  </Button>
                </div>
                <div className="fm-actions">
                  {email ? (
                    <Button variant="outline" asChild>
                      <a href={email} title="Send by email">
                        <Mail aria-hidden="true" /> Email
                      </a>
                    </Button>
                  ) : (
                    <p className="fm-muted">
                      Copy the link into your email. It’s too long to add automatically.
                    </p>
                  )}
                  {canSend && (
                    <Button variant="outline" onClick={() => sendFillLink(form.model)}>
                      <Share2 aria-hidden="true" /> Send link
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    aria-expanded={showQr}
                    onClick={() => setShowQr((shown) => !shown)}
                  >
                    <QrCode aria-hidden="true" /> {showQr ? "Hide QR code" : "Show QR code"}
                  </Button>
                </div>
                {showQr && <LinkQr link={link} name={form.model.label ?? "form"} />}
              </div>
            )}
            {issues.length > 0 && (
              <div className="fm-notice">
                <p>{open ? "To put right:" : "Before you open the form:"}</p>
                <ul>
                  {[...new Set(issues.map(({ message }) => message))].map((message) => (
                    <li key={message}>{message}</li>
                  ))}
                </ul>
              </div>
            )}
            <RadioGroup
              aria-label="Who can answer"
              className="fm-choices"
              disabled={busy}
              value={kind}
              onValueChange={(value) => setKind(value as Kind)}
            >
              {Object.entries(audiences).map(([value, { name, about }]) => (
                <Label key={value} className="fm-choice" htmlFor={`fm-audience-${value}`}>
                  <RadioGroupItem
                    id={`fm-audience-${value}`}
                    value={value}
                    aria-describedby={`fm-audience-${value}-about`}
                  />
                  <span>
                    {name}
                    <span id={`fm-audience-${value}-about`} className="fm-muted">
                      {about}
                    </span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
            {kind === "people" && (
              <>
                <ContactPicker
                  value={people}
                  onChange={setPeople}
                  query={query}
                  onQueryChange={setQuery}
                  useProfile={accounts.profile}
                />
                <MissingAccounts webIds={unknown} />
              </>
            )}
            <div className="fm-actions">
              {(!open || changed) && (
                <Button
                  disabled={busy || !ready}
                  onClick={() =>
                    void act(async () => {
                      if (settle && !(await settle())) throw new FormAccessError("failed");
                      return control.open(shape, wanted);
                    }, "The form is open for answers")
                  }
                >
                  {busy
                    ? "Working…"
                    : unknown.length
                      ? open
                        ? "Change anyway"
                        : "Open anyway"
                      : open
                        ? "Change who can answer"
                        : "Open for answers"}
                </Button>
              )}
              {open && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await control.close(shape);
                      return { status: "closed" };
                    }, "The form is closed")
                  }
                >
                  Stop taking answers
                </Button>
              )}
            </div>
            {open && (
              <p className="fm-muted">
                Closing the form keeps the answers you have. You can open it again later.
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
