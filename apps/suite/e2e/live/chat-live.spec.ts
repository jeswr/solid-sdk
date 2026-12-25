// AUTHORED-BY Claude Opus 5.6
// Two people talking, each with an account and a pod of their own on a real server: messages show
// for the other within seconds, without a reload, and then as seen for whoever wrote them.
import type { Page } from "@playwright/test";
import { expect, PHONE, type SignedIn, sendMessage, settled, signedIn, test } from "./people";

/** Longer than a look takes (two seconds), and well under the ten of a quiet conversation. */
const SOON = 8_000;

const log = (page: Page) => page.getByRole("log", { name: "Messages" });
const article = (page: Page, text: string) =>
  log(page).getByRole("article").filter({ hasText: text });
async function say(page: Page, text: string) {
  const message = page.getByRole("textbox", { name: "Message", exact: true });
  await message.fill(text);
  await sendMessage(page, message);
  await expect(article(page, text).getByText(/^(Sent|Seen)$/)).toBeAttached({ timeout: 15_000 });
}

test("two people talk without reloading, and each sees when the other has read it", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const people: SignedIn[] = [];
  try {
    for (const name of ["Alice", "Bob"]) people.push(await signedIn(browser, name));
    const [alice, bob] = people as [SignedIn, SignedIn];
    const page = await alice.context.newPage();
    await page.goto("/chat/new");
    const form = page.getByRole("dialog");
    await form.getByRole("button", { name: /^Make it a room/ }).click();
    await form.getByLabel("Room name").fill("Kitchen");
    await form.getByRole("combobox").fill(bob.person.webId);
    await form.getByRole("button", { name: "Add person" }).click();
    await form.getByRole("button", { name: "Create room" }).click();
    await page.getByRole("button", { name: "Open conversation" }).click();
    await page.waitForURL(/\/chat\/r\//);
    await say(page, "Alice: is anyone about?");
    // Nobody has opened the room yet.
    await expect(
      article(page, "is anyone about?").getByText("Sent", { exact: true }),
    ).toBeAttached();
    await settled(page);

    // Bob's side is in Alice's pod: it can only be looked at.
    const theirs = await bob.context.newPage();
    await theirs.goto(page.url());
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await expect(log(theirs)).toContainText("is anyone about?");
    await theirs.getByRole("button", { name: "Join room" }).click();
    await expect(theirs.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();

    await say(theirs, "Bob: just in, kettle on?");
    await expect(log(page)).toContainText("kettle on?", { timeout: SOON });
    await expect(article(page, "is anyone about?").getByText("Seen", { exact: true })).toBeAttached(
      { timeout: 20_000 },
    );

    await say(page, "Alice: yes please");
    await expect(log(theirs)).toContainText("yes please", { timeout: SOON });
    await expect(article(page, "yes please").getByText("Seen", { exact: true })).toBeAttached({
      timeout: 20_000,
    });
    await expect(article(theirs, "kettle on?").getByText("Seen", { exact: true })).toBeAttached({
      timeout: 20_000,
    });

    // Bob keeps what he reads to himself: his page shows nobody's reading, and Alice's next
    // message stays Sent though it is on his screen.
    // A phone shows either the conversation or the list, which has the settings.
    if (PHONE) await theirs.getByRole("link", { name: "Back to conversations" }).click();
    await theirs.getByRole("button", { name: "Chat settings", exact: true }).click();
    const receipts = theirs.getByRole("switch", { name: "Read receipts", exact: true });
    await receipts.click();
    await expect(receipts).not.toBeChecked();
    await theirs.keyboard.press("Escape");
    if (PHONE) await theirs.goBack();
    await expect(article(theirs, "kettle on?").getByText("Sent", { exact: true })).toBeAttached();
    await say(page, "Alice: milk?");
    await expect(log(theirs)).toContainText("milk?", { timeout: SOON });
    await settled(theirs);
    await settled(page);
    await expect(article(page, "milk?").getByText("Sent", { exact: true })).toBeAttached();
    await expect(article(page, "milk?").getByText("Seen", { exact: true })).toHaveCount(0);
  } finally {
    await Promise.all(people.map(({ close }) => close()));
  }
});
