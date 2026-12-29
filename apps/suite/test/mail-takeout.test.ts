// AUTHORED-BY Claude Opus 5.5
import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
  fileChunks,
  isZipFile,
  MailClient,
  MailFileError,
  takeoutChunks,
} from "../src/apps/mail/lib/client";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { mailboxFixture } from "./fixtures/mail-mbox";

const root = "https://takeout.demo.pod/";
function zip(entries: Record<string, string>, level: 0 | 6 = 6): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(entries).map(([name, text]) => [name, strToU8(text)])),
    { level },
  );
}
async function text(source: AsyncIterable<Uint8Array>): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const chunk of source) parts.push(chunk);
  return new TextDecoder().decode(await new Blob(parts as BlobPart[]).arrayBuffer());
}
async function drain(source: AsyncIterable<Uint8Array>): Promise<void> {
  for await (const _ of source) {
    /* consume */
  }
}

describe("Takeout ZIP import", () => {
  it("recognises ZIP files by name or type", () => {
    expect(isZipFile(new File([], "Takeout-001.ZIP"))).toBe(true);
    expect(isZipFile(new Blob([], { type: "application/zip" }))).toBe(true);
    expect(isZipFile(new Blob([], { type: "application/x-zip-compressed" }))).toBe(true);
    expect(isZipFile(new File([], "inbox.mbox"))).toBe(false);
    expect(isZipFile(new Blob(["x"]))).toBe(false);
  });

  it("streams every .mbox entry as one mailbox and skips the rest", async () => {
    const archive = zip({
      "Takeout/archive_browser.html": "<p>Index</p>",
      "Takeout/Mail/All mail Including Spam and Trash.mbox": "From a\nfirst\n",
      "Takeout/Mail/Extra.MBOX": "From b\nsecond",
      "Takeout/Mail/Empty.mbox": "",
      "Takeout/Mail/folder.mbox/": "",
    });
    const read = vi.fn();
    const result = await text(
      takeoutChunks(new Blob([archive as BlobPart]), { chunkSize: 7, onRead: read }),
    );
    expect(result).toBe("From a\nfirst\nFrom b\nsecond\n");
    expect(read).toHaveBeenLastCalledWith(archive.byteLength);
    expect(read.mock.calls.every(([bytes]) => bytes <= archive.byteLength)).toBe(true);
    // Stored (uncompressed) entries and the default chunk size read the same way.
    expect(
      await text(takeoutChunks(new Blob([zip({ "a.mbox": "From x\n" }, 0) as BlobPart]))),
    ).toBe("From x\n");
  });

  it("hands inflated output on in small pieces, however large the read chunk", async () => {
    const big = `From a\n${"x".repeat(16 * 1024 * 1024)}\n`;
    const archive = zip({ "All.mbox": big });
    let largest = 0;
    let total = 0;
    for await (const chunk of takeoutChunks(new Blob([archive as BlobPart]), {
      chunkSize: archive.byteLength,
    })) {
      largest = Math.max(largest, chunk.length);
      total += chunk.length;
    }
    expect(total).toBe(big.length);
    expect(largest).toBeLessThan(big.length / 2);
  });
  it("refuses a ZIP without a mailbox, a damaged ZIP and invalid chunk sizes", async () => {
    await expect(
      drain(takeoutChunks(new Blob([zip({ "Takeout/Drive/a.txt": "x" }) as BlobPart]))),
    ).rejects.toThrow("This ZIP has no mailbox inside");
    await expect(drain(takeoutChunks(new Blob([])))).rejects.toThrow(MailFileError);
    const damaged = zip({ "Takeout/Mail/All.mbox": "From a\n".repeat(400) });
    // Corrupt the deflate stream just after the local header and file name.
    const start = 30 + "Takeout/Mail/All.mbox".length;
    damaged.fill(0xff, start, start + 16);
    await expect(drain(takeoutChunks(new Blob([damaged as BlobPart])))).rejects.toThrow(
      "Couldn't read this ZIP file",
    );
    const unknown = zip({ "a.mbox": "From x\n" });
    unknown[8] = 99; // An unsupported compression method.
    await expect(drain(takeoutChunks(new Blob([unknown as BlobPart])))).rejects.toThrow(
      "Couldn't read this ZIP file",
    );
    await expect(drain(takeoutChunks(new Blob([]), { chunkSize: 0 }))).rejects.toThrow(
      "Invalid chunk size",
    );
  });

  it("imports a Takeout ZIP through the mail client, with Gmail labels", async () => {
    const pod = createDemoPod({ root });
    const client = new MailClient(pod.fetch, root);
    const archive = zip({
      "Takeout/Mail/All mail Including Spam and Trash.mbox": mailboxFixture(5),
    });
    const read = vi.fn();
    const result = await client.importMailbox(
      "gmail",
      fileChunks(new File([archive as BlobPart], "takeout-20261201.zip"), 1024, read),
      { mintId: () => "fallback" },
    );
    expect(result).toMatchObject({ messages: 5, failed: 0, aborted: false });
    expect(read).toHaveBeenLastCalledWith(archive.byteLength);
    const folders = await client.folders("gmail");
    expect(folders.map((folder) => folder.title)).toEqual(
      expect.arrayContaining(["Inbox", "Garden club", "Travel"]),
    );
  });
});
