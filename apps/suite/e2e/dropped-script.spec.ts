// AUTHORED-BY Claude Opus 5.6
import { expect, test } from "@playwright/test";
import { seedDemoSession } from "./demo-session";

// One script that a poor connection dropped used to replace all of Photos with "Something went
// wrong", though asking for it again would have worked.
test("a page still opens when the connection drops each script it loads on demand once", async ({
  page,
}) => {
  await seedDemoSession(page);
  // The browser asks for the scripts named in the page itself, and those can't be asked for again.
  const html = await (await page.request.get("/photos")).text();
  const first = new Set(html.match(/static\/chunks\/[^"'\\ ]+?\.js/g));
  const dropped = new Set<string>();
  await page.route("**/_next/static/chunks/**", (route) => {
    const file = new URL(route.request().url()).pathname.replace("/_next/", "");
    if (!file.endsWith(".js") || first.has(decodeURI(file)) || first.has(file) || dropped.has(file))
      return route.continue();
    dropped.add(file);
    return route.abort("connectionreset");
  });
  await page.goto("/photos");
  await expect(page.getByRole("button", { name: "Upload", exact: true }).first()).toBeVisible();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  expect(dropped.size).toBeGreaterThan(0);
});
