// AUTHORED-BY Claude Opus 5.5
import { expect, type Page, test } from "@playwright/test";
import { createRoom, resetChatDemo } from "./helpers";

// Removing people and deleting attachments from the room's details pane.
const BOB = "https://bob.example.org/profile/card#me";
const BOB_LABEL = "bob.example.org";
test.use({ locale: "en" });
test.beforeEach(async ({ page }) => {
  await resetChatDemo(page);
});

async function openDetails(page: Page) {
  await page.getByRole("button", { name: "Toggle details pane", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Conversation details", exact: true }),
  ).toBeVisible();
  return page.locator(".chat-details");
}

test("the room's creator removes a person, who is then no longer a member", async ({ page }) => {
  await createRoom(page, "People room");
  await page.getByRole("button", { name: "Add people", exact: true }).click();
  const add = page.getByRole("dialog", { name: "Add people", exact: true });
  await add.getByRole("combobox", { name: "Add people", exact: true }).fill(BOB);
  await add.getByRole("button", { name: "Add person", exact: true }).click();
  await add.getByRole("button", { name: "Add people", exact: true }).click();
  await expect(add).toBeHidden();
  // Demo pods cannot notify anyone: the link is the invitation.
  await expect(
    page.getByText("Share the invite link with the people you added.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "2 members", exact: true })).toBeVisible();
  const details = await openDetails(page);
  // The creator has no Remove for themselves; each Remove is named for its person.
  await expect(details.getByRole("button", { name: /^Remove / })).toHaveCount(1);
  // Members show by name or a plain label, never by WebID.
  await expect(details.getByText(BOB)).toHaveCount(0);
  const bob = details.getByRole("listitem").filter({ hasText: BOB_LABEL });
  const name = await bob.locator("strong").innerText();
  await bob.getByRole("button", { name: `Remove ${name}`, exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(
    "Messages and files they already shared stay in the room; you can delete their files from the Files list.",
  );
  await confirm.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(page.getByText("Removed from this room", { exact: true })).toBeVisible();
  await expect(details.getByText(BOB_LABEL)).toHaveCount(0);
  // On a phone the details cover the room's header.
  if ((page.viewportSize()?.width ?? 1280) < 1024)
    await page.getByRole("button", { name: "Close details", exact: true }).click();
  await expect(page.getByRole("list", { name: "1 member", exact: true })).toBeVisible();
});

test("a person deletes a file they attached from the Files list", async ({ page }) => {
  await createRoom(page, "Files room");
  const composer = page.getByRole("textbox", { name: "Message", exact: true });
  await page.locator(".chat-composer input[type=file]").setInputFiles({
    name: "minutes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Fictional meeting minutes"),
  });
  // The file waits below the message as a file, not as an address in the text.
  const attached = page.getByRole("list", { name: "Attached files", exact: true });
  await expect(attached.getByRole("listitem")).toHaveText(/minutes\.txt/);
  await expect(composer).toHaveValue("");
  await composer.press("Enter");
  const details = await openDetails(page);
  const item = details.getByRole("listitem").filter({ hasText: "minutes.txt" });
  await expect(item).toBeVisible();
  // The Files list shows the name as attached, without its random prefix.
  await expect(item.getByRole("link", { name: "minutes.txt", exact: true })).toBeVisible();
  await item.getByRole("button", { name: "Delete minutes.txt", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete minutes.txt?");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("File deleted", { exact: true })).toBeVisible();
  await expect(details.getByText("No files in this room.", { exact: true })).toBeVisible();
});

test("a chat made in SolidOS elsewhere in the pod is listed from the type index and opens read-only", async ({
  page,
}) => {
  // The fixture is published once the demo pod has opened, after the first render.
  await page.waitForFunction(() => !!window.__suiteDemoPod);
  await page.evaluate(async () => {
    const pod = window.__suiteDemoPod;
    if (!pod) throw new Error("Demo pod fixture is unavailable");
    const turtle = { "content-type": "text/turtle" };
    const chat = `${pod.root}public/old-chat/`;
    await pod.fetch(`${chat}index.ttl`, {
      method: "PUT",
      headers: turtle,
      body: '<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/elements/1.1/title> "Old chat".',
    });
    // Register it the way SolidOS does, in the private type index the profile points to.
    const index = `${pod.root}settings/privateTypeIndex.ttl`;
    const current = await pod.fetch(index);
    const etag = current.headers.get("etag") ?? "";
    const saved = await pod.fetch(index, {
      method: "PUT",
      headers: { ...turtle, "if-match": etag },
      body: `${await current.text()}
<${index}#old-chat> a <http://www.w3.org/ns/solid/terms#TypeRegistration>;
  <http://www.w3.org/ns/solid/terms#forClass> <http://www.w3.org/ns/pim/meeting#LongChat>;
  <http://www.w3.org/ns/solid/terms#instance> <${chat}index.ttl#this>.`,
    });
    if (!saved.ok) throw new Error(`Type index write failed (${saved.status})`);
  });
  await page.reload();
  const sidebar = page.getByRole("navigation", { name: "Conversations", exact: true });
  await expect(
    sidebar.getByRole("heading", { name: "Made in SolidOS", exact: true }),
  ).toBeVisible();
  await sidebar.getByRole("link", { name: /Old chat/ }).click();
  await expect(page.getByText("This chat was made in SolidOS.")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveCount(0);
});
