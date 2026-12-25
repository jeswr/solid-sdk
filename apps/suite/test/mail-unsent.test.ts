// AUTHORED-BY Claude Opus 5.6
/** The file that hands a message with its files to a desktop email app. */
import PostalMime from "postal-mime";
import { expect, it } from "vitest";
import { unsentMessage } from "../src/apps/mail/lib/client";

const draft = {
  to: ["bob@example.org"],
  cc: ["carol@example.org"],
  subject: "Garden rota: a/b\nBcc: x@example.org",
  text: "Hello Bob\n\nSee the plan.",
};
it("keeps everything, and leaves out what only the sender's app can say", async () => {
  const files = [
    new File([new Uint8Array([0, 10, 255])], "plan.pdf", { type: "application/pdf" }),
    new File(["one\ntwo"], 'no"tes/1.txt', { type: "text/plain; charset=utf-8" }),
    new File(["x"], "//"),
  ];
  const whole = (await unsentMessage({ ...draft, bcc: ["dan@example.org"] }, files)) as File;
  expect(whole.type).toBe("message/rfc822");
  expect(whole.name).toMatch(/^Garden rota a b.*\.eml$/);
  const raw = await whole.text();
  expect(raw).toMatch(/^X-Unsent: 1\r\n/);
  expect(raw).not.toMatch(/^(?:From|Date|Message-ID):/im);
  const read = await PostalMime.parse(raw);
  expect(read.to?.map((to) => to.address)).toEqual(["bob@example.org"]);
  expect(read.cc?.map((to) => to.address)).toEqual(["carol@example.org"]);
  expect(read.bcc?.map((to) => to.address)).toEqual(["dan@example.org"]);
  expect(read.subject).toBe("Garden rota: a/b Bcc: x@example.org");
  expect(read.text?.trim()).toBe("Hello Bob\n\nSee the plan.");
  expect(read.attachments.map((file) => [file.filename, file.mimeType])).toEqual([
    ["plan.pdf", "application/pdf"],
    ["no tes 1.txt", "application/octet-stream"],
    ["file", "application/octet-stream"],
  ]);
  expect(new Uint8Array(read.attachments[0]?.content as ArrayBuffer)).toEqual(
    new Uint8Array([0, 10, 255]),
  );
});
it("gives no file for an address that can't be written in one", async () => {
  expect(await unsentMessage({ ...draft, to: ["bøb@example.org"] }, [])).toBeUndefined();
});
