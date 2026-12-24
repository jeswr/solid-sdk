// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "../demo-session";

test("a page works under its script policy, and documents from its blob: URLs run no scripts", async ({
  page,
}) => {
  const refused: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) refused.push(message.text());
  });
  await seedDemoSession(page);
  const response = await page.goto("/drive/my");
  expect(response?.headers()["x-frame-options"]).toBe("DENY");
  // The Suite's own pages may frame each other: WebKit asks that of a PDF preview.
  expect(response?.headers()["content-security-policy"]).toContain("frame-ancestors 'self'");
  await expect(page.getByRole("button", { name: "Grid view" })).toBeVisible();
  expect(refused).toEqual([]);
  for (const [type, body] of [
    ["text/html", "<script>localStorage.ran = 'yes'</script><p>Opened</p>"],
    [
      "image/svg+xml",
      "<svg xmlns='http://www.w3.org/2000/svg'><text>Opened</text><script>localStorage.ran = 'yes'</script></svg>",
    ],
  ] as const) {
    const popup = page.waitForEvent("popup");
    await page.evaluate(
      ([mime, text]) => {
        window.open(URL.createObjectURL(new Blob([text], { type: mime })));
      },
      [type, body] as const,
    );
    const opened = await popup;
    await expect(opened.getByText("Opened")).toBeAttached();
    await opened.close();
  }
  expect(await page.evaluate(() => localStorage.getItem("ran"))).toBeNull();
});
