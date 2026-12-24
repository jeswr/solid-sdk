// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { chaptersMov } from "../../test/fixtures/photos-chapters-mov";
import { seedDemoSession } from "../demo-session";

// A phone video with chapters used to be refused when its location was removed.
test("a video with chapters uploads without its location, and says what was left out", async ({
  page,
}) => {
  await seedDemoSession(page);
  await page.goto("/photos");
  await expect(page.locator(".pho-page .pho-grid")).toHaveAttribute("data-count", "30", {
    timeout: 30_000,
  });
  const input = page.getByLabel("Upload photos and videos", { exact: true });
  const clip = (name: string, chapter?: string) => ({
    name,
    mimeType: "video/quicktime",
    buffer: Buffer.from(chaptersMov(chapter)),
  });
  await input.setInputFiles(clip("Lake.mov"));
  const panel = page.locator(".pho-uploads");
  await expect(panel).toContainText("1 uploaded");
  await expect(panel).not.toContainText("without some details");
  await input.setInputFiles(clip("Beach.mov", "51.5074, -0.12781"));
  await expect(panel).toContainText("1 video uploaded without some details");
  await expect(panel.getByRole("listitem").filter({ hasText: "Beach.mov" })).toContainText(
    "The chapters were left out, because they hold a location.",
  );
});
