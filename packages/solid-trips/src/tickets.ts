// AUTHORED-BY Claude Opus 5.6
/** The files of tickets: a PDF or a picture, told by what is in it and not by its name. */

/** The largest ticket that is kept, in bytes. */
export const MAX_TICKET_BYTES = 20 * 1024 * 1024;
/** What a ticket may be, with the ending its file gets. */
export const ticketTypes = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
} as const;
export type TicketType = keyof typeof ticketTypes;

/** Why a file can't be a ticket. */
export class TicketFileError extends Error {
  constructor(readonly reason: "type" | "size") {
    super(
      reason === "type"
        ? "A ticket is a PDF, PNG, JPEG or WebP file"
        : "A ticket is larger than nothing and at most 20 MB",
    );
    this.name = "TicketFileError";
  }
}
const SIGNATURES: readonly (readonly [TicketType, string, string?])[] = [
  ["application/pdf", "%PDF-"],
  ["image/png", "\x89PNG\r\n\x1a\n"],
  ["image/jpeg", "\xff\xd8\xff"],
  ["image/webp", "RIFF", "WEBP"],
];
/** The file's bytes under the type they begin as, whatever type it came with. */
export async function ticketBlob(file: Blob): Promise<Blob & { readonly type: TicketType }> {
  if (!file.size || file.size > MAX_TICKET_BYTES) throw new TicketFileError("size");
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  const type = SIGNATURES.find(
    ([, start, later = ""]) => head.startsWith(start) && head.startsWith(later, later ? 8 : 0),
  )?.[0];
  if (!type) throw new TicketFileError("type");
  return new Blob([file], { type }) as Blob & { readonly type: TicketType };
}
/** What to call a ticket: the name of its file without the ending. */
export function ticketName(fileName: string): string {
  const name = fileName
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  return name.slice(0, 200).trim() || "Ticket";
}
