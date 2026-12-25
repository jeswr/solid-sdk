// AUTHORED-BY Claude Opus 5.6
import { composeMessage } from "../compose";
import type { DraftInput } from "../model";

/** The one address here is a stand-in: the app that opens the file fills in the sender's own. */
const NOBODY = { email: "nobody@example.org" };
/** What only the app that sends a message can say. */
const SENDERS_OWN = /^(?:From|Date|Message-ID):.*\r\n(?:[ \t].*\r\n)*/gim;
const LEAF = /^(?!multipart\/|message\/|text\/)[\w!#$&^.+-]+\/[\w!#$&^.+-]+$/i;

/** A name that a mail header and every file system take. */
const fileName = (name: string) =>
  name
    .toWellFormed()
    .replace(/[\p{Cc}\\/:*?"<>|\s]+/gu, " ")
    .trim()
    .slice(0, 60) || "file";

/**
 * The message with its files as one `.eml` that isn't sent yet (`X-Unsent`), which desktop email
 * apps open. Undefined where its addresses can't be written in such a file.
 */
export async function unsentMessage(
  { to, cc, bcc = [], subject, text }: DraftInput,
  files: readonly File[],
): Promise<File | undefined> {
  const people = (list: readonly string[]) => list.map((email) => ({ email }));
  const attachments = await Promise.all(
    files.map(async (file) => {
      const type = file.type.slice(0, `${file.type};`.indexOf(";")).trim();
      return {
        filename: fileName(file.name),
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
    `${fileName(subject)}.eml`,
    { type: "message/rfc822" },
  );
}
