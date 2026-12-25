// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { serialize } from "@jeswr/rdf-serialize";
import { expect, type Page, test } from "@playwright/test";
import { Store } from "n3";
import { isLoaded } from "../../src/apps/agent/lib/client";
import { AGENT, metadataNode, RDF } from "../../src/apps/agent/lib/paths";
import {
  loadedRecords,
  readApprovals,
  readControl,
  readTurns,
} from "../../src/apps/agent/lib/readers";
import { createAgentVerifier } from "../../src/apps/agent/lib/verify";
import { DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { daemonDouble } from "./daemon-double";
import { agentScreenshot, openAgent } from "./helpers";

test("a daemon's reply shows within two seconds of arriving, and read state persists", async ({
  page,
}, info) => {
  await openAgent(page, "chat/c/welcome");
  const daemon = daemonDouble(page);
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await composer.fill("Hello from the owner");
  // Shift+Enter starts a new line; Enter sends.
  await composer.press("Shift+Enter");
  await composer.pressSequentially("Second line");
  await composer.press("Enter");
  const log = page.getByRole("log");
  await expect(log.getByText("Hello from the owner\nSecond line")).toBeVisible();
  // The composer keeps the focus and is ready for the next message.
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("");
  await expect(
    page.getByRole("status", { name: "Your agent is thinking", exact: true }),
  ).toBeVisible();
  // From when the reply is in the pod: writing it is the double's work, not the app's.
  expect(await daemon.answerOwnerTurn("welcome")).toBe(true);
  const start = Date.now();
  await expect(
    log.getByText("I have read your message. What would you like to do next?", { exact: true }),
  ).toBeVisible();
  expect(Date.now() - start).toBeLessThan(2000);
  await expect(
    page.getByRole("status", { name: "Your agent is thinking", exact: true }),
  ).toHaveCount(0);
  const turns = loadedRecords(await readTurns(daemon.client, "welcome"));
  expect(turns[0]?.role).toBe("agent");
  expect(turns[1]?.role).toBe("owner");
  await agentScreenshot(page, info, "chat-replied");
  await page.reload();
  await expect(
    log.getByText("I have read your message. What would you like to do next?", { exact: true }),
  ).toBeVisible();
  await showList(page);
  const welcome = conversationRow(page, "Plan my week");
  await expect(welcome).toBeVisible();
  await expect(welcome.getByRole("img", { name: "Unread conversation" })).toHaveCount(0);
});
test("an answer can be read while it is being written", async ({ page }, info) => {
  await openAgent(page, "chat/c/welcome");
  const daemon = daemonDouble(page);
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await composer.fill("How is my week?");
  await composer.press("Enter");
  const log = page.getByRole("log");
  await expect(page.getByRole("status", { name: "Your agent is thinking" })).toBeVisible();
  const [turn] = loadedRecords(await readTurns(daemon.client, "welcome"));
  const show = async (step?: string, text?: string, answering = turn?.id as string) => {
    const store = new Store();
    const node = metadataNode(store, daemon.client.paths.progress);
    if (step) node.setIri(`${AGENT}answering`, answering);
    else node.setIri(`${RDF}type`, `${AGENT}Progress`);
    node.setText(`${AGENT}step`, step);
    node.setText(`${AGENT}partialReply`, text);
    const body = await serialize([...store], { format: "text/turtle" });
    const url = daemon.client.paths.progress;
    await page.evaluate(
      ([address, turtle]) =>
        window.__suiteDemoPod?.fetch(address as string, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body: turtle as string,
        }),
      [url, body],
    );
  };
  // What it did for an earlier message is not about this one.
  await show("writing", "An old answer", `${daemon.client.paths.conversations}welcome/0.ttl`);
  await show("looking");
  await expect(log.getByText("Looking through your pod")).toBeVisible();
  await expect(log.getByText("An old answer")).toHaveCount(0);
  await agentScreenshot(page, info, "answer-looking");
  await show("writing", "You have two");
  await expect(log.getByText("You have two", { exact: true })).toBeVisible();
  await show("writing", "You have two meetings on Monday, and the rest of the week is free.");
  await expect(log.getByText("You have two meetings on Monday")).toBeInViewport();
  await agentScreenshot(page, info, "answer-writing");
  // It says that it is done a moment before the answer can be read here. The words stay meanwhile.
  await show();
  await page.waitForTimeout(2500);
  await expect(log.getByText("You have two meetings on Monday")).toBeVisible();
  expect(await daemon.answerOwnerTurn("welcome")).toBe(true);
  await expect(log.getByText("I have read your message.")).toBeVisible();
  // What was shown on the way gives its place to the answer.
  await expect(log.getByText("You have two meetings on Monday")).toHaveCount(0);
});
test("inline proposal uses the signed P2 path and Change focuses the composer", async ({
  page,
}, info) => {
  await openAgent(page, "chat/c/welcome");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Message your agent" })).toHaveValue("Change: ");
  await expect(page.getByRole("textbox", { name: "Message your agent" })).toBeFocused();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  const setup = page.getByRole("dialog");
  await expect(setup).toContainText("Set up approvals on this device");
  await setup.getByRole("button", { name: "Set up this device", exact: true }).click();
  await expect(
    page.getByText("Approved. Your agent will send it within a minute.", { exact: true }),
  ).toBeVisible();
  const daemon = daemonDouble(page);
  const approvals = loadedRecords(
    await readApprovals(
      daemon.client,
      createAgentVerifier({ fetch: daemon.fetch, webId: DEMO_WEBID }),
    ),
  );
  expect(approvals.find((a) => a.approves.endsWith("/send-reply.ttl"))?.verification).toBe(
    "verified",
  );
  await agentScreenshot(page, info, "chat-approved");
  // The chat decision is the queue's decision: one signed resource, read back as approved there.
  const proposal = daemon.client.paths.resolveSlug("proposals", "send-reply");
  const rows = await readApprovals(
    daemon.client,
    createAgentVerifier({ fetch: daemon.fetch, webId: DEMO_WEBID }),
  );
  expect(rows.filter((row) => !isLoaded(row))).toEqual([]);
  const mine = loadedRecords(rows).filter((a) => a.approves === proposal);
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ decision: "approve", verification: "verified" });
  const members = await daemon.client.list(daemon.client.paths.approvals);
  expect(members.filter((m) => m.url === mine[0]?.id.split("#")[0])).toHaveLength(1);
  await page.goto("/agent/approvals");
  const queued = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: "Send an email to Dana Finch" }) });
  await expect(
    queued.getByText("Approved. Your agent will send it within a minute.", { exact: true }),
  ).toBeVisible();
  await page.goto("/agent/approvals/send-reply");
  await expect(
    page.getByText("Approved. Your agent will send it within a minute.", { exact: true }),
  ).toBeVisible();
  await agentScreenshot(page, info, "chat-approved-queue");
});
/** The list is a side panel on a wide screen, and a screen of its own on a phone. */
async function showList(page: Page) {
  const back = page.getByRole("link", { name: "All conversations", exact: true });
  if (await back.isVisible()) await back.click();
}
const conversationRow = (page: Page, title: string) =>
  page
    .getByRole("complementary", { name: "Conversations" })
    .getByRole("listitem")
    .filter({ hasText: title });
async function sendOwnerTurn(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Message your agent" }).fill(text);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByRole("log").getByText(text, { exact: true })).toBeVisible();
}
test("an agent reply in another conversation shows the unread dot until it is opened", async ({
  page,
}, info) => {
  await openAgent(page, "chat/c/preferences");
  const daemon = daemonDouble(page);
  await sendOwnerTurn(page, "Which afternoons are free?");
  await showList(page);
  await conversationRow(page, "Plan my week").getByRole("link").click();
  await expect(page).toHaveURL(/\/agent\/chat\/c\/welcome$/);
  await expect(page.getByRole("log")).toBeVisible();
  await showList(page);
  // Named after its first message.
  const preferences = conversationRow(page, "Remember: I prefer afternoon meetings");
  const dot = preferences.getByRole("img", { name: "Unread conversation" });
  await expect(dot).toHaveCount(0);
  expect(await daemon.answerOwnerTurn("preferences", { text: "Thursday afternoon is free." })).toBe(
    true,
  );
  await expect(dot).toBeVisible();
  await expect(
    conversationRow(page, "Plan my week").getByRole("img", { name: "Unread conversation" }),
  ).toHaveCount(0);
  await agentScreenshot(page, info, "chat-unread");
  await preferences.getByRole("link").click();
  await expect(page).toHaveURL(/\/agent\/chat\/c\/preferences$/);
  await expect(
    page.getByRole("log").getByText("Thursday afternoon is free.", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("log").getByText("Thursday afternoon is free.", { exact: true }),
  ).toBeVisible();
  await showList(page);
  await expect(preferences).toBeVisible();
  await expect(dot).toHaveCount(0);
});
test("a daemon reply that refers to a proposal renders its ProposalCard", async ({
  page,
}, info) => {
  await openAgent(page, "chat/c/preferences");
  const daemon = daemonDouble(page);
  await sendOwnerTurn(page, "Send Bob the agenda");
  expect(
    await daemon.answerOwnerTurn("preferences", {
      text: "Here is the message I would send.",
      proposal: { slug: "chat-agenda", summary: "Send the agenda to Bob" },
    }),
  ).toBe(true);
  const reply = page.getByRole("listitem").filter({ hasText: "Here is the message I would send." });
  const card = reply.getByRole("article");
  await expect(card.getByRole("heading", { name: "Send an email to Dana Finch" })).toBeVisible();
  await expect(card.getByRole("status")).toHaveText("Awaiting your approval");
  await expect(card.getByRole("button", { name: "Approve", exact: true })).toBeEnabled();
  await expect(card.getByRole("link", { name: /^Details/ })).toHaveAttribute(
    "href",
    "/agent/approvals/chat-agenda",
  );
  const turn = loadedRecords(await readTurns(daemon.client, "preferences"))[0];
  expect(turn?.refersToProposal).toEqual([
    daemon.client.paths.resolveSlug("proposals", "chat-agenda"),
  ]);
  await agentScreenshot(page, info, "chat-proposal-reply");
});
test("slash commands and Stop use the same confirmed, verified Halt", async ({ page }, info) => {
  await openAgent(page, "chat/c/welcome");
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await composer.fill("/");
  await page.getByRole("option", { name: /^\/remember/ }).click();
  await expect(composer).toHaveValue("/remember ");
  await composer.fill("/");
  // The menu also works from the keyboard, without leaving the message field.
  await expect(composer).toBeFocused();
  await composer.press("ArrowUp");
  await expect(page.getByRole("option", { name: /^\/stop/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await composer.press("Enter");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Set up this device", exact: true })
    .click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(
    "Your agent will stop sending and acting until you resume it.",
  );
  await agentScreenshot(page, info, "chat-stop-confirm");
  await dialog.getByRole("button", { name: "Stop the agent", exact: true }).click();
  const daemon = daemonDouble(page);
  await expect
    .poll(async () =>
      loadedRecords(
        await readControl(
          daemon.client,
          createAgentVerifier({ fetch: daemon.fetch, webId: DEMO_WEBID }),
        ),
      ).some((c) => c.kind === "Halt" && c.verification === "verified"),
    )
    .toBe(true);
  await expect(page.getByText("Your agent is stopped", { exact: true })).toBeVisible();
  await agentScreenshot(page, info, "chat-stopped");
});
test("a suggestion starts a conversation and keeps the composer ready", async ({ page }, info) => {
  await openAgent(page, "chat");
  await page.getByRole("link", { name: "New conversation", exact: true }).click();
  await expect(page.getByRole("heading", { name: "What can I help with?" })).toBeVisible();
  await agentScreenshot(page, info, "chat-new");
  await page.getByRole("button", { name: "What needs my attention?", exact: true }).click();
  await expect(page).toHaveURL(/\/agent\/chat\/c\/[0-9a-f-]+$/);
  await expect(page.getByRole("log").getByText("What needs my attention?")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Message your agent" })).toBeFocused();
});
test("an agent that is away is said in the conversation, with how to start it", async ({
  page,
}, info) => {
  await openAgent(page, "chat/c/welcome");
  const daemon = daemonDouble(page);
  const { heartbeat } = daemon.client.paths;
  const seen = await (await daemon.fetch(heartbeat)).text();
  await daemon.fetch(heartbeat, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: seen.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, "2026-01-02T09:00:00.000Z"),
  });
  await expect(page.getByText("Your agent isn't running", { exact: true })).toBeVisible();
  await sendOwnerTurn(page, "Are you there?");
  await expect(page.getByRole("status", { name: "Your agent is thinking" })).toHaveCount(0);
  await expect(page.getByText(/Your messages are saved, and it will answer them/)).toBeVisible();
  await page.getByRole("button", { name: "How to start it", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("awp run");
  await agentScreenshot(page, info, "chat-offline");
});
for (const [device, viewport] of [
  ["a computer", { width: 1280, height: 800 }],
  ["a phone", { width: 390, height: 780 }],
] as const)
  test(`conversations are found, renamed and deleted on ${device}`, async ({ page, context }) => {
    // They used to be only a list: no search, one fixed title, and no way to remove one.
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize(viewport);
    await openAgent(page, "chat/c/preferences");
    await sendOwnerTurn(page, "Book the ferry to Barreiro");
    const list = page.getByRole("complementary", { name: "Conversations" });
    const mine = conversationRow(page, "Remember: I prefer afternoon meetings");
    await showList(page);

    // A word from the middle of a conversation finds it, and opens it at that message.
    const search = list.getByRole("searchbox", { name: "Search conversations" });
    await search.fill("barreiro ferry");
    await expect(list.getByRole("status")).toHaveText("1 conversation found");
    await expect(mine).toContainText("You: Book the ferry to Barreiro");
    await agentScreenshot(page, test.info(), `chat-search-${viewport.width}`);
    await mine.getByRole("link").click();
    const message = page
      .getByRole("log")
      .getByRole("listitem")
      .filter({ hasText: "Book the ferry to Barreiro" })
      .first();
    await expect(message).toBeInViewport();
    await message.hover();
    await message.getByRole("button", { name: "Copy message" }).click();
    await expect(page.getByText("Message copied", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      "Book the ferry to Barreiro",
    );
    // A sent message can be changed and asked again; the first one stays as it was.
    await message.hover();
    await message.getByRole("button", { name: "Edit and send again" }).click();
    const box = page.getByRole("textbox", { name: "Message your agent" });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("Book the ferry to Barreiro");
    await box.press("Control+End");
    await box.pressSequentially(" tomorrow");
    await page.getByRole("button", { name: "Send message" }).click();
    await expect(page.getByRole("log")).toContainText("Book the ferry to Barreiro tomorrow");
    await expect(message).toBeAttached();
    await expect(box).toHaveValue("");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("Book the ferry to Barreiro tomorrow");
    // Words that are in the box stay there, and the message comes back once.
    await box.fill("Is there a night boat?");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("Is there a night boat?");
    await message.hover();
    for (let press = 0; press < 2; press++)
      await message.getByRole("button", { name: "Edit and send again" }).click();
    await expect(box).toHaveValue("Book the ferry to Barreiro\n\nIs there a night boat?");
    await box.fill("");
    await showList(page);
    await search.fill("submarine");
    await expect(list.getByRole("status")).toHaveText("No conversation has “submarine”");
    await list.getByRole("button", { name: "Clear search" }).click();
    await expect(search).toBeFocused();

    await mine.getByRole("button", { name: /^Options for/ }).click();
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await expect(name).toBeFocused();
    await page.keyboard.type("Lisbon ferries");
    await page.keyboard.press("Enter");
    const renamed = conversationRow(page, "Lisbon ferries");
    await expect(renamed).toBeVisible();
    await expect(mine).toHaveCount(0);
    await renamed.getByRole("link").click();
    await expect(page.getByRole("heading", { name: "Lisbon ferries" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Lisbon ferries" })).toBeVisible();
    const address = page.url();
    await showList(page);

    // Cancel keeps it. Delete removes it, and an old link to it says so.
    await renamed.getByRole("button", { name: "Options for Lisbon ferries" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const question = page.getByRole("alertdialog");
    await expect(question).toContainText("can't be brought back");
    await question.getByRole("button", { name: "Cancel" }).click();
    await expect(renamed.getByRole("button", { name: "Options for Lisbon ferries" })).toBeFocused();
    await renamed.getByRole("button", { name: "Options for Lisbon ferries" }).click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await question.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Conversation deleted", { exact: true })).toBeVisible();
    await expect(renamed).toHaveCount(0);
    await expect(page.getByRole("link", { name: "New conversation" })).toBeFocused();
    await expect(conversationRow(page, "Plan my week")).toBeVisible();
    await page.goto(address);
    await expect(page.getByRole("heading", { name: "There is nothing here" })).toBeVisible();
  });
test("a link can write a message but never send it", async ({ page }) => {
  await openAgent(page, "chat#q=What%20did%20I%20spend%3F");
  const composer = page.getByRole("textbox", { name: "Message your agent" });
  await expect(composer).toHaveValue("What did I spend?");
  await expect(composer).toBeFocused();
  await expect(page.getByRole("log")).toHaveCount(0);
  // On a phone the message fills the screen, and the list is one tap back.
  const back = page.getByRole("link", { name: "All conversations", exact: true });
  if (await back.isVisible()) {
    await back.click();
    await expect(page.getByRole("link", { name: "New conversation", exact: true })).toBeVisible();
    await expect(composer).toBeHidden();
  }
  await openAgent(page, "chat?about=message-1");
  // The message as the inbox shows it, never the id in the link.
  await expect(composer).toHaveValue(/^Please help me reply to [^“]+ about “[^”]+”\. $/);
  await expect(composer).not.toHaveValue(/message-/);
});
test("a change that is sent again stays about the same draft", async ({ page }) => {
  await openAgent(page, "chat/c/welcome");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Message your agent" });
  await box.pressSequentially("make it shorter");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText(/^Changing: /)).toHaveCount(0);
  await expect(page.getByRole("log").getByText("Change: make it shorter")).toBeVisible();
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Change: make it shorter");
  await expect(page.getByText(/^Changing: .*Dana Finch/)).toBeVisible();
});
test("a message that can't be saved is kept, and sent on a second try", async ({ page }) => {
  await openAgent(page, "chat/c/welcome");
  const fail = () =>
    page.evaluate(() => {
      const pod = window.__suiteDemoPod as unknown as { fetch: typeof fetch };
      const real = pod.fetch;
      pod.fetch = async (input, init) => {
        if (init?.method === "PUT" && String(input).includes("/conversations/")) {
          pod.fetch = real;
          return new Response(null, { status: 503 });
        }
        return real(input, init);
      };
    });
  await fail();
  await page.getByRole("textbox", { name: "Message your agent" }).fill("Hold on to this");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByText(/^This may not have been sent\./)).toBeVisible();
  // The up arrow takes the unsent message itself back, not a copy of it or an older one.
  const box = page.getByRole("textbox", { name: "Message your agent" });
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Hold on to this");
  await expect(page.getByText(/^This may not have been sent\./)).toHaveCount(0);
  await fail();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByText(/^This may not have been sent\./)).toHaveCount(0);
  await expect(page.getByRole("log").getByText("Hold on to this")).toHaveCount(1);
});
