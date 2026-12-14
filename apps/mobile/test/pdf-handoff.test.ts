// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import {
  androidViewerReceipt,
  checkPdfHandoff,
  localPdf,
  PDF_NAME,
  seedPdf,
} from "../e2e/pdf-handoff.mjs";
import { ORIGIN, SHARE_SENDER } from "../e2e/real-suite-checks.ts";

const pod = `${ORIGIN}/mob07-test/`;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

describe("private PDF used in both native Drive previews", () => {
  test("uses a fresh, complete document with byte-accurate object offsets", () => {
    const bytes = localPdf();
    expect(bytes.equals(localPdf())).toBe(false);
    expect(bytes.length).toBeLessThanOrEqual(65536);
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
      "FLAG_GRANT_PREFIX_URI_PERMISSION",
      "FLAG_GRANT_PERSISTABLE_URI_PERMISSION",
      "(intent.getFlags() & grants) != read",
      "checkUriPermission(uri, Process.myPid(), Process.myUid(), read) != PackageManager.PERMISSION_GRANTED",
      "checkUriPermission(uri, Process.myPid(), Process.myUid(), write) == PackageManager.PERMISSION_GRANTED",
      "org.jeswr.suite.fileprovider",
      "pdf_preview",
      "PdfRenderer",
      "SHA-256",
    ])
      expect(viewer).toContain(token);
  });
});

describe("Android PDF intent resolution on the disposable emulator", () => {
  const viewer = `${SHARE_SENDER}/.PdfViewerActivity`;
  const other = "other.app/.Reader";
  const enabled = "another.app/org.example.Reader";
  const receiptPath = "files/pdf-receipt.json";
  const receipt = { viewer: "ACTION_VIEW", size: 12, sha256: hash(Buffer.from("test")) };

  test("the driver keeps login evidence separate and reports viewer restoration failures", () => {
    const driver = readFileSync(new URL("../e2e/android-real-suite.mjs", import.meta.url), "utf8");
    expect(driver).toContain("serverEvidence = { clientDocumentReads, schemeCallback }");
    expect(driver).not.toContain("serverEvidence = message.evidence");
    expect(driver).toContain("pdfViewer: report.pdfViewer");
    expect(driver).toContain('report.pdfViewer?.restored === false ? "failed" : "passed"');
  });

  function emulator(handlers: string[]) {
    const active = new Set(handlers);
    const disabled = new Set<string>();
    let file = '{"stale":true}';
    const shell = vi.fn(async (...args: string[]) => {
      const [command, op] = args;
      const component = args.at(-1) as string;
      if (command === "pm" && op === "query-activities") {
        expect(args).toContain("--components");
        expect(args[args.indexOf("--user") + 1]).toBe("0");
        expect(args).toContain("android.intent.action.VIEW");
        expect(args).toContain("application/pdf");
        expect(args).toContain("--query-flags");
        expect(args[args.indexOf("--query-flags") + 1]).toBe("0x10000");
        expect(args[args.indexOf("-d") + 1]).toMatch(
          /^content:\/\/org\.jeswr\.suite\.fileprovider\//,
        );
        return [...active].join("\n");
      }
      if (command === "dumpsys" && op === "package")
        return `    User 0: ceDataInode=123 installed=true
      enabledComponents:
        ${component === "another.app" ? "org.example.Reader" : "other.app.ReaderExtra"}
    User 10: ceDataInode=456 installed=true
      enabledComponents:
        other.app.Reader`;
      if (command === "pm" && op === "disable") {
        if (component === viewer || !active.delete(component)) throw Error("unexpected disable");
        disabled.add(component);
        return "";
      }
      if (command === "pm" && (op === "enable" || op === "default-state")) {
        if (!disabled.delete(component)) throw Error("unexpected restore");
        active.add(component);
        return "";
      }
      if (command === "run-as" && op === SHARE_SENDER && component === receiptPath) {
        if (args[2] === "rm") file = "";
        else if (args[2] !== "cat") throw Error("unexpected receipt command");
        return file;
      }
      throw Error("unexpected adb command");
    });
    const click = vi.fn(async () => {
      expect([...active]).toEqual([viewer]);
      expect(file).toBe("");
      file = JSON.stringify(receipt);
    });
    return {
      shell,
      click,
      disabled,
      write: (text: string) => {
        file = text;
      },
    };
  }

  const poll = async (label: string, read: () => Promise<unknown>) => {
    expect(label).toBe("external PDF viewer receipt");
    return read();
  };

  test("the click has one handler and restores both default and explicitly enabled activities", async () => {
    const { shell, click, disabled } = emulator([other, viewer, enabled]);
    const diagnostics = {};
    await expect(androidViewerReceipt(shell, click, poll, diagnostics)).resolves.toEqual(receipt);
    expect(click).toHaveBeenCalledOnce();
    expect(diagnostics).toEqual({
      viewerFound: true,
      competitors: 2,
      isolated: true,
      receiptRead: true,
      restored: true,
    });
    expect(shell).toHaveBeenCalledWith("run-as", SHARE_SENDER, "cat", receiptPath);
    expect(shell).toHaveBeenCalledWith("pm", "default-state", "--user", "0", other);
    expect(shell).toHaveBeenCalledWith("pm", "enable", "--user", "0", enabled);
    expect(disabled.size).toBe(0);
  });

  test("a sole viewer needs no state change and a rejected handoff still fails validation", async () => {
    const { shell, write } = emulator([viewer]);
    const result = await androidViewerReceipt(shell, () => write("{}"), poll);
    expect(result).toEqual({});
    expect(
      checkPdfHandoff("android", { size: receipt.size, sha256: receipt.sha256 }, result),
    ).toContain("Missing native PDF viewer");
    expect(shell.mock.calls.some(([cmd, op]) => cmd === "pm" && op !== "query-activities")).toBe(
      false,
    );
  });

  test.each([
    { handlers: [other] },
    { handlers: [viewer, "other.app"] },
    { handlers: [viewer, "android/.ResolverActivity"] },
    { handlers: [viewer, "org.jeswr.suite/.MainActivity"] },
  ])("refuses an absent viewer or unsafe query before clicking or disabling ($handlers)", async ({
    handlers,
  }) => {
    const { shell, click } = emulator(handlers);
    await expect(androidViewerReceipt(shell, click, poll)).rejects.toThrow();
    expect(click).not.toHaveBeenCalled();
    expect(shell.mock.calls.some(([, op]) => op === "disable")).toBe(false);
  });

  test("restores competitors if the receipt never appears", async () => {
    const { shell, disabled } = emulator([viewer, other]);
    const diagnostics = {};
    await expect(androidViewerReceipt(shell, () => {}, poll, diagnostics)).rejects.toThrow(
      SyntaxError,
    );
    expect(shell).toHaveBeenCalledWith("run-as", SHARE_SENDER, "cat", receiptPath);
    expect(diagnostics).not.toHaveProperty("receiptRead");
    expect(disabled.size).toBe(0);
  });

  test("waits for the viewer to finish writing before restoring handlers", async () => {
    const { shell, click, disabled, write } = emulator([other, viewer]);
    const retry = async (label: string, read: () => Promise<unknown>) => {
      write('{"viewer":');
      await expect(read()).rejects.toThrow(SyntaxError);
      expect(disabled.has(other)).toBe(true);
      write(JSON.stringify(receipt));
      return poll(label, read);
    };
    await expect(androidViewerReceipt(shell, click, retry)).resolves.toEqual(receipt);
    expect(disabled.size).toBe(0);
  });

  test("leaves handlers untouched without the test user's component settings", async () => {
    const { shell, click } = emulator([other, viewer]);
    const unknown = async (...args: string[]) =>
      args[0] === "dumpsys" ? "User 10: installed=true" : shell(...args);
    await expect(androidViewerReceipt(unknown, click, poll)).rejects.toThrow(/component state/);
    expect(click).not.toHaveBeenCalled();
    expect(shell.mock.calls.some(([, op]) => op === "disable")).toBe(false);
  });

  test("rechecks resolution before clicking and restores on a still-ambiguous result", async () => {
    const { shell, click, disabled } = emulator([viewer, other]);
    const ambiguous = async (...args: string[]) => {
      const result = await shell(...args);
      return args[1] === "query-activities" && disabled.size ? `${result}\nthird.app/.Pdf` : result;
    };
    await expect(androidViewerReceipt(ambiguous, click, poll)).rejects.toThrow(/Ambiguous/);
    expect(click).not.toHaveBeenCalled();
    expect(disabled.size).toBe(0);
  });

  test("restores even when adb loses a disable acknowledgement", async () => {
    const { shell, click, disabled } = emulator([viewer, other, enabled]);
    const interrupted = async (...args: string[]) => {
      const result = await shell(...args);
      if (args[1] === "disable" && args.at(-1) === enabled) throw Error("lost reply");
      return result;
    };
    await expect(androidViewerReceipt(interrupted, click, poll)).rejects.toThrow("lost reply");
    expect(click).not.toHaveBeenCalled();
    expect(disabled.size).toBe(0);
  });

  test.each([
    "error",
    "unchanged",
  ])("a restore %s fails the run and still restores the other handler", async (failure) => {
    const { shell, click, disabled } = emulator([viewer, other, enabled]);
    const diagnostics = {};
    const broken = async (...args: string[]) => {
      if (args[1] === "default-state") {
        if (failure === "error") throw Error("private adb output");
        return "";
      }
      return shell(...args);
    };
    await expect(androidViewerReceipt(broken, click, poll, diagnostics)).rejects.toThrow(
      "Could not restore emulator PDF handlers",
    );
    expect(disabled).toEqual(new Set([other]));
    expect(diagnostics).toMatchObject({ receiptRead: true, restored: false });
    expect(JSON.stringify(diagnostics)).not.toContain("private");
  });
});
