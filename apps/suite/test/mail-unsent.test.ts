// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** The file that hands a message with its files to a desktop email app. */
import PostalMime from "postal-mime";
import { expect, it, vi } from "vitest";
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

it("keeps distinct names and extensions after cleaning and shortening to 180 UTF-8 bytes", async () => {
  const long = "a".repeat(220);
  const names = [
    `${long}-first.pdf`,
    `${long}-next.pdf`,
    `${"🍎".repeat(55)}.png`,
    "a/b.csv",
    "A:B.csv",
    "report-with-a-fairly-long-name-that-fits-the-header-without-any-shortening.txt",
  ];
  const whole = await unsentMessage(
    draft,
    names.map((name, index) => new File([String(index)], name)),
  );
  expect(whole).toBeDefined();
  const parsed = await PostalMime.parse(await (whole as File).text());
  const saved = parsed.attachments.map((file) => file.filename as string);
  expect(saved).toHaveLength(names.length);
  expect(new Set(saved.map((name) => name.toLowerCase())).size).toBe(names.length);
  expect(saved.map((name) => name.split(".").at(-1))).toEqual([
    "pdf",
    "pdf",
    "png",
    "csv",
    "csv",
    "txt",
  ]);
  expect(saved[2]).toBe(`${"🍎".repeat(44)}.png`);
  expect(saved[5]).toBe(names[5]);
  for (const name of saved) expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(180);
  expect(
    parsed.attachments.map((file) => new TextDecoder().decode(file.content as ArrayBuffer)),
  ).toEqual(["0", "1", "2", "3", "4", "5"]);
});

it("declines a combined export over 25 MB before buffering even one file", async () => {
  const first = new File(["x"], "first");
  Object.defineProperty(first, "size", { value: 25 * 1024 * 1024 });
  const read = vi.spyOn(first, "arrayBuffer");
  expect(await unsentMessage(draft, [first, new File(["y"], "another")])).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it("preserves bytes across encoding chunks and a final partial line", async () => {
  const bytes = Uint8Array.from({ length: 8192 * 3 + 17 }, (_, index) => index % 256);
  const whole = await unsentMessage(draft, [new File([bytes], "measurements.bin")]);
  const parsed = await PostalMime.parse(await (whole as File).text());
  expect(new Uint8Array(parsed.attachments[0]?.content as ArrayBuffer)).toEqual(bytes);
});
