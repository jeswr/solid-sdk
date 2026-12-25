// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseRdf } from "@jeswr/fetch-rdf";
import type { Page } from "@playwright/test";
import { LiteralFrom, RequiredAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Writer } from "n3";
import { encodeRef } from "../../src/lib/refs";
import { historySettled } from "../history";
import {
  type AccountName,
  accessible,
  accountAuth,
  cssAccount,
  expect,
  signIn,
  signedOutTest as test,
} from "./fixtures";

test.beforeAll(async ({ request }) => {
  expect((await request.get("/home/documents")).status()).toBe(200);
});

type Auth = Awaited<ReturnType<typeof accountAuth>>;
type Fixture = Record<AccountName, ReturnType<typeof item>>;
function item(name: AccountName, nonce: string) {
  const issuer = cssAccount("alice").issuer;
  return {
    root: new URL(`${name}/`, issuer).href,
    file: new URL(`${name}/drive/${name}-${nonce}.txt`, issuer).href,
    fileName: `${name}-${nonce}.txt`,
    note: new URL(`${name}/notes/${name}-${nonce}.ttl`, issuer).href,
    title: `${cssAccount(name).name}'s private note ${nonce}`,
  };
}

/** Each account gets a private Drive file and Home note the other account cannot read. */
async function arrange(auth: Record<AccountName, Auth>): Promise<Fixture> {
  const nonce = randomUUID();
  const fixture = { alice: item("alice", nonce), bob: item("bob", nonce) };
  // Reuse Home's existing template, parser and wrapper setters; no handwritten RDF model.
  const template = await readFile(
    new URL("../../src/apps/home/lib/templates/TextDigitalDocument.ttl", import.meta.url),
    "utf8",
  );
  for (const name of ["alice", "bob"] as const) {
    const own = fixture[name];
    const dataset = await parseRdf(template, "text/turtle", { baseIRI: own.note });
    RequiredAs.object(
      new TermWrapper(`${own.note}#it`, dataset, DataFactory),
      "https://schema.org/name",
      own.title,
      LiteralFrom.string,
    );
    const writer = new Writer();
    writer.addQuads([...dataset]);
    const turtle = await new Promise<string>((resolve, reject) =>
      writer.end((error, result) => (error ? reject(error) : resolve(result))),
    );
    for (const [url, body, contentType] of [
      [own.file, `${name}'s private Drive bytes`, "text/plain"],
      [own.note, turtle, "text/turtle"],
    ] as const) {
      const created = await auth[name].fetch(url, {
        method: "PUT",
        headers: { "Content-Type": contentType, "If-None-Match": "*" },
        body,
      });
      expect(created.status).toBe(201);
      const anonymous = await fetch(url, { redirect: "error" });
      expect(anonymous.status).toBe(401);
      await anonymous.body?.cancel();
      const other = await auth[name === "alice" ? "bob" : "alice"].fetch(url);
      expect(other.status).toBe(403);
      await other.body?.cancel();
    }
  }
  return fixture;
}

/** Drive and Home show only `name`'s data, and the account button names `name`. */
async function isolated(page: Page, fixture: Fixture, name: AccountName) {
  const own = fixture[name];
  const other = fixture[name === "alice" ? "bob" : "alice"];
  await page.goto("/drive");
  const row = page.locator("tr[data-url]").filter({
    has: page.getByText(own.fileName, { exact: true }),
  });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveAttribute("data-url", own.file);
  await expect(page.getByText(other.fileName, { exact: true })).toHaveCount(0);
  const urls = await page
    .locator("tr[data-url]")
    .evaluateAll((rows) => rows.map((element) => element.getAttribute("data-url")));
  expect(urls.every((url) => url?.startsWith(own.root))).toBe(true);
  await accessible(page);
  await page.goto("/home/documents");
  const card = page.getByRole("link").filter({ hasText: own.title });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toHaveAttribute("href", `/home/documents/i/${encodeRef(own.note)}`);
  await expect(page.getByText(other.title, { exact: true })).toHaveCount(0);
  await expect(accountButton(page, name)).toBeVisible();
  await accessible(page);
}

const accountButton = (page: Page, name: AccountName) =>
  page
    .getByRole("button", { name: `Account: ${cssAccount(name).name}`, exact: true })
    .filter({ visible: true });

/**
 * Add `name` from the account menu while `current` stays signed in: interactive OIDC in the
 * provider popup, through CSS's own account switch (its cookie still names `current`).
 */
async function addAccount(page: Page, current: AccountName, name: AccountName) {
  const account = cssAccount(name);
  const returnTo = page.url();
  await accountButton(page, current).click();
  await page.getByRole("link", { name: "Add another account", exact: true }).click();
  await expect(page).toHaveURL(/\/signin\?add=1&next=/);
  await expect(page.getByRole("status").filter({ hasText: "Adding another account" })).toHaveText(
    `Adding another account — you stay signed in as ${cssAccount(current).name}.`,
    { timeout: 30_000 },
  );
  await accessible(page);
  await page.getByRole("textbox", { name: "Account ID", exact: true }).fill(account.webId);
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("button", { name: "Continue", exact: true }).click(),
  ]);
  await popup.waitForURL((url) => url.origin === new URL(account.issuer).origin);
  const different = popup.getByRole("button", { name: "Use a different account", exact: true });
  const email = popup.locator("#email");
  if (
    await Promise.race([
      email.waitFor({ state: "visible" }).then(() => false),
      different.waitFor({ state: "visible" }).then(() => true),
    ])
  )
    await different.click();
  await email.fill(account.email);
  await popup.locator("#password").fill(account.password);
  await popup.getByRole("button", { name: "Log in", exact: true }).click();
  const authorize = popup.getByRole("button", { name: "Authorize", exact: true });
  await Promise.race([authorize.click().catch(() => undefined), popup.waitForEvent("close")]);
  await page.waitForURL(returnTo, { timeout: 30_000 });
  await expect(accountButton(page, name)).toBeVisible({ timeout: 30_000 });
}

/** Switch through the account menu: the toast confirms, and the route rule decides the URL. */
async function switchTo(page: Page, from: AccountName, to: AccountName) {
  await accountButton(page, from).click();
  const region = page.getByRole("region", { name: "Switch account", exact: true });
  await region
    .getByRole("button")
    .filter({ hasText: cssAccount(to).name })
    .click();
  await expect(page.getByText(`Now using ${cssAccount(to).name}`)).toBeVisible();
  await expect(accountButton(page, to)).toBeVisible();
}

test("scenario 5: sequential sign-ins isolate Drive and Home", async ({ page }) => {
  // Two OIDC logins plus account-scoped Drive/Home reloads and axe checks.
  test.setTimeout(180_000);
  const issuer = cssAccount("alice").issuer;
  const auth = { alice: await accountAuth("alice", issuer), bob: await accountAuth("bob", issuer) };
  try {
    const fixture = await arrange(auth);
    await signIn(page, "alice");
    await isolated(page, fixture, "alice");
    await accountButton(page, "alice").click();
    await expect(page.getByRole("region", { name: "Switch account", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome\/?$/);
    await accessible(page);
    // The provider's browser cookies outlive local logout; explicitly log in as Bob.
    await signIn(page, "bob");
    await isolated(page, fixture, "bob");
    await page.reload();
    await expect(page.getByRole("link", { name: fixture.bob.title, exact: true })).toBeVisible();
    await expect(page.getByText(fixture.alice.title, { exact: true })).toHaveCount(0);
    await accessible(page);
    await accountButton(page, "bob").click();
    await page.getByRole("button", { name: "Sign out of all accounts", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome\/?$/);
    await accessible(page);
  } finally {
    // The disposable CSS server cleans these fixtures without cross-project delete races.
    await Promise.all([auth.alice.logout(), auth.bob.logout()]);
  }
});

// The multi-account SolidBackend (SH-03): both sessions live side by side in one tab.
test("scenario 5: switch Alice/Bob with isolated data and keep Bob signed in when Alice signs out", async ({
  page,
}) => {
  // Two OIDC logins, several account-scoped reloads and axe checks.
  test.setTimeout(240_000);
  const issuer = cssAccount("alice").issuer;
  const auth = { alice: await accountAuth("alice", issuer), bob: await accountAuth("bob", issuer) };
  try {
    const fixture = await arrange(auth);
    await signIn(page, "alice");
    await isolated(page, fixture, "alice");
    // Adding Bob keeps Alice's session: switching back needs no sign-in.
    await addAccount(page, "alice", "bob");
    await isolated(page, fixture, "bob");
    await switchTo(page, "bob", "alice");
    await isolated(page, fixture, "alice");
    // Both sessions survive a reload; the selected account stays selected.
    await page.reload();
    await isolated(page, fixture, "alice");
    await switchTo(page, "alice", "bob");
    await isolated(page, fixture, "bob");
    await switchTo(page, "bob", "alice");
    // Signing Alice out leaves Bob signed in and selected, with no new sign-in.
    await accountButton(page, "alice").click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page.getByText("Now using Bob")).toBeVisible();
    await isolated(page, fixture, "bob");
    await accountButton(page, "bob").click();
    await expect(page.getByRole("region", { name: "Switch account", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // On a narrow window the menu's step in the history goes first, or it stops the reload.
    await historySettled(page);
    await page.reload();
    await isolated(page, fixture, "bob");
    await accountButton(page, "bob").click();
    await page.getByRole("button", { name: "Sign out of all accounts", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome\/?$/);
    await accessible(page);
  } finally {
    await Promise.all([auth.alice.logout(), auth.bob.logout()]);
  }
});

// The folder is on Alice's pod, so the suite asks Bob before it opens it with his account.
test("scenario 5: switching to Bob preserves Alice's shared-folder deep link", async ({ page }) => {
  test.setTimeout(240_000);
  const issuer = cssAccount("alice").issuer;
  const nonce = randomUUID();
  const folderName = `shared-${nonce}`;
  const folderUrl = new URL(`alice/drive/${folderName}/`, issuer).href;
  const fileName = `inside-${nonce}.txt`;
  const fileUrl = new URL(fileName, folderUrl).href;
  const alice = await accountAuth("alice", issuer);
  const bob = await accountAuth("bob", folderUrl);
  try {
    const created = await alice.fetch(fileUrl, {
      method: "PUT",
      headers: { "Content-Type": "text/plain", "If-None-Match": "*" },
      body: "Shared with Bob",
    });
    expect(created.status).toBe(201);
    await signIn(page, "alice");
    // Alice shares the folder with Bob through Drive's own dialog (no hand-written ACL).
    await page.goto("/drive");
    const folder = page.locator("tr[data-url]").filter({
      has: page.getByText(folderName, { exact: true }),
    });
    await expect(folder).toBeVisible({ timeout: 30_000 });
    await folder.focus();
    if ((await folder.getAttribute("aria-selected")) !== "true") await folder.press("Space");
    await page
      .getByRole("toolbar", { name: "Selection actions", exact: true })
      .getByRole("button", { name: "Share", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: `Share ${folderName}`, exact: true });
    const picker = dialog.getByRole("combobox", { name: "Add people", exact: true });
    await picker.fill(cssAccount("bob").webId);
    await picker.press("Enter");
    // Viewer is the new person's default role.
    await expect(dialog.getByRole("radio", { name: "Viewer", exact: true })).toBeChecked();
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    const bobRow = dialog.locator(`[data-share-row="${cssAccount("bob").webId}"]`);
    await expect(bobRow.getByRole("combobox")).toContainText("Viewer");
    await expect(bobRow.getByRole("combobox")).toBeEnabled();
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(async () => {
        const response = await bob.fetch(fileUrl);
        await response.body?.cancel();
        return response.status;
      })
      .toBe(200);

    const deepLink = `/drive/f/${encodeRef(folderUrl)}`;
    const opened = async (name: AccountName, { asks = false } = {}) => {
      await expect(page).toHaveURL(deepLink);
      await expect(accountButton(page, name)).toBeVisible();
      const row = page.locator("tr[data-url]").filter({
        has: page.getByText(fileName, { exact: true }),
      });
      const consent = page.getByRole("button", { name: "Open with your account", exact: true });
      await expect(row.or(consent)).toBeVisible({ timeout: 30_000 });
      if (asks) await expect(consent).toBeVisible();
      if (await consent.isVisible()) {
        expect(name).toBe("bob");
        await accessible(page);
        await consent.click();
      }
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row).toHaveAttribute("data-url", fileUrl);
      await accessible(page);
    };
    await page.goto(deepLink);
    await opened("alice");
    // Adding Bob returns to the deep link; it is a resource reference, so it is kept.
    await addAccount(page, "alice", "bob");
    await opened("bob", { asks: true });
    await switchTo(page, "bob", "alice");
    await opened("alice");
    await switchTo(page, "alice", "bob");
    await opened("bob");
  } finally {
    await Promise.all([alice.logout(), bob.logout()]);
  }
});
