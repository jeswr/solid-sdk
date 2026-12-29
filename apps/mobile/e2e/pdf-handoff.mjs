// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { SHARE_SENDER } from "./real-suite-checks.ts";

export const PDF_NAME = "mob07-preview.pdf";

const ANDROID_VIEWER = `${SHARE_SENDER}/.PdfViewerActivity`;
const RECEIPT_PATH = "files/pdf-receipt.json";

// Match the app's implicit intent (MATCH_DEFAULT_ONLY) against a nonexistent path. This
// only queries PackageManager. Drive supplies the actual URI and grant to the viewer.
async function pdfHandlers(shell) {
  const output = await shell(
    "pm",
    "query-activities",
    "--components",
    "--user",
    "0",
    "--query-flags",
    "0x10000",
    "-a",
    "android.intent.action.VIEW",
    "-t",
    "application/pdf",
    "-d",
    "content://org.jeswr.suite.fileprovider/pdf_preview/probe.pdf",
  );
  return output.trim().split(/\r?\n/);
}

// An enabled handler may have been explicitly enabled, overriding its manifest default.
// The disposable AVD and run-as use user 0. Ignore other profiles' overrides.
async function restoreCommand(shell, component) {
  const [pkg, name] = component.split("/");
  const activity = name.startsWith(".") ? pkg + name : name;
  const dump = await shell("dumpsys", "package", pkg);
  const user = dump
    .split(/^[ \t]*User 0: [^\n]*\binstalled=true\b/m)[1]
    ?.split(/^[ \t]*User \d+: /m)[0];
  assert(user, "Missing emulator component state");
  const enabled = /^[ \t]*enabledComponents:\r?\n((?:[ \t]+[\w.$]+(?:\r?\n|$))+)/m.exec(user);
  return enabled?.[1].split(/\s+/).includes(activity) ? "enable" : "default-state";
}

/** A second PDF handler on API 35 leaves the app waiting in ResolverActivity. Isolate
 * just the matching activities for the actual Open PDF click on the rooted test AVD.
 * Never start the viewer from adb, change the app's intent or install a default.
 */
export async function androidViewerReceipt(shell, click, poll, diagnostics = {}) {
  const handlers = await pdfHandlers(shell);
  diagnostics.viewerFound = handlers.includes(ANDROID_VIEWER);
  assert(diagnostics.viewerFound, "Missing test PDF viewer");
  const others = handlers.filter((component) => component !== ANDROID_VIEWER);
  diagnostics.competitors = others.length;
  for (const component of others) {
    assert(/^[\w.]+\/[\w.$]+$/.test(component), "Expected a PDF activity component");
    assert(
      !["android", "org.jeswr.suite", SHARE_SENDER].includes(component.split("/")[0]),
      "Unexpected system or suite PDF handler",
    );
  }

  const restore = [];
  try {
    for (const component of others) {
      const command = await restoreCommand(shell, component);
      // Arm cleanup even if adb loses the reply after the change.
      restore.push({ component, command });
      await shell("pm", "disable", "--user", "0", component);
    }
    assert.deepEqual(await pdfHandlers(shell), [ANDROID_VIEWER], "Ambiguous PDF handler");
    diagnostics.isolated = true;
    await shell("run-as", SHARE_SENDER, "rm", "-f", RECEIPT_PATH);
    await click();
    const result = await poll("external PDF viewer receipt", async () =>
      JSON.parse(await shell("run-as", SHARE_SENDER, "cat", RECEIPT_PATH)),
    );
    diagnostics.receiptRead = true;
    return result;
  } finally {
    // Attempt every restore even if one fails. Never put raw adb output in diagnostics.
    diagnostics.restored = true;
    for (const { component, command } of restore) {
      try {
        await shell("pm", command, "--user", "0", component);
      } catch {
        diagnostics.restored = false;
      }
    }
    if (restore.length) {
      try {
        assert.deepEqual((await pdfHandlers(shell)).sort(), handlers.sort());
      } catch {
        diagnostics.restored = false;
      }
    }
    assert(diagnostics.restored, "Could not restore emulator PDF handlers");
  }
}

/** One page of ASCII PDF. A fresh marker makes stale viewer receipts distinguishable. */
export function localPdf() {
  const content = `BT /F1 12 Tf 36 750 Td (Solid Suite ${randomUUID()}) Tj ET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ];
  let body = "%PDF-1.4\n";
  let table = "xref\n0 6\n0000000000 65535 f \n";
  for (const [i, object] of objects.entries()) {
    table += `${String(body.length).padStart(10, "0")} 00000 n \n`;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  return Buffer.from(
    `${body}${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`,
  );
}

export async function seedPdf(pod, authenticated, anonymous = fetch) {
  const resource = pod + PDF_NAME;
  const body = localPdf();
  const put = await authenticated(resource, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf" },
    body,
  });
  assert(put.ok, "Could not seed PDF");
  const denied = await anonymous(resource, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  await denied.arrayBuffer();
  assert([401, 403].includes(denied.status), "PDF seed was not private");
  const saved = await authenticated(resource);
  assert(saved.ok && body.equals(Buffer.from(await saved.arrayBuffer())), "PDF seed bytes changed");
  return {
    resource,
    sha256: createHash("sha256").update(body).digest("hex"),
    size: body.length,
    anonymousStatus: denied.status,
  };
}

/** The viewer must have read this run's whole file. A successful plugin call alone proves little. */
export function checkPdfHandoff(platform, pdf, result) {
  const failures = [];
  const viewer = platform === "ios" ? "QLPreviewController" : "ACTION_VIEW";
  if (result?.viewer !== viewer) failures.push("Missing native PDF viewer");
  if (
    !Number.isSafeInteger(pdf?.size) ||
    pdf.size <= 0 ||
    result?.size !== pdf.size ||
    !/^[0-9a-f]{64}$/.test(pdf?.sha256) ||
    result?.sha256 !== pdf.sha256
  )
    failures.push("The platform received different PDF bytes");
  if (result?.openPdf !== true || result?.sameDocument !== true || result?.frames !== 0)
    failures.push("Missing Open PDF action or unexpected frame/navigation");
  if (!Array.isArray(result?.violations) || result.violations.length)
    failures.push("Missing or non-empty runtime CSP observations for Open PDF");
  return failures;
}
