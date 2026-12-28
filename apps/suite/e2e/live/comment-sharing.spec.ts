// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type Page, test } from "@playwright/test";
import { docContainerUrls } from "../../src/apps/docs/lib/model/layout";
import { decodeRef } from "../../src/lib/refs";
import { addComment } from "../docs/controls";
import { expect, requestsAs, settled } from "./people";
import { copiedLink, twoPeople } from "./two-people";

const people = twoPeople();
const body = (page: Page) => page.getByRole("textbox", { name: "Document body" });
const comments = (page: Page) => page.getByRole("complementary", { name: "Comments", exact: true });

test("a commenter adds a comment to a read-only document, then loses access to both", async ({
  browser,
}) => {
  test.slow();
  const page = await people.alice.context.newPage();
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Seed bank");
  await body(page).fill("Close the gate.");
  await expect(page.getByText(/^Saved/).first()).toBeVisible();
  await settled(page);
  const share = page.getByRole("button", { name: "Share", exact: true });
  const dialog = page.getByRole("dialog", { name: "Share Seed bank" });
  await share.click();
  await people.shareWithBob(page, dialog, "Commenter");
  const link = await copiedLink(page, dialog);
  const resource = decodeRef(new URL(link).pathname.split("/").at(-1) as string);
  const layout = docContainerUrls(resource);
  const theirs = await people.openAsBob(link);
  await expect(body(theirs)).toContainText("Close the gate.");
  await expect(body(theirs)).toHaveAttribute("contenteditable", "false");
  await body(theirs).selectText();
  await expect(addComment(theirs)).toHaveAttribute("aria-disabled", "false");
  await theirs.keyboard.press("Control+Alt+m");
  await comments(theirs)
    .getByRole("textbox", { name: "Add comment", exact: true })
    .fill("Which gate?");
  // The server can challenge the first POST. Wait for the creation response,
  // then check the new resource itself as Bob before and after revocation.
  const posted = theirs.waitForResponse(
    (reply) =>
      reply.url() === layout.comments &&
      reply.request().method() === "POST" &&
      reply.status() === 201,
  );
  await comments(theirs).getByRole("button", { name: "Comment", exact: true }).click();
  const created = await posted;
  expect(created.status()).toBe(201);
  const file = new URL((await created.headerValue("location")) as string, layout.comments).href;
  expect(file.startsWith(layout.comments)).toBe(true);
  await expect(comments(theirs).getByRole("article")).toContainText("Which gate?");
  await settled(theirs);
  await page.reload();
  await page.getByRole("button", { name: "Comments, 1 open", exact: true }).click();
  await expect(comments(page).getByRole("article")).toContainText("Which gate?");
  await expect(body(page)).toHaveText("Close the gate.");
  const read = [resource, layout.comments, file].map((url) => ({ method: "GET", url }));
  expect(await requestsAs(browser, people.bob.person, read)).toEqual([]);
  // Confirm the server enforces the same boundary as the read-only editor.
  // Adding a comment must not let Bob replace one, or append an edit to the document.
  const edits = [
    { method: "PUT", url: resource, body: "" },
    { method: "PUT", url: file, body: "" },
    { method: "POST", url: layout.updateLog, body: "" },
  ];
  expect(await requestsAs(browser, people.bob.person, edits)).toEqual(
    edits.map(({ method, url }) => `403 ${method} ${url}`),
  );
  await share.click();
  const role = people.bobIn(dialog).getByRole("combobox");
  await expect(role).toContainText("Commenter");
  await role.click();
  await page.getByRole("option", { name: "Viewer", exact: true }).click();
  await expect(role).toContainText("Viewer");
  await settled(page);
  expect(
    await requestsAs(browser, people.bob.person, [
      ...read,
      { method: "POST", url: layout.comments, body: "" },
    ]),
  ).toEqual([`403 POST ${layout.comments}`]);
  await role.click();
  await page.getByRole("option", { name: "Commenter", exact: true }).click();
  await expect(role).toContainText("Commenter");
  await settled(page);
  await role.click();
  await page.getByRole("option", { name: "Remove access", exact: true }).click();
  await expect(people.bobIn(dialog)).toHaveCount(0);
  await settled(page);
  expect(await requestsAs(browser, people.bob.person, read)).toEqual(
    read.map(({ url }) => `403 GET ${url}`),
  );
});
