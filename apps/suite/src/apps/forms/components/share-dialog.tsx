// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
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
import { Download, ExternalLink, QrCode as QrCodeIcon, Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { ContactPicker } from "@/shell/share/contact-picker";
import { MissingAccounts } from "@/shell/share/missing-accounts";
import { useAccountCheck } from "@/shell/share/use-account-check";
import { fileName } from "../lib/csv";
import { type Audience, type FormAccess, FormAccessError, MAX_PEOPLE } from "../lib/data/access";
import { fillLink } from "../lib/form-url";
import { qrCode, qrPath } from "../lib/qr";
import { unfinished } from "../lib/questions";
import { type FormEntry, useForms, useLibrary } from "./forms-context";

const audiences = {
  anyone: { name: "Anyone with the link", about: "No account needed. The link can be passed on." },
  "signed-in": {
    name: "Anyone signed in",
    about: "Anyone with an account who has the link. They agree to use it first.",
  },
  people: { name: "Only people I name", about: "They sign in with the account you name." },
} as const;
type Kind = Audience["kind"];

/** Who can answer a form, in a few words. */
export function accessText(access: FormAccess | "unknown" | undefined): string {
  if (access === undefined) return "Checking…";
  if (access === "unknown") return "Couldn't check";
  if (access.status === "closed") return access.unopened ? "Not open yet" : "Closed";
  if (access.status === "custom") return "Shared another way";
  if (access.audience.kind === "anyone") return "Open to anyone";
  if (access.audience.kind === "signed-in") return "Open to people signed in";
  const { length } = access.audience.webIds;
  return `Open to ${length} ${length === 1 ? "person" : "people"}`;
}

export async function copyFillLink(shape: string) {
  try {
    await navigator.clipboard.writeText(fillLink(window.location.origin, shape));
    toast.success("Link copied");
  } catch {
    toast.error("Couldn't copy the link. Select it in Share and copy it from there.");
  }
}

/** The link as a picture for a poster or a slide. It is made here and sent nowhere. */
function QrCode({ link, name }: { link: string; name: string }) {
  const code = useMemo(() => qrCode(link), [link]);
  if (!code) return <p className="fm-muted">This link is too long for a QR code.</p>;
  const { path, size } = qrPath(code);
  const save = async () => {
    // Ten dots to a square is sharp on an A4 poster.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size * 10;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(10, 10);
    context.fillStyle = "black";
    context.fill(new Path2D(path));
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob) throw new Error("No picture");
    await saveBlob(blob, `${name}-qr-code.png`, "image/png");
  };
  return (
    <div className="fm-qr">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code that opens the form">
        <rect width={size} height={size} fill="white" />
        <path d={path} fill="black" shapeRendering="crispEdges" />
      </svg>
      <div>
        <p>Point a phone's camera at it to open the form.</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void save().catch(() => toast.error("Couldn't save the picture. Try again."))
          }
        >
          <Download aria-hidden="true" /> Save as a picture
        </Button>
      </div>
    </div>
  );
}

/** The link, and every way to hand it on. */
function LinkToSend({ shape, title }: { shape: string; title: string }) {
  const link = fillLink(window.location.origin, shape);
  const [code, setCode] = useState(false);
  const sendable = typeof navigator.share === "function";
  return (
    <div className="fm-field">
      <Label htmlFor="fm-link">Link to send people</Label>
      <div className="fm-link">
        <Input id="fm-link" readOnly value={link} onFocus={(event) => event.target.select()} />
        <Button variant="outline" onClick={() => void copyFillLink(shape)}>
          Copy link
        </Button>
      </div>
      <div className="fm-actions">
        {sendable && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              // Closing the device's own share sheet is not a failure.
              void navigator.share({ title, url: link }).catch(() => undefined)
            }
          >
            <Send aria-hidden="true" /> Send to…
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          aria-expanded={code}
          onClick={() => setCode((shown) => !shown)}
        >
          <QrCodeIcon aria-hidden="true" /> {code ? "Hide QR code" : "QR code"}
        </Button>
        <Button size="sm" variant="outline" asChild>
          <a href={link} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" /> Open the form
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </Button>
      </div>
      {code && <QrCode link={link} name={fileName(title)} />}
    </div>
  );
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
  const [kind, setKind] = useState<Kind>("anyone");
  const [people, setPeople] = useState<SharingPerson[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState<FormAccessError>();
  const content = useRef<HTMLDivElement>(null);
  const show = (next: FormAccess) => {
    setAccess(next);
    put({ ...form, access: next });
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
              <strong>{accessText(access)}</strong>
              {!open && ". Nobody else can see this form."}
            </p>
            {open && <LinkToSend shape={shape} title={form.model.label ?? "Form"} />}
            {issues.length > 0 && (
              <div className="fm-notice">
                <p>Before you open the form:</p>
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
