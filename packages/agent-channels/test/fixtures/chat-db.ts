// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ChatDbRow } from "../../src/imessage.js";

/** Synthetic chat.db snapshot projection. message.ROWID, date (as decimal Apple ns),
 * service, text, attributedBody, is_from_me and handle.id from the handle_id join. */
export const handle = "+12025550123";
export const attributed = Buffer.concat([
  Buffer.from(
    "040b73747265616d747970656481e803840140848484124e5341747472696275746564537472696e67008484084e53537472696e67019484012b",
    "hex",
  ),
  Buffer.from([9]),
  Buffer.from("café ☕"),
  Buffer.from([0x86]),
  Buffer.from("private attributes"),
]);
export const row: ChatDbRow = {
  ROWID: 11,
  service: "iMessage",
  handle,
  date: "721692800123456789",
  text: "Hello\u202e!",
  is_from_me: 0,
  attributedBody: null,
};
export const chatDb: readonly ChatDbRow[] = [
  row,
  { ...row, ROWID: 12, is_from_me: 1, text: "outbound" },
  { ...row, ROWID: 13, text: null, attributedBody: attributed },
  { ...row, ROWID: 14, service: "SMS", text: "text message" },
];
