// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import {
  credentialFileText,
  inputDate,
  MAX_CREDENTIAL_BYTES,
  parseCredential,
  summariseCredential,
  type WalletItemData,
  type WalletRecord,
} from "@jeswr/solid-wallet";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { Camera, ChevronLeft, FileText, Paperclip, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useConnectionState } from "@/shell/sync/connection-state";
import { boardingPassDetails } from "../lib/boarding-pass";
import { type CodedItem, codeProblem, drawsNumber, parseCode } from "../lib/card-code";
import { joinCardPhotos } from "../lib/card-photos";
import {
  CARD_TYPES,
  type CardType,
  cardType,
  defaultName,
  duplicateCard,
  ownTags,
  storedTags,
} from "../lib/card-types";
import { claimLabel } from "../lib/claims";
import { drawCode } from "../lib/code-engine";
import { addYears, localDay, renewsFrom, storedDay } from "../lib/dates";
import { whyFileStays } from "../lib/files";
import { type PassCard, readPassFile } from "../lib/pass-file";
import { readTicket, writeTicketField } from "../lib/ticket";
import { FILE_TYPES, MAX_FILE_BYTES } from "../state/offline-files";
import { useWallet } from "../state/wallet-context";
import { writeAccessProblem } from "./access-denied";
import { useBlobUrl } from "./attached-file";
import { CardIcon, cardColour } from "./card-face";
import { CodeField } from "./code-field";
import { PassButton, PassList, passType, passWarnings } from "./pass-list";

const conflicted = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "precondition-failed";

/**
 * With a mouse and keyboard the first box is ready to type in. On a touch screen that would bring
 * up the keys over the Scan button, so there the dialog or the new heading is read out first.
 */
function startForm(dialog: HTMLElement | null, changedStep = false) {
  if (!dialog) return;
  // The same scroll container holds the picker and the form. Its old position can hide the
  // heading and the first field, even with focus on the dialog itself.
  dialog.scrollTop = 0;
  const expiry = dialog.querySelector<HTMLElement>(":not([hidden]) > form [data-renew]");
  if (expiry) {
    expiry.focus({ preventScroll: true });
    expiry.scrollIntoView({ block: "center" });
    return;
  }
  const box =
    window.matchMedia("(pointer: fine)").matches &&
    dialog.querySelector<HTMLElement>(":not([hidden]) > form .wallet-first input");
  // When the picker goes away the shell treats focus on the dialog itself as lost. The new
  // heading gives a screen reader the next step's name and leaves Tab at the first control.
  const heading = changedStep && dialog.querySelector<HTMLElement>("[data-form-title]");
  (box || heading || dialog).focus({ preventScroll: true });
}

export function ItemForm({
  item,
  renew = false,
  type: initialType,
  takePass,
  added,
  close,
  closed,
}: {
  item?: WalletRecord | undefined;
  /** The card has a new one in its place: its dates start empty. */
  renew?: boolean;
  type?: CardType | undefined;
  /** Hands over, once, a pass file that was dropped on the page or chosen there. */
  takePass?: (() => File | undefined) | undefined;
  /** Told of the new cards once they are saved. */
  added?: ((items: WalletRecord[], open?: boolean) => void) | undefined;
  close: () => void;
  /** The form has gone: puts the keyboard where the person was. */
  closed?: (() => void) | undefined;
}) {
  const { state, snapshot } = useWallet();
  const [passes, setPasses] = useState<PassCard[]>([]);
  const [passProblem, setPassProblem] = useState("");
  const [readingPass, setReadingPass] = useState(false);
  const [type, setType] = useState(initialType ?? (item && cardType(item)));
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const several = passes.length > 1;
  const step = several
    ? "passes"
    : picking || !type
      ? "pick"
      : type.id === "credential" && !item
        ? "import"
        : "fields";
  const title = item
    ? step === "pick"
      ? "What kind of card is it?"
      : `${renew ? "Renew" : "Edit"} ${item.name}`
    : step === "passes"
      ? "Add these passes"
      : step === "pick"
        ? "What would you like to add?"
        : `Add ${type?.label.toLowerCase()}`;
  const [unsaved, setUnsaved] = useState(false);
  // Closing is a step back in the history, which must not ask once there is nothing to lose.
  const settled = useRef(false);
  useEffect(() => {
    if (!unsaved) return;
    settled.current = false;
    return warnBeforeLeaving(() => !settled.current);
  }, [unsaved]);
  const discard = useDiscardQuestion(
    unsaved,
    item ? "Discard your changes?" : "Discard this card?",
    () => {
      settled.current = true;
      close();
    },
  );
  // A credential and an ordinary card have different forms. Crossing between them unmounts
  // the current draft, unlike changing from one ordinary card to another.
  const nextType = useRef<CardType | undefined>(undefined);
  const switchForm = useDiscardQuestion(unsaved, "Discard this card?", () => {
    setPasses([]);
    setType(nextType.current);
    setPicking(!nextType.current);
  });
  function switchDraft(next?: CardType) {
    nextType.current = next;
    switchForm.close();
  }
  // The back button can take the form away while it saves. What is open then isn't ours to close.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  async function openPass(file: File) {
    setPassProblem("");
    setReadingPass(true);
    const read = await readPassFile(file).catch((reason) => message(reason));
    if (!shown.current) return;
    setReadingPass(false);
    if (typeof read === "string") return setPassProblem(read);
    setPasses(read);
    if (read.length === 1) setType(passType(read[0] as PassCard));
    setPicking(false);
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: a file is handed over once, on opening
  useEffect(() => {
    const file = takePass?.();
    if (file) void openPass(file);
  }, []);
  const dialog = useRef<HTMLDivElement>(null);
  const opened = useRef(step);
  // The kind that was pressed has gone, so the keyboard goes on to the form.
  useLayoutEffect(() => {
    if (opened.current === step) return;
    opened.current = step;
    startForm(dialog.current, true);
  }, [step]);
  // A second press can come before the first has drawn the button as busy.
  const saving = useRef(false);
  /** Include local checks and joining photos, so no later edits go missing behind a pending save. */
  const run: Run = async (submit) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    try {
      await submit();
    } finally {
      saving.current = false;
      if (shown.current) setBusy(false);
    }
  };
  /** Saves, then closes. A failure keeps everything typed on screen. */
  async function save(
    data: WalletItemData,
    options: { file?: Blob | undefined; credential?: string } = {},
  ) {
    if (!shown.current) return;
    let saved: WalletRecord;
    try {
      saved = await state.save(data, item, options.file, options.credential);
    } catch (error) {
      void state.refresh();
      const problem = writeAccessProblem(error);
      if (problem) throw new Error(`${problem} What you typed is still here.`);
      throw new Error(
        conflicted(error)
          ? "This card was changed somewhere else since you opened it. Close this and open the card again to see the latest."
          : "Couldn't save. What you typed is still here, so check your connection and try again.",
      );
    }
    if (!shown.current) return;
    settled.current = true;
    close();
    if (!item) added?.([saved]);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && discard.close()}>
      <DialogContent
        ref={dialog}
        className="wallet-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (step === "pick") {
            // On the first kind, as most cards have no file. With one being read, on the dialog.
            const kind = dialog.current?.querySelector<HTMLElement>(
              ".wallet-picker button:enabled",
            );
            return (kind ?? dialog.current)?.focus();
          }
          startForm(dialog.current);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          closed?.();
        }}
      >
        <DialogTitle tabIndex={-1} data-form-title>
          {title}
        </DialogTitle>
        <DialogDescription className={step === "import" ? "wallet-muted" : "wallet-sr"}>
          {step === "import"
            ? "A digital credential is a file its issuer signed. Wallet keeps the original and checks the signature whenever you open it."
            : step === "pick"
              ? "Choose the kind of card"
              : step === "passes"
                ? "Choose which to add"
                : "Card details"}
        </DialogDescription>
        {step === "pick" && !item && (!type || type.id === "credential") && (
          <>
            <PassButton disabled={readingPass} choose={(file) => void openPass(file)} />
            <p role="status" className={readingPass ? "wallet-muted" : "wallet-sr"}>
              {readingPass ? "Reading the pass…" : ""}
            </p>
            {passProblem && <p role="alert">{passProblem}</p>}
          </>
        )}
        {step === "passes" ? (
          <PassList
            passes={passes}
            items={snapshot.items}
            save={(data) => state.save(data)}
            busy={busy}
            setBusy={setBusy}
            finish={(items) => {
              // Back may have closed the form while they were still being added.
              if (shown.current) close();
              added?.(items, shown.current);
            }}
            cancel={close}
          />
        ) : step === "pick" || !type ? (
          <ul className="wallet-picker">
            {CARD_TYPES.filter((option) => !item || option.id !== "credential").map((option) => (
              <li key={option.id}>
                <button
                  type="button"
                  data-slot="wallet"
                  style={cardColour(option)}
                  aria-current={option === type || undefined}
                  disabled={readingPass}
                  onClick={() => {
                    if (option.id === "credential") return switchDraft(option);
                    setType(option);
                    setPicking(false);
                  }}
                >
                  <span className="wallet-picker-icon">
                    <CardIcon type={option} size={22} />
                  </span>
                  <span>
                    <b>{option.label}</b>
                    <small>{option.hint}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : step === "import" ? (
          <CredentialForm
            busy={busy}
            run={run}
            save={save}
            back={() => switchDraft()}
            onUnsaved={setUnsaved}
          />
        ) : null}
        {!several && type && (item || type.id !== "credential") && (
          // Stays mounted behind the picker, so changing the kind keeps what was typed.
          <div hidden={step !== "fields"}>
            <CardForm
              item={item}
              renew={renew}
              pass={passes[0]}
              type={type}
              busy={busy}
              run={run}
              hidden={step !== "fields"}
              save={save}
              changeType={() => setPicking(true)}
              onUnsaved={setUnsaved}
              close={discard.close}
            />
          </div>
        )}
        {discard.question}
        {switchForm.question}
      </DialogContent>
    </Dialog>
  );
}
type Run = (submit: () => Promise<void>) => Promise<void>;
type Save = (
  data: WalletItemData,
  options?: { file?: Blob | undefined; credential?: string },
) => Promise<void>;

/** Tells the dialog while this form holds something that closing would lose. */
function useUnsaved(unsaved: boolean, onUnsaved: (unsaved: boolean) => void) {
  useEffect(() => {
    onUnsaved(unsaved);
    return () => onUnsaved(false);
  }, [unsaved, onUnsaved]);
}

const useOnline = () => useConnectionState() === "online";
const message = (reason: unknown) =>
  reason instanceof Error ? reason.message : "Couldn't read this. Check it and try again.";

/** Why a card's own code can't be saved as it stands. */
async function unfit(token: string): Promise<string | undefined> {
  const code = parseCode(token);
  if (!code) return undefined;
  const problem = codeProblem(code);
  if (problem) return problem;
  // Without the drawing module there is no telling, and that is no reason not to save.
  const drawing = await drawCode(code).catch(() => undefined);
  return drawing?.shape === "none" ? drawing.problem : undefined;
}

function CardForm({
  item,
  renew,
  pass,
  type,
  busy,
  run,
  hidden,
  save,
  changeType,
  onUnsaved,
  close,
}: {
  item?: (WalletRecord & CodedItem) | undefined;
  renew: boolean;
  /** Read from a pass file, to be looked over before it is added. */
  pass?: PassCard | undefined;
  type: CardType;
  busy: boolean;
  run: Run;
  /** Behind the picker of another kind. */
  hidden: boolean;
  save: Save;
  changeType: () => void;
  onUnsaved: (unsaved: boolean) => void;
  close: () => void;
}) {
  const online = useOnline();
  const { session, snapshot } = useWallet();
  const stays =
    item?.file && whyFileStays({ ...item, file: item.file }, snapshot, session.storageUrl);
  const prefix = useId();
  const [warnings] = useState(() => (pass ? passWarnings(pass, snapshot.items) : []));
  const signed = !!item?.credential;
  const [name, setName] = useState(item?.name ?? pass?.name ?? "");
  const [identifier, setIdentifier] = useState(item?.identifier ?? pass?.identifier ?? "");
  const [code, setCode] = useState(item?.code ?? pass?.code ?? "");
  const [issuer, setIssuer] = useState(item?.issuerName ?? pass?.issuer ?? "");
  const [holder, setHolder] = useState(item?.holderName ?? pass?.holder ?? "");
  const [from, setFrom] = useState(item?.validFrom && !renew ? storedDay(item.validFrom) : "");
  const [expires, setExpires] = useState(
    item?.expires && !renew ? storedDay(item.expires) : (pass?.date ?? ""),
  );
  const [notes, setNotes] = useState(item?.notes ?? pass?.notes ?? "");
  const ticket = type.dated && !signed ? readTicket(notes) : undefined;
  const [tags, setTags] = useState((item ? ownTags(item) : []).join(", "));
  const [file, setFile] = useState<File>();
  const [back, setBack] = useState<File>();
  const [attached, setAttached] = useState(item?.file);
  const fileField = useRef<HTMLFieldSetElement>(null);
  const typed = JSON.stringify([
    name,
    identifier,
    code,
    issuer,
    holder,
    from,
    expires,
    notes,
    tags,
    attached,
  ]);
  const [asOpened] = useState(typed);
  useUnsaved(typed !== asOpened || !!file, onUnsaved);
  const [reading, setReading] = useState(false);
  const [duplicate, setDuplicate] = useState<ReturnType<typeof duplicateCard>>();
  const [invalid, setInvalid] = useState<{ field: string; text: string }>();
  const [error, setError] = useState("");
  const alert = useRef<HTMLParagraphElement>(null);
  const picture = useBlobUrl(file?.type.startsWith("image/") ? file : undefined);
  const reverse = useBlobUrl(back);
  // A field this type doesn't ask for still shows while there is something in it, so nothing is
  // saved out of sight.
  const hasFrom = !signed && (type.from || !!item?.validFrom || !!from);
  const hasHolder = !signed && (type.holder || !!item?.holderName || !!holder);
  const hasCode = !signed && (type.scannable || !!item?.code || !!code);
  const today = localDay(new Date());
  const start = from || (renew ? renewsFrom(type, item?.expires, new Date()) : today);
  function fail(text: string) {
    setError(text);
    requestAnimationFrame(() => alert.current?.scrollIntoView({ block: "nearest" }));
  }
  function askFor(field: string, text: string) {
    setInvalid({ field, text });
    requestAnimationFrame(() => {
      const input = document.getElementById(`${prefix}-${field}`);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: "center" });
    });
  }
  const issue = (field: string) =>
    invalid?.field === field && (
      <p id={`${prefix}-issue`} role="alert">
        {invalid.text}
      </p>
    );
  const described = (field: string) =>
    invalid?.field === field
      ? ({ "aria-invalid": true, "aria-describedby": `${prefix}-issue` } as const)
      : {};
  /** A boarding pass's code says what would otherwise be typed. What is there already stays. */
  function fromCode(found: string): boolean {
    const details = type.id === "ticket" ? boardingPassDetails(found, new Date()) : undefined;
    if (!details) return false;
    const filled = (
      [
        [name, details.name, setName],
        [identifier, details.identifier, setIdentifier],
        [holder, details.holder, setHolder],
        [expires, details.date, setExpires],
        [notes, details.notes, setNotes],
      ] as const
    ).filter(([present, value, set]) => {
      if (present.trim() || !value) return false;
      set(value);
      return true;
    });
    return filled.length > 0;
  }
  function choose(next: File | undefined, second = false) {
    if (!next) return;
    if (second && !next.type.startsWith("image/")) return fail("Choose a photo of the back.");
    if (!FILE_TYPES.includes(next.type))
      return fail("Choose a photo (JPEG, PNG or WebP) or a PDF.");
    if (!next.size) return fail("This file is empty. Choose another photo or PDF.");
    if (next.size > MAX_FILE_BYTES) return fail("Choose a file smaller than 10 MB.");
    setError("");
    if (second) setBack(next);
    else setFile(next);
    requestAnimationFrame(() => fileField.current?.focus());
  }
  async function submit(confirmed: boolean) {
    if (busy || reading) return;
    if (!online) throw new Error("You're offline. Reconnect, then save.");
    if (
      !signed &&
      !name.trim() &&
      !issuer.trim() &&
      !identifier.trim() &&
      !code &&
      !file &&
      !attached
    )
      return askFor("name", "Give the card a name or add a number, a photo or a code.");
    // A signed card's dates are what its issuer said, times included.
    const validFrom = signed ? item.validFrom : inputDate(from);
    const until = signed ? item.expires : inputDate(expires);
    // A date input fills in 0027 for 27. An existing historical or signed date can stay.
    if (!signed) {
      for (const [field, date, old] of [
        ["from", validFrom, item?.validFrom],
        ["expires", until, item?.expires],
      ] as const) {
        if (date && date.getUTCFullYear() < 1900 && (!old || storedDay(old) !== storedDay(date)))
          return askFor(field, "Enter a four-digit year from 1900 onwards, like 2027.");
      }
    }
    if (renew && !until)
      throw new Error("Enter the new expiry date, so Wallet can warn you before it runs out.");
    if (validFrom && until && validFrom > until)
      throw new Error("The expiry date is before the start date.");
    const problem = code !== (item?.code ?? "") ? await unfit(code) : undefined;
    if (problem) throw new Error(problem);
    if (!item && !pass && !confirmed) {
      const same = duplicateCard(snapshot.items, type, identifier, code);
      if (same) return setDuplicate(same);
    }
    const now = new Date();
    const data: CodedItem = {
      created: item?.created ?? now,
      modified: now,
      name: name.trim() || defaultName(type, issuer),
      kind: type.kind,
      identifier: identifier.trim() || undefined,
      code: code || undefined,
      issuerName: issuer.trim() || undefined,
      holderName: holder.trim() || undefined,
      validFrom,
      expires: until,
      notes: notes.trim() || undefined,
      tags: storedTags(tags),
      favourite: item?.favourite ?? false,
      position: item?.position,
      file: attached,
      credential: item?.credential,
    };
    await save(data, { file: file && back ? await joinCardPhotos(file, back) : file });
  }
  const text = (
    key: string,
    label: string,
    value: string,
    set: (value: string) => void,
    placeholder = "",
  ) => (
    <div>
      <Label htmlFor={`${prefix}-${key}`}>{label}</Label>
      <Input
        id={`${prefix}-${key}`}
        {...described(key)}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        maxLength={1000}
        onChange={(event) => set(event.target.value)}
      />
      {issue(key)}
    </div>
  );
  return (
    <form
      className="wallet-form"
      aria-busy={busy}
      onChange={() => setInvalid(undefined)}
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        setInvalid(undefined);
        if (!reading) void run(() => submit(false)).catch((reason) => fail(message(reason)));
      }}
    >
      <fieldset disabled={busy} className="wallet-form-fields">
        {!signed && (
          <div className="wallet-form-type" style={cardColour(type)}>
            <span className="wallet-picker-icon">
              <CardIcon type={type} size={22} />
            </span>
            <b>{type.label}</b>
            <Button variant="ghost" onClick={() => !busy && changeType()} disabled={busy}>
              Change
            </Button>
          </div>
        )}
        {pass && (
          <div className="wallet-notice" role="status">
            <p>Filled in from the pass. Look it over, then add it.</p>
            {warnings.map((line) => (
              <p key={line}>
                <b>{line}</b>
              </p>
            ))}
          </div>
        )}
        {renew && (
          <p className="wallet-muted">
            Enter the new dates. Change the number, the code or the photo if they are different.
          </p>
        )}
        {!signed && (
          <div className="wallet-first">
            {text("identifier", type.numberLabel, identifier, setIdentifier)}
          </div>
        )}
        {hasCode && (
          <CodeField
            code={code}
            setCode={setCode}
            onFound={fromCode}
            number={identifier}
            setNumber={setIdentifier}
            fromNumber={drawsNumber(type)}
            hidden={hidden}
            onReading={setReading}
          />
        )}
        {!signed && text("issuer", type.issuerLabel, issuer, setIssuer, type.issuerExample)}
        {text("name", "Name for this card", name, setName, defaultName(type, issuer))}
        {hasHolder && text("holder", "Name on the card", holder, setHolder)}
        {!signed && (
          <div className="wallet-dates">
            {hasFrom && (
              <div>
                <Label htmlFor={`${prefix}-from`}>Valid from</Label>
                <Input
                  type="date"
                  id={`${prefix}-from`}
                  {...described("from")}
                  value={from}
                  onChange={(event) => setFrom(event.target.value)}
                />
                {issue("from")}
              </div>
            )}
            <div>
              <Label htmlFor={`${prefix}-expires`}>{type.dated ? "Date" : "Expires"}</Label>
              <Input
                type="date"
                id={`${prefix}-expires`}
                {...described("expires")}
                data-renew={renew || undefined}
                value={expires}
                onChange={(event) => setExpires(event.target.value)}
              />
              {issue("expires")}
            </div>
            {ticket && (
              <>
                <div>
                  <Label htmlFor={`${prefix}-time`}>Time</Label>
                  <Input
                    id={`${prefix}-time`}
                    type="time"
                    aria-describedby={`${prefix}-ticket-hint`}
                    value={ticket.time ? ticket.time.padStart(5, "0") : ""}
                    onChange={(event) =>
                      setNotes(writeTicketField(notes, "time", event.target.value))
                    }
                  />
                </div>
                {text("seat", "Seat", ticket.seat, (value) =>
                  setNotes(writeTicketField(notes, "seat", value)),
                )}
                {text("gate", "Gate", ticket.gate, (value) =>
                  setNotes(writeTicketField(notes, "gate", value)),
                )}
                <p id={`${prefix}-ticket-hint`} className="wallet-muted wallet-ticket-hint">
                  Use the local time on the ticket. Time, seat and gate also appear in Notes.
                </p>
              </>
            )}
            {type.years && (
              <fieldset className="wallet-quick">
                <legend>
                  {from && hasFrom
                    ? "Expires after its start date"
                    : start > today
                      ? "Expires after the old one ends"
                      : "Expires from today"}
                </legend>
                {type.years.map((years) => (
                  <button
                    key={years}
                    type="button"
                    className="wallet-chip"
                    data-slot="wallet"
                    aria-pressed={expires === addYears(start, years)}
                    onClick={() => setExpires(addYears(start, years))}
                  >
                    {years === 1 ? "1 year" : `${years} years`}
                  </button>
                ))}
              </fieldset>
            )}
          </div>
        )}
        {!signed && (
          <fieldset className="wallet-attach" ref={fileField} tabIndex={-1}>
            <legend>Photo or PDF</legend>
            {!file && <p className="wallet-muted">For both sides, choose the front photo first.</p>}
            {attached && !file && (
              <div className="wallet-attached">
                <FileText size={28} aria-hidden="true" />
                <span>One is attached to this card</span>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setAttached(undefined);
                    fileField.current?.focus();
                  }}
                >
                  <X aria-hidden="true" /> Remove
                </Button>
              </div>
            )}
            {item?.file && (file || !attached) && (
              <p className="wallet-muted">
                {stays
                  ? `The old one stays, because ${stays}.`
                  : "The old one is deleted when you save."}
              </p>
            )}
            {file ? (
              <div className="wallet-attached">
                {picture ? (
                  // biome-ignore lint/performance/noImgElement: a private file held in memory, which the image optimiser cannot fetch
                  <img src={picture} alt="" />
                ) : (
                  <FileText size={28} aria-hidden="true" />
                )}
                <span>
                  {back && "Front · "}
                  {file.name}
                </span>
                {!back && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFile(undefined);
                      setError("");
                      fileField.current?.focus();
                    }}
                  >
                    <X aria-hidden="true" /> Remove
                  </Button>
                )}
              </div>
            ) : (
              <div className="wallet-row">
                <label className="wallet-file wallet-camera">
                  <Camera size={20} aria-hidden="true" /> Take a photo
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(event) => choose(event.target.files?.[0])}
                  />
                </label>
                <label className="wallet-file">
                  <Paperclip size={20} aria-hidden="true" />{" "}
                  {attached ? "Choose another" : "Choose a file"}
                  <input
                    type="file"
                    accept={FILE_TYPES.join(",")}
                    onChange={(event) => choose(event.target.files?.[0])}
                  />
                </label>
              </div>
            )}
            {back ? (
              <>
                <div className="wallet-attached">
                  {reverse && (
                    // biome-ignore lint/performance/noImgElement: a private picture from the file chooser
                    <img src={reverse} alt="" />
                  )}
                  <span>Back · {back.name}</span>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setBack(undefined);
                      setError("");
                      fileField.current?.focus();
                    }}
                  >
                    <X aria-hidden="true" /> Remove back
                  </Button>
                </div>
                <p className="wallet-muted">
                  Wallet joins both photos in one image. Large photos shrink to fit. Keep the
                  originals.
                </p>
              </>
            ) : (
              file?.type.startsWith("image/") && (
                <label className="wallet-file">
                  <Paperclip size={20} aria-hidden="true" /> Add back photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(event) => choose(event.target.files?.[0], true)}
                  />
                </label>
              )
            )}
          </fieldset>
        )}
        <div>
          <Label htmlFor={`${prefix}-notes`}>Notes</Label>
          <Textarea
            id={`${prefix}-notes`}
            rows={2}
            value={notes}
            maxLength={10000}
            placeholder={type.id === "insurance" ? "Helpline number, what it covers" : ""}
            onChange={(event) => setNotes(event.target.value)}
          />
        </div>
        <details open={tags !== "" || undefined}>
          <summary>Tags</summary>
          <Label htmlFor={`${prefix}-tags`}>Tags, separated by commas</Label>
          <Input
            id={`${prefix}-tags`}
            value={tags}
            onChange={(event) => setTags(event.target.value)}
          />
        </details>
      </fieldset>
      {error && (
        <p role="alert" ref={alert}>
          {error}
        </p>
      )}
      <div className="wallet-row wallet-form-foot">
        <Button variant="outline" onClick={() => !busy && close()} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={!online || busy || reading}>
          {busy ? "Saving…" : item ? "Save changes" : "Add to wallet"}
        </Button>
      </div>
      <AlertDialog open={!!duplicate} onOpenChange={(open) => !open && setDuplicate(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add another copy?</AlertDialogTitle>
            <AlertDialogDescription>
              “{duplicate?.card.name}” in your wallet already has this {duplicate?.by}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => run(() => submit(true)).catch((reason) => fail(message(reason)))}
            >
              Add another
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

function CredentialForm({
  busy,
  run,
  save,
  back,
  onUnsaved,
}: {
  busy: boolean;
  run: Run;
  save: Save;
  back: () => void;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const online = useOnline();
  const prefix = useId();
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  useUnsaved(!!(name.trim() || source.trim()), onUnsaved);
  const [error, setError] = useState("");
  const latest = useRef(0);
  const [reading, setReading] = useState(false);
  const [replacement, setReplacement] = useState<string>();
  async function choose(selected: File) {
    const request = ++latest.current;
    setError("");
    setReading(true);
    try {
      if (selected.size > MAX_CREDENTIAL_BYTES)
        return setError("This file is too large for a credential.");
      const text = credentialFileText(await selected.arrayBuffer());
      if (request !== latest.current) return;
      if (!text.trim()) return setError("This file is empty.");
      if (source && source !== text) setReplacement(text);
      else setSource(text);
    } catch {
      if (request === latest.current) setError("Couldn't read this file.");
    } finally {
      if (request === latest.current) setReading(false);
    }
  }
  async function submit() {
    if (!online) throw new Error("You're offline. Reconnect, then save.");
    if (!source.trim()) throw new Error("Choose the credential's file, or paste its text.");
    const parsed = await parseCredential(source).catch((reason) => {
      throw reason instanceof SyntaxError
        ? new Error("This isn't a credential file. It should start with { and end with }.")
        : reason;
    });
    const summary = summariseCredential(parsed);
    const kind = summary.types.filter((type) => !type.endsWith("VerifiableCredential")).at(0);
    const now = new Date();
    const date = (value: string | undefined) => (value ? new Date(value) : undefined);
    await save(
      {
        created: now,
        modified: now,
        name: name.trim() || (kind ? claimLabel(kind) : "Credential"),
        kind: "verifiable-credential",
        issuerName: summary.issuer,
        holderName: summary.holderName,
        validFrom: date(summary.validFrom),
        expires: date(summary.validUntil),
        tags: [],
      },
      { credential: source },
    );
  }
  return (
    <form
      className="wallet-form"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        if (!reading) run(submit).catch((reason) => setError(message(reason)));
      }}
    >
      <fieldset disabled={busy} className="wallet-form-fields">
        <label className="wallet-file wallet-file-large">
          <Paperclip size={20} aria-hidden="true" /> Choose the credential file
          <input
            type="file"
            accept=".json,.jsonld,application/json,application/ld+json"
            onChange={(event) => {
              const selected = event.target.files?.[0];
              if (!selected) return;
              event.target.value = "";
              void choose(selected);
            }}
          />
        </label>
        <div>
          <Label htmlFor={`${prefix}-json`}>Or paste its text</Label>
          <Textarea
            id={`${prefix}-json`}
            className="wallet-source"
            maxLength={MAX_CREDENTIAL_BYTES}
            rows={6}
            value={source}
            spellCheck={false}
            onChange={(event) => {
              ++latest.current;
              setReading(false);
              setError("");
              setSource(event.target.value);
            }}
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-vc-name`}>Name for this card (optional)</Label>
          <Input
            id={`${prefix}-vc-name`}
            maxLength={1000}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
      </fieldset>
      {reading && <p role="status">Reading the file…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="wallet-row wallet-form-foot">
        <Button variant="outline" onClick={() => !busy && back()} disabled={busy}>
          <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" /> Back
        </Button>
        <Button type="submit" disabled={!online || busy || reading}>
          {busy ? "Saving…" : "Add to wallet"}
        </Button>
      </div>
      <AlertDialog
        open={replacement !== undefined}
        onOpenChange={(open) => !open && setReplacement(undefined)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace the credential text?</AlertDialogTitle>
            <AlertDialogDescription>
              Using this file will replace the text you entered. The card name will stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => replacement && setSource(replacement)}>
              Replace text
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
