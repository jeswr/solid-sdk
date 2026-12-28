// AUTHORED-BY Claude Opus 5.6
/** Pictures and files in a message: choosing them, putting them in the pod, and showing them. */
import {
  type AttachmentType,
  attachmentFolder,
  attachmentName,
  attachmentType,
  attachmentUrl,
  type ConversationTurn,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_PICTURE_BYTES,
} from "@jeswr/agent-model";
import { type AgentClient, ConflictError } from "./client";

export const MAX_FILES = MAX_ATTACHMENTS;
/** What the file picker offers. Some systems know a text file by its ending only. */
export const PICKER_KINDS = "image/*,application/pdf,text/*,.txt,.md,.csv,.tsv,.json,.log,.ics";

/** A file in a message that is being written or sent. */
export interface DraftFile {
  /** Keeps files with one name apart, in the box and in the pod. */
  key: string;
  name: string;
  /** What is in it. Not there when it came back into the box from a message already sent. */
  blob?: Blob | undefined;
  /** Where that sent message has it. */
  sent?: string | undefined;
}

const ENDINGS: Record<Exclude<AttachmentType, "text/plain">, readonly string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
};
const PICTURE = /\.(jpe?g|png|gif|webp)$/i;
/** By its name: files are named after what they turned out to be, so it needs no download. */
export const isPicture = (name: string) => PICTURE.test(name);
/** The name with the ending that belongs to what the file is. */
export function namedAs(name: string, type: AttachmentType): string {
  const stem = name.replace(/\.[^.\s]{1,10}$/, "") || name;
  if (type === "text/plain") return isPicture(name) || /\.pdf$/i.test(name) ? `${name}.txt` : name;
  const endings = ENDINGS[type];
  return endings.some((ending) => name.toLowerCase().endsWith(`.${ending}`))
    ? name
    : `${stem}.${endings[0]}`;
}

/** Why a file can't be added, in words for the person who chose it. */
export class FileRefused extends Error {}
/** Files that are words, whatever way they are written down. */
const WORDS = /\.(txt|md|csv|tsv|json|log|ics)$/i;
/** Text as older programs save it, Excel's CSV for instance, in the way that everything reads. */
function older(bytes: Uint8Array): Uint8Array<ArrayBuffer> | undefined {
  const [first, second] = bytes;
  const marked =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : "windows-1252";
  return new TextEncoder().encode(new TextDecoder(marked).decode(bytes));
}
const megabytes = (bytes: number) => `${Math.floor(bytes / 1_000_000)} MB`;

/**
 * A chosen file, ready to send. `redraw` makes a picture small enough and leaves out where it was
 * taken; it gives undefined for what it can't open.
 */
export async function draftFile(
  file: File,
  redraw: (picture: Blob) => Promise<Blob | undefined>,
): Promise<DraftFile> {
  const { name } = file;
  let blob: Blob = file;
  const bytes = async () => new Uint8Array(await blob.arrayBuffer());
  try {
    if (!file.size) throw new FileRefused(`“${name}” is empty.`);
    const start = attachmentType(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    // A GIF stays as it is, because drawing it again would stop it moving.
    if (start !== "image/gif" && (start?.startsWith("image/") || file.type.startsWith("image/"))) {
      const redrawn = await redraw(file);
      // It is never sent as it is, because it may say where it was taken.
      if (!redrawn)
        throw new FileRefused(
          start?.startsWith("image/")
            ? `“${name}” couldn't be opened. It may be damaged, or too large for this device.`
            : `“${name}” is a kind of picture that can't be opened here. Save it as a JPEG or PNG first.`,
        );
      blob = redrawn;
    }
    const limit = start === "image/gif" ? MAX_PICTURE_BYTES : MAX_ATTACHMENT_BYTES;
    if (blob.size > limit)
      throw new FileRefused(
        `“${name}” is too large. ${start === "image/gif" ? "A GIF" : "A file"} can be up to ${megabytes(limit)}.`,
      );
    let type = attachmentType(await bytes());
    if (!type && (WORDS.test(name) || file.type.startsWith("text/"))) {
      const text = older(await bytes());
      type = text && attachmentType(text);
      if (type) blob = new Blob([text as BlobPart]);
    }
    if (!type)
      throw new FileRefused(
        `“${name}” is a kind of file that your agent can't read. Save it as a PDF and add that.`,
      );
    if (type.startsWith("image/") && blob.size > MAX_PICTURE_BYTES)
      throw new FileRefused(`“${name}” is too large for a picture.`);
    return {
      key: crypto.randomUUID().replaceAll("-", ""),
      name: namedAs(name, type),
      blob: blob.slice(0, blob.size, type),
    };
  } catch (error) {
    // A folder that was dropped, or a file that has gone since, can't be read at all.
    throw error instanceof FileRefused ? error : new FileRefused(`“${name}” couldn't be read.`);
  }
}

/** An upload that takes longer than a slow line needs has stalled, and is given up. */
const uploadTime = (size: number) => 60_000 + Math.ceil(size / 25);

/** Where each file was put, so that another try doesn't send it again. */
const stored = new WeakMap<DraftFile, string>();
/** Put the files of a message in its conversation. Gives their addresses, in order. */
export async function storeFiles(
  client: AgentClient,
  conversation: string,
  files: readonly DraftFile[],
): Promise<string[]> {
  const folder = attachmentFolder(conversation);
  // A long time can pass before another try, and the folder may have been cleared away meanwhile.
  if (files.some((file) => stored.has(file))) {
    const there = new Set((await client.list(folder)).map(({ url }) => url));
    for (const file of files) if (!there.has(String(stored.get(file)))) stored.delete(file);
  }
  const known = (file: DraftFile) =>
    [file.sent, stored.get(file)].find((url) => url?.startsWith(conversation));
  if (files.some((file) => !known(file))) await client.createContainer(folder).catch(taken);
  const urls: string[] = [];
  for (const file of files) {
    let url = known(file);
    if (!url) {
      if (!file.blob) throw new Error("This file is no longer here");
      url = attachmentUrl(conversation, file.name, file.key);
      // If it is there, an earlier try should have put it there.
      await putFile(client, url, file.blob);
      stored.set(file, url);
      keep(client, url, Promise.resolve(file.blob));
    }
    urls.push(url);
  }
  return urls;
}
const taken = (error: unknown) => {
  if (!(error instanceof ConflictError)) throw error;
};
/** Write a file once. Another one at its address is never taken for it. */
async function putFile(client: AgentClient, url: string, blob: Blob) {
  try {
    await client.create(url, blob, blob.type, AbortSignal.timeout(uploadTime(blob.size)));
  } catch (error) {
    taken(error);
    const [there, ours] = await Promise.all([
      client.bytes(url, MAX_ATTACHMENT_BYTES),
      blob.arrayBuffer().then((buffer) => new Uint8Array(buffer)),
    ]);
    if (there.length !== ours.length || there.some((byte, at) => byte !== ours[at]))
      throw new Error("Another file has this address");
  }
}
/** Put a file of a deleted conversation back. The same one may be there already. */
export async function restoreFile(client: AgentClient, url: string, blob: Blob) {
  await putFile(client, url, blob);
  keep(client, url, Promise.resolve(blob));
}
/** Where a file stands that was sent, but whose message may never have been. */
export const storedAt = (file: DraftFile) => stored.get(file);
/** Take such a file away again, once no message has it. */
export async function dropFile(client: AgentClient, file: DraftFile) {
  const url = stored.get(file);
  if (!url) return;
  await client.discard(url);
  stored.delete(file);
  filesOf(client).delete(url);
}

/** Files kept in memory: enough for a screen or two, so that a long conversation fits a phone. */
const KEPT = 24;
/** The files that were used last are read once. They are never changed. */
const read = new WeakMap<AgentClient, Map<string, Promise<Blob>>>();
function filesOf(client: AgentClient) {
  const files = read.get(client) ?? new Map<string, Promise<Blob>>();
  read.set(client, files);
  return files;
}
function keep(client: AgentClient, url: string, file: Promise<Blob>) {
  const files = filesOf(client);
  files.delete(url);
  files.set(url, file);
  for (const oldest of files.keys()) {
    if (files.size <= KEPT) break;
    files.delete(oldest);
  }
}
/** What is in a file of a message, as what its bytes say it is and never as a page. */
export function readFile(client: AgentClient, url: string): Promise<Blob> {
  const files = filesOf(client);
  const known = files.get(url);
  if (known) {
    keep(client, url, known);
    return known;
  }
  const reading = client.bytes(url, MAX_ATTACHMENT_BYTES).then((bytes) => {
    const type = attachmentType(bytes) ?? "application/octet-stream";
    return new Blob([bytes], { type });
  });
  keep(client, url, reading);
  // A read that failed is tried again the next time.
  reading.catch(() => files.delete(url));
  return reading;
}
/** Nothing of a deleted conversation is kept. */
export function forgetFiles(client: AgentClient, conversation: string) {
  const files = filesOf(client);
  for (const url of [...files.keys()]) if (url.startsWith(conversation)) files.delete(url);
}

export interface MessageFile {
  url: string;
  name: string;
}
/** The files of a message that are its conversation's own. Any other address is left alone. */
export const messageFiles = (
  turn: Pick<ConversationTurn, "conversation" | "attachments">,
): MessageFile[] =>
  (turn.attachments ?? []).flatMap((url) => {
    const name = attachmentName(turn.conversation, url);
    return name ? [{ url, name }] : [];
  });
/** A sent message's files, to put in the box again. */
export const againFiles = (turn: ConversationTurn): DraftFile[] =>
  messageFiles(turn).map(({ url, name }) => ({ key: url, name, sent: url }));
/** What a message says, or what it brought when it says nothing. */
export const messageWords = (turn: ConversationTurn): string =>
  turn.text.trim() ? turn.text : names(messageFiles(turn));
export const names = (files: readonly { name: string }[]) =>
  files.map(({ name }) => name).join(", ");
