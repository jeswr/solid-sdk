// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { composeMessage } from "../compose";
import { type DraftInput, MAX_DRAFT_ATTACHMENT_BYTES } from "../model";

/** A single handover fits at most one full-size attachment. Larger sets stay available separately. */
export const MAX_HANDOFF_BYTES = MAX_DRAFT_ATTACHMENT_BYTES;

/** The one address here is a stand-in: the app that opens the file fills in the sender's own. */
const NOBODY = { email: "nobody@example.org" };
/** What only the app that sends a message can say. */
const SENDERS_OWN = /^(?:From|Date|Message-ID):.*\r\n(?:[ \t].*\r\n)*/gim;
const LEAF = /^(?!multipart\/|message\/|text\/)[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/i;

/** A name that a mail header and every file system take. */
const clean = (name: string) =>
  name
    .toWellFormed()
    .normalize()
    .replace(/[\p{Cc}\\/:*?"<>|\s]+/gu, " ")
    .trim() || "file";

const encoder = new TextEncoder();
function fitBytes(name: string, bytes: number) {
  let result = "";
  for (const point of name) {
    bytes -= encoder.encode(point).length;
    if (bytes < 0) break;
    result += point;
  }
  return result;
}

/** The composer permits 180 UTF-8 bytes. Reserve the extension and any distinguishing suffix. */
function fileName(name: string, taken: Set<string>) {
  const safe = clean(name);
  const dot = safe.lastIndexOf(".");
  const extension = dot > 0 && encoder.encode(safe.slice(dot)).length <= 128 ? safe.slice(dot) : "";
  const stem = safe.slice(0, safe.length - extension.length);
  for (let index = 0; ; index++) {
    const end = index ? ` (${index})${extension}` : extension;
    const candidate = fitBytes(stem, 180 - encoder.encode(end).length).trimEnd() + end;
    const key = candidate.toLowerCase();
    if (taken.has(key)) continue;
    taken.add(key);
    return candidate;
  }
}

/**
 * The message with its files as one `.eml` that isn't sent yet (`X-Unsent`), which desktop email
 * apps open. Undefined where its addresses can't be written in such a file.
 */
export async function unsentMessage(
  { to, cc, bcc = [], subject, text }: DraftInput,
  files: readonly File[],
): Promise<File | undefined> {
  if (files.reduce((total, file) => total + file.size, 0) > MAX_HANDOFF_BYTES) return undefined;
  const taken = new Set<string>();
  const people = (list: readonly string[]) => list.map((email) => ({ email }));
  const attachments = await Promise.all(
    files.map(async (file) => {
      const type = file.type.slice(0, `${file.type};`.indexOf(";")).trim();
      return {
        filename: fileName(file.name, taken),
        // Text would have to have its line ends changed; as plain bytes a file stays what it is.
        contentType: LEAF.test(type) ? type : "application/octet-stream",
        data: new Uint8Array(await file.arrayBuffer()),
      };
    }),
  );
  let raw: string;
  try {
    raw = composeMessage(
      {
        from: NOBODY,
        to: people(to),
        cc: people(cc),
        bcc: people(bcc),
        subject: subject.toWellFormed().replace(/\p{Cc}+/gu, " "),
        text: text.toWellFormed(),
        attachments,
      },
      {
        clock: () => new Date(),
        randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
        messageIdDomain: "example.org",
      },
    ).raw;
  } catch {
    return undefined;
  }
  const end = raw.indexOf("\r\n\r\n") + 2;
  const headers = raw.slice(0, end).replace(SENDERS_OWN, "");
  const hidden = bcc.length ? `Bcc: ${bcc.join(",\r\n ")}\r\n` : "";
  return new File(
    [`X-Unsent: 1\r\n${hidden}${headers}${raw.slice(end)}`],
    `${fitBytes(clean(subject), 176)}.eml`,
    { type: "message/rfc822" },
  );
}
