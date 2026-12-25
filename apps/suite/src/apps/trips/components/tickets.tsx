// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
/** The tickets of a booking: added in its form, and opened from its card. */
import {
  bookingName,
  MAX_TICKET_BYTES,
  MAX_TICKETS,
  type Reservation,
  type TicketFile,
  TicketFileError,
  TripsPrivacyError,
  ticketTypes,
} from "@jeswr/solid-trips";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@jeswr/suite-ui";
import { pdfBlobUrl, rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import { FileText, QrCode } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useAccountEpoch } from "@/lib/native/account-epoch";
import { chooseFiles } from "@/shell/pickers/pick";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { pendingTicket, TicketStorageError } from "../lib/data/tickets";
import { useTrips } from "../state/trips-context";

const reasonFor = (cause: unknown, name: string) =>
  cause instanceof TicketStorageError
    ? `“${name}” couldn't be kept on this device. Check its free space and try again.`
    : cause instanceof TicketFileError
      ? cause.reason === "type"
        ? `“${name}” can't be added. A ticket is a PDF or a PNG, JPEG or WebP picture.`
        : `“${name}” can't be added because it is empty or larger than 20 MB.`
      : cause instanceof TripsPrivacyError
        ? `“${name}” wasn't added because your tickets folder is shared, or that couldn't be checked. Look at the sharing of trips/tickets in Drive, then try again.`
        : `“${name}” couldn't be added. Check your connection, then try again.`;

/** A file held on this device waits for the booking to be saved. */
export function TicketField({
  tickets,
  onChange,
  onBusy,
}: {
  tickets: readonly TicketFile[];
  onChange: (change: (now: readonly TicketFile[]) => TicketFile[]) => void;
  /** Told whether a file is on its way, which saving must wait for. */
  onBusy: (busy: boolean) => void;
}) {
  const { tickets: files } = useTrips();
  const connection = useNeedsConnection();
  const input = useRef<HTMLInputElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [adding, setAdding] = useState<string>();
  const [problem, setProblem] = useState<string>();
  if (!files) return null;
  const room = MAX_TICKETS - tickets.length;
  const take = async (chosen: File[]) => {
    onBusy(true);
    const problems: string[] = [];
    if (chosen.length > room) problems.push(`A booking can have ${MAX_TICKETS} tickets.`);
    for (const file of chosen.slice(0, room)) {
      setAdding(file.name);
      try {
        const ticket = await files.add(file);
        onChange((now) => [...now, ticket]);
      } catch (cause) {
        problems.push(reasonFor(cause, file.name));
      }
    }
    setAdding(undefined);
    setProblem(problems.join(" ") || undefined);
    onBusy(false);
  };
  return (
    <fieldset className="tr-tickets" aria-describedby={`${id}-hint`}>
      <legend>Tickets</legend>
      {tickets.length > 0 && (
        <ul>
          {tickets.map((ticket) => (
            <li key={ticket.url}>
              <FileText size={16} aria-hidden="true" />
              <span>{ticket.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove ${ticket.name}`}
                onClick={() => {
                  onChange((now) => now.filter(({ url }) => url !== ticket.url));
                  add.current?.focus();
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={Object.keys(ticketTypes).join(",")}
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          event.target.value = "";
          setProblem(undefined);
          if (chosen.length) void take(chosen);
        }}
      />
      <Button
        ref={add}
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={!!adding || undefined}
        disabled={(connection.disabled && !files.canWait) || room <= 0}
        onClick={() => !adding && chooseFiles(input.current, { maxBytes: MAX_TICKET_BYTES })}
      >
        Add a ticket
      </Button>
      {tickets.some(pendingTicket) && (
        <p role="status" className="tr-hint">
          On this device. Save the booking to send the ticket when you’re online.
        </p>
      )}
      {adding && (
        <p role="status" className="tr-hint">
          Adding {adding}…
        </p>
      )}
      {problem && (
        <p role="alert" className="tr-error">
          {problem}
        </p>
      )}
      <p id={`${id}-hint`} className="tr-hint">
        A PDF or a picture. Only you can open tickets, even when you share the trip.
      </p>
    </fieldset>
  );
}

// WebKit leaves a frame with a blob empty, and phones have no viewer to put in one.
const framesPdf = () =>
  navigator.pdfViewerEnabled !== false && !navigator.vendor.startsWith("Apple");
const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
/** The phone app hands a PDF to the phone's own viewer. */
async function handOff(name: string, file: Blob, signal: AbortSignal): Promise<void> {
  const [{ filesPlugin }, { openPdf }] = await Promise.all([
    import("@jeswr/suite-native/capacitor"),
    import("@jeswr/suite-native"),
  ]);
  const bytes = new Uint8Array(await file.arrayBuffer());
  await openPdf(filesPlugin, `${name}.pdf`, bytes, signal);
}
function TicketDialog({ ticket, close }: { ticket: TicketFile; close: () => void }) {
  const { tickets } = useTrips();
  const epoch = useAccountEpoch();
  const account = useRef(epoch);
  const transfer = useRef<AbortController | undefined>(undefined);
  const [opening, setOpening] = useState(false);
  const [shown, setShown] = useState<{ url: string; file: Blob } | "failed">();
  const [refused, setRefused] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks for the file again.
  useEffect(() => {
    let url: string | undefined;
    let active = true;
    setShown(undefined);
    // A switch to or from the offline copy cancelled the previous handoff.
    setOpening(false);
    setRefused(false);
    if (account.current !== epoch) return;
    tickets?.open(ticket).then(
      (file) => {
        if (!active) return;
        url =
          file.type !== "application/pdf" ? rasterBlobUrl(file) : native ? "" : pdfBlobUrl(file);
        setShown({ url, file });
      },
      () => active && setShown("failed"),
    );
    return () => {
      active = false;
      transfer.current?.abort();
      transfer.current = undefined;
      if (url) URL.revokeObjectURL(url);
    };
  }, [tickets, ticket, attempt, epoch]);
  if (account.current !== epoch) return null;
  const send = async (file: Blob) => {
    if (transfer.current) return;
    const work = new AbortController();
    transfer.current = work;
    setOpening(true);
    setRefused(false);
    try {
      await handOff(ticket.name, file, work.signal);
    } catch {
      if (!work.signal.aborted) setRefused(true);
    } finally {
      if (!work.signal.aborted) {
        transfer.current = undefined;
        setOpening(false);
      }
    }
  };
  const pdf = typeof shown === "object" && shown.file.type === "application/pdf";
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="tr-ticket" aria-describedby={undefined}>
        <DialogTitle>{ticket.name}</DialogTitle>
        {!shown && <p role="status">Opening your ticket…</p>}
        {shown === "failed" && (
          <>
            <p role="alert">
              Couldn't open this ticket. If you have no connection, it isn't saved on this device.
            </p>
            <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
          </>
        )}
        {typeof shown === "object" && !pdf && (
          // biome-ignore lint/performance/noImgElement: a file from the person's own pod.
          <img src={shown.url} alt={`Ticket: ${ticket.name}`} onError={() => setShown("failed")} />
        )}
        {typeof shown === "object" && pdf && !native && framesPdf() && (
          <iframe src={shown.url} title={ticket.name} />
        )}
        {typeof shown === "object" &&
          pdf &&
          (native ? (
            <Button
              aria-disabled={opening || undefined}
              aria-busy={opening}
              onClick={() => void send(shown.file)}
            >
              Open PDF
            </Button>
          ) : (
            <Button asChild variant={framesPdf() ? "outline" : "default"}>
              <a href={shown.url} target="_blank" rel="noopener noreferrer">
                Open PDF<span className="sr-only"> in a new tab</span>
              </a>
            </Button>
          ))}
        {refused && <p role="alert">Couldn't open this PDF on your phone.</p>}
      </DialogContent>
    </Dialog>
  );
}
/** Opens the tickets of a booking from its card. */
export function TicketButton({ item }: { item: Reservation }) {
  const { tickets } = useTrips();
  const [open, setOpen] = useState<TicketFile>();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!tickets) return null;
  const own = (item.tickets ?? []).filter(tickets.owns);
  const [only] = own;
  if (!only) return null;
  const name = bookingName(item);
  const icon = <QrCode size={16} aria-hidden="true" />;
  return (
    <div className="tr-ticket-open">
      {own.length === 1 ? (
        <Button
          ref={trigger}
          variant="outline"
          size="sm"
          aria-label={`Ticket for ${name}`}
          onClick={() => setOpen(only)}
        >
          {icon} Ticket
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={trigger}
              variant="outline"
              size="sm"
              aria-label={`${own.length} tickets for ${name}`}
            >
              {icon} {own.length} tickets
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {own.map((ticket) => (
              <DropdownMenuItem key={ticket.url} onSelect={() => setOpen(ticket)}>
                {ticket.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {open && (
        <TicketDialog
          ticket={open}
          close={() => {
            setOpen(undefined);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        />
      )}
    </div>
  );
}
