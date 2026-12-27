// AUTHORED-BY Claude Opus 5.6
/** What the picker lists, and how a choice becomes a file or a link. */
import type { DocumentApp, DriveClient, DriveItem } from "@/apps/drive/lib/client/client";
import { nameOf } from "@/apps/drive/lib/files/paths";
import { resolveContentType } from "@/apps/drive/lib/files/resolve-content-type";
import type { LibraryPhoto } from "@/apps/photos/lib/data/library";
import type { PickedLink } from "./pick";

export interface Choice {
  /** Where its bytes are. */
  readonly url: string;
  /** The item's own address, when that is another one: a photo's record. */
  readonly item?: string;
  readonly name: string;
  readonly kind: PickedLink["kind"];
  readonly type?: string;
  readonly size?: number;
  readonly app?: DocumentApp;
}

/** Files larger than this are not read into memory for a caller that names no limit. */
export const DEFAULT_LIMIT = 100 * 1024 * 1024;

const PICTURES = /^(?:image\/|\.(?:avif|gif|heic|heif|jpe?g|png|svg|webp)$)/i;
const parts = (accept: string) =>
  accept
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

/** Whether a file input with this `accept` would take the file. An unknown type is let through. */
export function accepts(accept: string, name: string, type: string | undefined): boolean {
  const wanted = parts(accept);
  if (!wanted.length || wanted.includes("*/*")) return true;
  const file = name.toLowerCase();
  if (wanted.some((part) => part.startsWith(".") && file.endsWith(part))) return true;
  if (!type) return true;
  return wanted.some((part) =>
    part.endsWith("/*") ? type.startsWith(part.slice(0, -1)) : part === type,
  );
}

/** The caller takes pictures and nothing else, so Photos is the better place to start. */
export function onlyPictures(accept: string): boolean {
  const wanted = parts(accept);
  return wanted.length > 0 && wanted.every((part) => PICTURES.test(part));
}

/** Photos holds pictures and videos: it is no use to a caller that takes neither. */
export function takesPhotos(accept: string): boolean {
  const wanted = parts(accept);
  return (
    !wanted.length ||
    wanted.some((part) => part === "*/*" || part.startsWith("video/") || PICTURES.test(part))
  );
}

export function driveChoice(item: DriveItem): Choice {
  const type = item.app ? undefined : resolveContentType(item.name, item.contentType);
  return {
    url: item.url,
    name: item.name,
    kind: item.app ? "document" : "file",
    ...(item.app ? { app: item.app } : {}),
    ...(type ? { type } : {}),
    ...(item.size === undefined ? {} : { size: item.size }),
  };
}

/** The Office file that each app's documents can be added as. Notes have none. */
const OFFICE: Partial<Record<DocumentApp, { ending: string; type: string }>> = {
  docs: {
    ending: "docx",
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  sheets: {
    ending: "xlsx",
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  },
  slides: {
    ending: "pptx",
    type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  },
};

/** The caller takes files that a document could be added as. */
export const takesOffice = (accept: string) =>
  Object.values(OFFICE).some(({ ending, type }) => accepts(accept, `a.${ending}`, type));

/** A name that every system can save a file under. */
export function officeName(title: string, app: DocumentApp): string {
  const name = title
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 120);
  return `${name || app}.${OFFICE[app]?.ending}`;
}

/**
 * A document as the Office file it becomes when it is added. What its app stores says nothing of
 * that file's size, so there is none.
 */
export function officeChoice(item: DriveItem): Choice | undefined {
  const { app, url, name } = item;
  const office = app && OFFICE[app];
  return office && { url, name: officeName(name, app), kind: "document", type: office.type, app };
}

const extension = (name: string) => /\.[a-z\d]{2,5}$/i.exec(name)?.[0] ?? "";

/** A photo by its title, with the ending of the file behind it, which its type is read from. */
export function photoChoice(photo: LibraryPhoto, size: number | undefined): Choice {
  const file = nameOf(photo.contentUrl);
  const type = resolveContentType(file);
  const title = photo.name.trim() || file;
  // An attachment without its ending opens in nothing.
  const name = extension(title) || !type ? title : `${title}${extension(file)}`;
  return {
    url: photo.contentUrl,
    item: photo.ref,
    name,
    kind: "photo",
    ...(type ? { type } : {}),
    ...(size === undefined ? {} : { size }),
  };
}

export const linkOf = ({ url, item, name, kind, type, app }: Choice): PickedLink => ({
  url: item ?? url,
  title: name,
  kind,
  ...(type ? { type } : {}),
  ...(app ? { app } : {}),
});

/** Every word typed is in the name or one of the other texts, in any order. */
export function matches(query: string, ...texts: readonly (string | undefined)[]): boolean {
  const text = texts.join(" ").toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

/** A choice that can't be used, said in the picker beside its name. */
export class ChoiceError extends Error {
  constructor(readonly reason: "large" | "type" | "open") {
    super(reason);
  }
}

/** The bytes of a choice, read with the account's own access and never past `limit`. */
export async function readChoice(
  client: Pick<DriveClient, "readLimited">,
  choice: Choice,
  { accept, limit, signal }: { accept: string; limit: number; signal: AbortSignal },
): Promise<File> {
  const blob = await client.readLimited(choice.url, limit, { signal });
  signal.throwIfAborted();
  if (!blob) throw new ChoiceError("large");
  const type = choice.type ?? resolveContentType(choice.name, blob.type) ?? "";
  // The storage knows the type of a file whose name says nothing.
  if (!accepts(accept, choice.name, type || "application/octet-stream"))
    throw new ChoiceError("type");
  return new File([blob], choice.name, { type });
}
