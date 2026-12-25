// AUTHORED-BY Claude Opus 5.6
/** Finding a file by the words inside it. A PDF is read in a worker, which only a real build has. */
import { expect, settled, test } from "./people";

const DRAWING = "BT /F1 24 Tf 72 720 Td (The harbour lantern is mended) Tj ET";
const PDF = `%PDF-1.7
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${DRAWING.length} >> stream
${DRAWING}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF`;

test("Drive finds a PDF and a text file by the words inside them", async ({ page }) => {
  await page.goto("/drive/my");
  const input = page.getByTestId("drive-upload-input");
  await input.waitFor({ state: "attached", timeout: 25_000 });
  await input.setInputFiles([
    { name: "scan 0042.pdf", mimeType: "application/pdf", buffer: Buffer.from(PDF) },
    { name: "letter.txt", mimeType: "text/plain", buffer: Buffer.from("Bring the lantern oil.") },
    { name: "other.txt", mimeType: "text/plain", buffer: Buffer.from("Nothing of the kind.") },
  ]);
  await expect(page.getByRole("heading", { name: "3 uploads complete" })).toBeVisible({
    timeout: 30_000,
  });
  await settled(page);
  const worker = page.waitForEvent("worker", (each) => !each.url().includes("sw"));
  await page.goto("/drive/search?q=lantern");
  const row = (name: string) => page.locator(`[data-url$="${encodeURIComponent(name)}"]`);
  await expect(row("scan 0042.pdf")).toContainText("harbour lantern", { timeout: 30_000 });
  await expect(row("letter.txt")).toContainText("lantern oil");
  await expect(row("other.txt")).toHaveCount(0);
  await worker;
});
