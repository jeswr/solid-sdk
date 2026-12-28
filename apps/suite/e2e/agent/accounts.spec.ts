// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { recordToTurtle } from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { expect, type Page, test } from "@playwright/test";
import { importRegistry } from "../../../../packages/agent-registry/src/importer";
import { parseRegistryYaml } from "../../../../packages/agent-registry/src/inventory";
import {
  FixedSaltProvider,
  MemoryRegistryReader,
  MemoryStorageClient,
} from "../../../../packages/agent-registry/src/testing";
import { accountBinding } from "../../src/apps/agent/lib/accounts";
import { loadedRecords, readAccounts, readControl } from "../../src/apps/agent/lib/readers";
import { createAgentVerifier } from "../../src/apps/agent/lib/verify";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { seedDemoSession } from "../demo-session";
import { historySettled } from "../history";
import { daemonDouble } from "./daemon-double";

async function registryFixture(page: Page) {
  const registry = await readFile(
    new URL(
      "../../../../packages/agent-registry/test/fixtures/registry.synthetic.yaml",
      import.meta.url,
    ),
    "utf8",
  );
  const storage = new MemoryStorageClient();
  const report = await importRegistry(
    { registryPath: "synthetic.yaml", storageRoot: DEMO_ROOT, ownerWebId: DEMO_WEBID },
    {
      reader: new MemoryRegistryReader("synthetic.yaml", registry),
      salt: new FixedSaltProvider(),
      storage,
    },
  );
  const daemon = daemonDouble(page);
  expect((await daemon.fetch(daemon.client.paths.mandatesCurrent, { method: "DELETE" })).ok).toBe(
    true,
  );
  for (const row of loadedRecords(await readAccounts(daemon.client))) {
    const response = await daemon.fetch(row.id, { method: "DELETE" });
    expect(response.ok).toBe(true);
  }
  for (const [url, resource] of storage.resources) await daemon.client.create(url, resource.body);
  const snapshot = parseRegistryYaml(registry);
  return {
    ...daemon,
    report,
    handles: [
      ...snapshot.accounts.flatMap((row) => row.handles),
      ...snapshot.evidence.map((row) => row.identifier),
      "alternate-main@example.org",
    ],
    refs: snapshot.accounts.flatMap((row) => row.refs).filter((ref) => ref.startsWith("op://")),
  };
}

async function setup(page: Page) {
  await seedDemoSession(page);
  await page.goto("/agent/settings");
  await page.waitForFunction(() => !!window.__suiteDemoPod);
  await page.getByRole("button", { name: "Set up this device", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Set up this device", exact: true })
    .click();
  await expect(page.getByText("This device can approve", { exact: true })).toBeVisible();
}

async function inspect(page: Page, screenshot: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const result = await new AxeBuilder({ page }).analyze();
  expect(
    result.violations.filter((row) => row.impact === "serious" || row.impact === "critical"),
  ).toEqual([]);
  await page.screenshot({
    path: `../../artifacts/playwright/agent/${screenshot}.png`,
    fullPage: true,
  });
}

test("8: registry accounts stay private, show conflicts and write verified owner switches", async ({
  page,
}, info) => {
  await setup(page);
  const fixture = await registryFixture(page);
  // The fixture contains 28 entries; the registry importer adds its Telegram bot account.
  expect(fixture.report.imported).toBe(29);
  await page.goto("/agent/accounts");
  await expect(page.locator("[data-agent-account]")).toHaveCount(29);
  await expect
    .poll(() =>
      page
        .locator("[data-agent-account] img")
        .evaluateAll((images) =>
          images.every(
            (image) =>
              image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
          ),
        ),
    )
    .toBe(true);
  const conflicts = loadedRecords(await readAccounts(fixture.client)).filter(
    (row) => row.inventory?.identityConflicts.length,
  );
  expect(conflicts.length).toBeGreaterThan(0);
  await inspect(page, `accounts-${info.project.name}`);
  // Nothing here is connected yet, so the list stays short and the choice is on the account itself.
  const conflicting = conflicts[0]?.id.split("/").at(-1)?.replace(".ttl", "");
  await page.goto(`/agent/accounts/${conflicting}`);
  const warning = page
    .locator(".agent-notice")
    .filter({ hasText: "Two different addresses are saved for this account." });
  await expect(warning).toBeVisible();
  // A static warning, not a live alert.
  await expect(page.locator(".agent-notice[role='alert']")).toHaveCount(0);
  await warning.getByText("How to fix this", { exact: true }).click();
  await expect(warning).toContainText("Only you can make this choice.");
  const account = fixture.report.settings.connections.find(
    (row) => row.channel === "email" && row.provider === "google",
  );
  expect(account).toBeDefined();
  const hash = account?.channelHandles[0] as string;
  await page.goto(`/agent/accounts/${account?.id}`);
  const card = page.locator("[data-agent-account]");
  // The fingerprint is a technical detail, out of the way until it is asked for.
  await expect(card.getByText(hash, { exact: true })).toBeHidden();
  await card.getByText("Technical details", { exact: true }).click();
  await expect(card.getByText(hash, { exact: true })).toBeVisible();
  const send = card.getByRole("switch", { name: /^Send messages for/ });
  await expect(send).toBeDisabled();
  await expect(
    card.getByText("Your permissions don't let your agent send from here yet."),
  ).toBeVisible();
  const read = card.getByRole("switch", { name: /^Read messages for/ });
  for (const name of ["Read messages", "Sort messages", "Draft replies", "Send messages"]) {
    await expect(card.getByRole("switch", { name: new RegExp(`^${name} for`) })).not.toBeChecked();
  }
  await read.focus();
  await page.keyboard.press("Space");
  await expect(read).toBeChecked();
  await expect
    .poll(async () => {
      const controls = loadedRecords(
        await readControl(
          fixture.client,
          createAgentVerifier({ fetch: fixture.fetch, webId: DEMO_WEBID }),
        ),
      );
      return controls.find(
        (row) =>
          row.kind === "SetBindingState" &&
          row.target === `${fixture.client.paths.accounts}${account?.id}.ttl`,
      );
    })
    .toMatchObject({
      binding: accountBinding({ channel: "email", provider: "google" }),
      verification: "verified",
      restrictions: { read: true },
    });
  await page.reload();
  await expect(card.getByRole("switch", { name: /^Read messages for/ })).toBeChecked();
  const html = await page.content();
  for (const privateValue of [...fixture.handles, ...fixture.refs])
    expect(html).not.toContain(privateValue);
  await inspect(page, `account-switches-${info.project.name}`);
  await card.getByRole("button", { name: /^Connect/ }).click();
  // Scoped by name: at narrow widths the account detail is itself a dialog.
  const sheet = page.getByRole("dialog", { name: /^Connect / });
  await expect(sheet).toContainText(
    "Accounts are connected on the computer where your agent runs, so this app never sees your passwords or tokens.",
  );
  await expect(sheet.locator("code")).toHaveText(`awp login email-${account?.id}`);
  for (const privateValue of [...fixture.handles, ...fixture.refs])
    expect(await page.content()).not.toContain(privateValue);
  await inspect(page, `account-connect-${info.project.name}`);
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(card.getByRole("button", { name: /^Connect/ })).toBeFocused();
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await inspect(page, `account-disconnect-${info.project.name}`);
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Disconnect", exact: true })).toBeFocused();
  expect(
    loadedRecords(await readControl(fixture.client)).some(
      (row) =>
        row.target === `${fixture.client.paths.accounts}${account?.id}.ttl` &&
        row.bindingState === "disabled",
    ),
  ).toBe(false);
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Disconnect", exact: true })
    .click();
  await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect
    .poll(async () =>
      loadedRecords(
        await readControl(
          fixture.client,
          createAgentVerifier({ fetch: fixture.fetch, webId: DEMO_WEBID }),
        ),
      ).find(
        (row) =>
          row.target === `${fixture.client.paths.accounts}${account?.id}.ttl` &&
          row.bindingState === "disabled",
      ),
    )
    .toMatchObject({ kind: "SetBindingState", verification: "verified", binding: "gmail" });
  await expect(page.getByRole("button", { name: "Connect again", exact: true })).toBeFocused();
  expect(
    loadedRecords(await readAccounts(fixture.client)).filter(
      (row) => row.inventory?.identityConflicts.length,
    ),
  ).toEqual(conflicts);
});

test("8: Send becomes available only after verified permissions name its binding", async ({
  page,
}, info) => {
  await setup(page);
  const daemon = daemonDouble(page);
  expect((await daemon.fetch(daemon.client.paths.mandatesCurrent, { method: "DELETE" })).ok).toBe(
    true,
  );
  await page.goto("/agent/accounts/gmail");
  const send = page.getByRole("switch", { name: "Send messages for Personal Gmail", exact: true });
  await expect(send).toBeDisabled();
  await page.goto("/agent/permissions");
  await page.getByRole("button", { name: "Try it out", exact: true }).click();
  await page.getByRole("button", { name: "Sign and start using", exact: true }).click();
  await expect(page.getByText("Your permissions have been saved.", { exact: true })).toBeVisible();
  await page.goto("/agent/accounts/gmail");
  await expect(send).toBeEnabled();
  // The sample account may send already. Exercise both directions.
  await expect(send).toBeChecked();
  await send.focus();
  await page.keyboard.press("Space");
  await expect(send).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(send).toBeChecked();
  for (const [name, field] of [
    ["Sort messages", "triage"],
    ["Draft replies", "draft"],
  ] as const) {
    const toggle = page.getByRole("switch", { name: `${name} for Personal Gmail`, exact: true });
    // Seeded triage is already enabled. Exercise both directions through the signed path.
    const value = (await toggle.getAttribute("aria-checked")) !== "true";
    await toggle.click();
    await expect
      .poll(async () =>
        loadedRecords(
          await readControl(
            daemon.client,
            createAgentVerifier({ fetch: daemon.fetch, webId: DEMO_WEBID }),
          ),
        ).some(
          (row) =>
            row.target === `${daemon.client.paths.accounts}gmail.ttl` &&
            row.verification === "verified" &&
            row.restrictions?.[field] === value,
        ),
      )
      .toBe(true);
  }
  await expect
    .poll(async () =>
      loadedRecords(
        await readControl(
          daemon.client,
          createAgentVerifier({ fetch: daemon.fetch, webId: DEMO_WEBID }),
        ),
      ).some(
        (row) =>
          row.target === `${daemon.client.paths.accounts}gmail.ttl` &&
          row.verification === "verified" &&
          row.restrictions?.send === true,
      ),
    )
    .toBe(true);
  await inspect(page, `account-send-allowed-${info.project.name}`);
});

test("12: account details show account-specific scopes and copy the exact host command with keyboard focus restored", async ({
  page,
  context,
}, info) => {
  await setup(page);
  const daemon = daemonDouble(page);
  // Replace the seeded descriptor: two records for one account would be shown as a conflict.
  const descriptor = {
    ...exampleRecords["channel-capability"],
    id: `${daemon.client.paths.descriptors}gmail.ttl`,
    binding: "gmail",
    account: `${daemon.client.paths.accounts}gmail.ttl`,
    grantedScopes: ["https://www.googleapis.com/auth/gmail.readonly", "mail.".repeat(80)],
  };
  const seeded = await daemon.client.graph(descriptor.id);
  await daemon.client.replace(
    descriptor.id,
    await recordToTurtle(descriptor),
    seeded.etag as string,
  );
  await page.goto("/agent/accounts/gmail");
  await expect(page.locator(".agent-scopes")).toBeHidden();
  await page.getByText("Technical details", { exact: true }).click();
  await expect(page.locator(".agent-scopes")).toBeVisible();
  await expect(page.locator(".agent-scopes li")).toHaveText(descriptor.grantedScopes);
  await expect(
    page.locator(".agent-facts div").filter({ hasText: "Can carry event and other detailsYes" }),
  ).toBeVisible();
  await expect(
    page.locator(".agent-facts div").filter({ hasText: "Private from the service itselfNo" }),
  ).toBeVisible();
  await inspect(page, `account-detail-${info.project.name}`);
  const connect = page.getByRole("button", { name: "Connect again", exact: true });
  await connect.focus();
  await page.keyboard.press("Enter");
  // Scoped by name: at narrow widths the account detail is itself a dialog.
  const sheet = page.getByRole("dialog", { name: /^Connect / });
  await expect(sheet.locator("code")).toHaveText("awp login test-profile");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await sheet.getByRole("button", { name: "Copy command", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("awp login test-profile");
  await page.keyboard.press("Escape");
  await expect(connect).toBeFocused();
  await historySettled(page);
  await page.reload();
  await expect(page.locator(".agent-scopes li")).toHaveText(descriptor.grantedScopes);
});
