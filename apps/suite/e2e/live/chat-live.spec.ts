// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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

async function invite(alice: SignedIn, bob: SignedIn, name: string) {
  const page = await alice.context.newPage();
  await page.goto("/chat/new");
  const form = page.getByRole("dialog");
  await form.getByRole("button", { name: /^Make it a room/ }).click();
  await form.getByLabel("Room name").fill(name);
  await form.getByRole("combobox").fill(bob.person.webId);
  await form.getByRole("button", { name: "Add person" }).click();
  await form.getByRole("button", { name: "Create room" }).click();
  await page.getByRole("button", { name: "Open conversation" }).click();
  await page.waitForURL(/\/chat\/r\//);
  return page;
}

test("two people talk without reloading, and each sees when the other has read it", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const people: SignedIn[] = [];
  try {
    for (const name of ["Alice", "Bob"]) people.push(await signedIn(browser, name));
    const [alice, bob] = people as [SignedIn, SignedIn];
    const page = await invite(alice, bob, "Kitchen");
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

test("each sees when the other is typing, and not once that is switched off", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const people: SignedIn[] = [];
  try {
    for (const name of ["Alice", "Bob"]) people.push(await signedIn(browser, name));
    const [alice, bob] = people as [SignedIn, SignedIn];
    const page = await invite(alice, bob, "Typing");
    await say(page, "Alice: tea or coffee?");
    await settled(page);
    const theirs = await bob.context.newPage();
    await theirs.goto(page.url());
    await theirs.getByRole("button", { name: "Open with your account", exact: true }).click();
    await theirs.getByRole("button", { name: "Join room" }).click();
    const field = theirs.getByRole("textbox", { name: "Message", exact: true });
    await expect(field).toBeVisible();
    await say(theirs, "Bob: let me think");
    await expect(log(page)).toContainText("let me think", { timeout: SOON });

    const typing = page.getByText(/ is typing…$/);
    const first = "Coffee";
    const middle = " please, if there";
    const last = " is any left";
    const sentence = first + middle + last;
    const started = field.pressSequentially(first, { delay: 550 });
    await expect(typing).toBeVisible({ timeout: SOON });
    await started;
    // Type for over 15 seconds after Alice sees the first note. It expires after 14.
    await field.pressSequentially(middle, { delay: 550 });
    await expect(typing).toBeVisible();
    await field.pressSequentially(last, { delay: 550 });
    await expect(field).toHaveValue(sentence);
    await expect(typing).toBeVisible();
    await sendMessage(theirs, field);
    await expect(log(page)).toContainText(sentence, { timeout: SOON });
    await expect(typing).toBeHidden({ timeout: SOON });
    // His own page never says it of himself.
    await expect(theirs.getByText(/ is typing…$/)).toHaveCount(0);
    // Stopping without sending ends it too.
    await field.pressSequentially("Or", { delay: 100 });
    await expect(typing).toBeVisible({ timeout: SOON });
    await expect(typing).toBeHidden({ timeout: 15_000 });

    if (PHONE) await theirs.getByRole("link", { name: "Back to conversations" }).click();
    await theirs.getByRole("button", { name: "Chat settings", exact: true }).click();
    const shows = theirs.getByRole("switch", { name: "Show when I'm typing", exact: true });
    await shows.click();
    await expect(shows).not.toBeChecked();
    await theirs.keyboard.press("Escape");
    if (PHONE) await theirs.goBack();
    const notes: string[] = [];
    theirs.on("request", (request) => {
      if (request.url().endsWith("/typing.ttl")) notes.push(request.method());
    });
    await field.press("End");
    await field.pressSequentially(" tea instead", { delay: 300 });
    await expect(field).toHaveValue("Or tea instead");
    await theirs.waitForTimeout(4_000);
    expect(notes).toEqual([]);
    await expect(typing).toHaveCount(0);

    // Close the tab mid-sentence. Even if the browser discards the DELETE, the note expires.
    if (PHONE) await theirs.getByRole("link", { name: "Back to conversations" }).click();
    await theirs.getByRole("button", { name: "Chat settings", exact: true }).click();
    await shows.click();
    await expect(shows).toBeChecked();
    await theirs.keyboard.press("Escape");
    if (PHONE) await theirs.goBack();
    await field.press("End");
    await field.pressSequentially(" please", { delay: 300 });
    await expect(typing).toBeVisible({ timeout: SOON });
    await theirs.close();
    await expect(typing).toBeHidden({ timeout: 20_000 });
    await expect(log(page)).not.toContainText("Or tea instead");
  } finally {
    await Promise.all(people.map(({ close }) => close()));
  }
});

test("members change their own votes and only the person who asked can close the poll", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const people: SignedIn[] = [];
  try {
    for (const name of ["Alice", "Bob"]) people.push(await signedIn(browser, name));
    const [alice, bob] = people as [SignedIn, SignedIn];
    const owner = await invite(alice, bob, "Picnic");
    const question = "Which day suits you?";
    const poll = (page: Page) => log(page).getByRole("region", { name: question, exact: true });
    const answer = (page: Page, day: string) =>
      poll(page).getByRole("button", { name: new RegExp(`^${day}, `) });
    const close = (page: Page) => poll(page).getByRole("button", { name: "Close poll" });
    await owner.getByRole("button", { name: "Create poll", exact: true }).click();
    const dialog = owner.getByRole("dialog", { name: "Create poll", exact: true });
    await dialog.getByLabel("Question").fill(question);
    await dialog.getByLabel("Answer 1", { exact: true }).fill("Saturday");
    await dialog.getByLabel("Answer 2", { exact: true }).fill("Sunday");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await answer(owner, "Saturday").click();
    await expect(close(owner)).toBeEnabled();
    await settled(owner);

    const guest = await bob.context.newPage();
    await guest.goto(owner.url());
    await guest.getByRole("button", { name: "Open with your account", exact: true }).click();
    await guest.getByRole("button", { name: "Join room", exact: true }).click();
    await expect(answer(guest, "Saturday")).toHaveAccessibleName("Saturday, 1 vote");
    await expect(close(guest)).toHaveCount(0);
    await answer(guest, "Saturday").click();
    await expect(answer(owner, "Saturday")).toHaveAccessibleName(
      "Saturday, 2 votes, including yours",
      { timeout: SOON },
    );
    await answer(guest, "Sunday").click();
    await expect(answer(owner, "Sunday")).toHaveAccessibleName("Sunday, 1 vote", { timeout: SOON });
    await expect(answer(owner, "Saturday")).toHaveAccessibleName(
      "Saturday, 1 vote, including yours",
    );
    await expect(answer(guest, "Saturday")).toHaveAttribute("aria-pressed", "false");

    await close(owner).click();
    await expect(poll(guest)).toContainText("Poll closed", { timeout: SOON });
    await expect(answer(guest, "Sunday")).toHaveAccessibleName("Sunday, 1 vote, including yours");
    await expect(answer(guest, "Sunday")).toBeDisabled();
    await owner.reload();
    await expect(poll(owner)).toContainText("Poll closed");
    await expect(poll(owner)).toContainText("2 people voted");
    await expect(answer(owner, "Saturday")).toBeDisabled();
    await expect(answer(owner, "Sunday")).toHaveAccessibleName("Sunday, 1 vote");
    await expect(close(owner)).toHaveCount(0);
  } finally {
    await Promise.all(people.map(({ close }) => close()));
  }
});
