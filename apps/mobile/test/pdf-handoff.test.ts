// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import {
  checkPdfHandoff,
  localPdf,
  PDF_NAME,
  seedPdf,
  viewerReceipt,
} from "../e2e/pdf-handoff.mjs";
import { ORIGIN } from "../e2e/real-suite-checks.ts";

const pod = `${ORIGIN}/mob07-test/`;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("private PDF used in both native Drive previews", () => {
  test("uses a fresh, complete document with byte-accurate object offsets", () => {
    const bytes = localPdf();
    expect(bytes.equals(localPdf())).toBe(false);
    const ascii = bytes.toString("ascii");
    expect(ascii.startsWith("%PDF-1.4\n")).toBe(true);
    expect(ascii).toContain("/Type /Page ");
    const offset = /startxref\n(\d+)\n%%EOF\n$/.exec(ascii)?.[1];
    expect(ascii.slice(Number(offset))).toMatch(/^xref\n0 6\n/);
    const refs = [...ascii.matchAll(/^(\d{10}) 00000 n /gm)];
    expect(refs).toHaveLength(5);
    refs.forEach((ref, i) => {
      expect(ascii.slice(Number(ref[1])).startsWith(`${i + 1} 0 obj\n`)).toBe(true);
    });
  });

  async function arrange(status: number, corrupted = false) {
    let saved: Uint8Array | undefined;
    const authenticated = async (url: string, init?: RequestInit) => {
      expect(url).toBe(pod + PDF_NAME);
      if (init) {
        expect(init.method).toBe("PUT");
        expect(init.headers).toEqual({ "Content-Type": "application/pdf" });
        saved = init.body as Uint8Array;
        return new Response(null, { status: 201 });
      }
      return new Response(corrupted ? "bad" : Buffer.from(saved ?? []));
    };
    const pdf = await seedPdf(pod, authenticated, async (url) => {
      expect(url).toBe(pod + PDF_NAME);
      return new Response(null, { status });
    });
    expect(saved).toBeDefined();
    expect(pdf).toEqual({
      resource: pod + PDF_NAME,
      sha256: hash(saved as Uint8Array),
      size: saved?.length,
      anonymousStatus: status,
    });
    return pdf;
  }
  test("rejects public and corrupted PDF seeds", async () => {
    await expect(arrange(200)).rejects.toThrow(/private/);
    await expect(arrange(403, true)).rejects.toThrow(/bytes/);
  });
  test.each([
    "android",
    "ios",
  ])("requires a matching %s viewer receipt and live CSP evidence", async (platform) => {
    const pdf = await arrange(401);
    const observed = {
      viewer: platform === "android" ? "ACTION_VIEW" : "QLPreviewController",
      size: pdf.size,
      sha256: pdf.sha256,
      sameDocument: true,
      openPdf: true,
      frames: 0,
      violations: [],
    };
    expect(checkPdfHandoff(platform, pdf, observed)).toEqual([]);
    for (const change of [
      { viewer: "plugin resolved" },
      { size: pdf.size - 1 },
      { sha256: hash(localPdf()) },
      { openPdf: false },
      { sameDocument: false },
      { frames: 1 },
      { violations: undefined },
      { violations: ["frame-src blob:"] },
    ])
      expect(checkPdfHandoff(platform, pdf, { ...observed, ...change })).not.toEqual([]);
    expect(checkPdfHandoff(platform, pdf, undefined)).not.toEqual([]);
  });

  test("the standalone Android viewer validates a read-only grant and decodes the document", () => {
    const read = (file: string) =>
      readFileSync(new URL(`../e2e/share-sender/src/main/${file}`, import.meta.url), "utf8");
    const manifest = read("AndroidManifest.xml");
    expect(manifest).toMatch(
      /\.PdfViewerActivity[\s\S]*android.intent.action.VIEW[\s\S]*application\/pdf/,
    );
    const viewer = read("java/org/jeswr/suite/e2e/sharesender/PdfViewerActivity.java");
    for (const token of [
      "Intent.ACTION_VIEW",
      "FLAG_GRANT_READ_URI_PERMISSION",
      "FLAG_GRANT_WRITE_URI_PERMISSION",
      "org.jeswr.suite.fileprovider",
      "pdf_preview",
      "PdfRenderer",
      "SHA-256",
    ])
      expect(viewer).toContain(token);
  });
  test("the chooser can only select the test viewer and still requires a receipt", async () => {
    let receipt = "";
    let xml =
      '<node text="Just once" bounds="[40,40][60,60]"/><node text="Always" bounds="[90,90][100,100]"/>';
    let activity = "mResumedActivity android/ResolverActivity";
    const shell = vi.fn(async (command: string, ..._args: string[]) => {
      if (command === "run-as") return receipt;
      if (command === "dumpsys") return activity;
      if (command === "cat") return xml;
      return "";
    });
    const selection = { tapped: false };
    await viewerReceipt(shell, selection);
    expect(selection.tapped).toBe(false);
    expect(shell.mock.calls.some(([cmd]) => cmd === "input")).toBe(false);
    xml += '<node text="Suite PDF test viewer" bounds="[10,20][30,40]"/>';
    expect(await viewerReceipt(shell, selection)).toBeUndefined();
    expect(shell).toHaveBeenLastCalledWith("input", "tap", "20", "30");
    expect(await viewerReceipt(shell, selection)).toBeUndefined();
    expect(shell).toHaveBeenLastCalledWith("input", "tap", "50", "50");
    activity = "mResumedActivity org.jeswr.suite/.MainActivity";
    await viewerReceipt(shell, selection);
    expect(shell).toHaveBeenLastCalledWith("dumpsys", "activity", "activities");
    receipt = '{"viewer":"ACTION_VIEW"}';
    expect(await viewerReceipt(shell, selection)).toEqual({ viewer: "ACTION_VIEW" });
    expect(shell).toHaveBeenLastCalledWith(
      "run-as",
      "org.jeswr.suite.e2e.sharesender",
      "cat",
      "files/pdf-receipt.json",
    );
  });
});
