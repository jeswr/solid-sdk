// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { SHARE_SENDER } from "./real-suite-checks.ts";
import { uiTarget } from "./secure-store-probes.ts";

export const PDF_NAME = "mob07-preview.pdf";

/** One bounded poll attempt. Some API 35 images have a second viewer and show a chooser.
 * Select the test APK only in Android's resolver, without setting a persistent default.
 */
export async function viewerReceipt(shell, selection) {
  try {
    return JSON.parse(await shell("run-as", SHARE_SENDER, "cat", "files/pdf-receipt.json"));
  } catch {
    const activities = await shell("dumpsys", "activity", "activities");
    if (!/ResumedActivity[^\n]*ResolverActivity/.test(activities)) return;
    const path = "/data/local/tmp/suite-pdf-resolver.xml";
    let xml;
    try {
      await shell("uiautomator", "dump", path);
      xml = await shell("cat", path);
    } finally {
      await shell("rm", "-f", path);
    }
    const viewer = uiTarget(xml, /^(?:Suite PDF test viewer|Suite share sender \(test\))\|/);
    if (!viewer) return;
    const once = uiTarget(xml, /^(?:Just once\||[^|]*\|android:id\/button_once\|)/i);
    await shell("input", "tap", ...(selection.tapped && once ? once : viewer));
    selection.tapped = true;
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
