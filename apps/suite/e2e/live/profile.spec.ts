// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// "Make private" in Permissions on a real server: it leaves the person's own profile readable, or
// they could not sign in again. And the way back for someone whose profile was closed.
import { parseRdf } from "@jeswr/fetch-rdf";
import { writeAcp } from "@jeswr/pod-access";
import { serialize } from "@jeswr/rdf-serialize";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { POD_ORIGIN } from "./origins";
import {
  createPerson,
  expect,
  newContext,
  type Person,
  requestsAs,
  settled,
  signIn,
  test,
} from "./people";

const ACP = /^acp/.test(process.env.SUITE_CSS_ACCESS ?? "");
const STAYS = "Your profile stays public, because apps read it to sign you in.";

let robin: Person;
let context: BrowserContext;
let stranger: BrowserContext;
test.beforeEach(async ({ browser }) => {
  robin = await createPerson(browser, "Profile");
  context = await newContext(browser);
  stranger = await browser.newContext({ ignoreHTTPSErrors: true });
});
test.afterEach(async () => {
  await context.close();
  await stranger.close();
});
/** What the server answers someone who isn't signed in. */
async function strangerGets(url: string): Promise<number> {
  const page = await stranger.newPage();
  try {
    return (await page.goto(url))?.status() ?? 0;
  } finally {
    await page.close();
  }
}
const profile = () => robin.webId.split("#")[0] as string;
const everyone = (page: Page) => page.getByRole("article", { name: /Anyone with the link/ });
const closing = (page: Page) =>
  page.getByRole("alertdialog", { name: "Stop everyone from reading your profile?" });
const repair = (page: Page) =>
  page.getByRole("button", { name: "Make your profile readable again", exact: true });

/** Picks who else can open the item in this row of Drive, in its share dialog. */
async function share(page: Page, name: string, choice: string) {
  const row = page.locator("tr[data-url]").filter({ hasText: name });
  await expect(row).toBeVisible();
  const url = (await row.getAttribute("data-url")) as string;
  await row.focus();
  if ((await row.getAttribute("aria-selected")) !== "true") await row.press("Space");
  await page
    .getByRole("toolbar", { name: "Selection actions", exact: true })
    .getByRole("button", { name: "Share", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: `Share ${name}`, exact: true });
  await dialog.getByRole("combobox", { name: "General access", exact: true }).click();
  await page.getByRole("option", { name: choice }).click();
  return url;
}
/** A new document in Drive, open to anyone with the link. */
async function publicDocument(page: Page): Promise<string> {
  await page.goto("/drive/my");
  const upload = page.getByTestId("drive-upload-input");
  await upload.waitFor({ state: "attached", timeout: 25_000 });
  await upload.setInputFiles({
    name: "holiday.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Sun"),
  });
  const url = await share(page, "holiday.txt", "Anyone with the link");
  await expect.poll(() => strangerGets(url)).toBe(200);
  await settled(page);
  return url;
}

/** Give just the owner access from this rule, independently of the Suite. */
async function ownerOnly(resource: string) {
  const url = `${resource}.acr`;
  const body = await writeAcp(
    {
      grants: [
        {
          who: [[{ kind: "agent", webId: robin.webId }]],
          modes: new Set(["read", "write", "control"]),
          appliesTo: resource.endsWith("/") ? "both" : "resource",
          except: [],
          source: { url, node: url },
        },
      ],
      denials: [],
    },
    resource,
    url,
    "css",
  );
  return { method: "PUT", url, body };
}

/** CSS 7 and 8 also open the top listing and README on a new ACP account. */
async function onlyProfilePublic(browser: Browser) {
  const page = await stranger.newPage();
  await page.goto(`${POD_ORIGIN}/.account/login/password/`);
  const text = await page.evaluate(async (url) => {
    const response = await fetch(url, {
      credentials: "omit",
      redirect: "error",
      headers: { accept: "text/turtle" },
    });
    if (!response.ok) throw new Error("Expected an open profile");
    return response.text();
  }, profile());
  await page.close();
  const dataset = await parseRdf(text, "text/turtle", { baseIRI: profile() });
  // Sign-in must still find the storage with a private top folder on CSS 8.
  new Agent(robin.webId, dataset, DataFactory).pimStorage.add(robin.storage);
  const body = await serialize([...dataset], { format: "text/turtle" });
  const readme = `${robin.storage}README`;
  expect(
    await requestsAs(browser, robin, [
      { method: "PUT", url: profile(), body },
      await ownerOnly(readme),
      await ownerOnly(robin.storage),
    ]),
  ).toEqual([]);
  expect(await strangerGets(robin.storage)).toBe(401);
  expect(await strangerGets(readme)).toBe(401);
  expect(await strangerGets(profile())).toBe(200);
}

test("Make private leaves the profile open, and its owner can sign in again", async () => {
  test.setTimeout(240_000);
  const page = await context.newPage();
  await signIn(page, robin);
  const holiday = await publicDocument(page);
  await page.goto("/permissions");
  await expect(page.getByText(STAYS).filter({ visible: true }).first()).toBeVisible();
  await everyone(page).getByRole("button", { name: "Make private", exact: true }).click();
  const dialog = page.getByRole("alertdialog", { name: "Make private?" });
  await expect(dialog).toContainText(STAYS);
  await dialog.getByRole("button", { name: "Remove access", exact: true }).click();
  await expect(page.getByText("Other public and signed-in access removed")).toBeVisible();
  await settled(page);
  expect(await strangerGets(holiday)).toBe(401);
  expect(await strangerGets(robin.storage)).toBe(401);
  expect(await strangerGets(profile())).toBe(200);
  await expect(
    everyone(page).getByRole("button", { name: "Make private", exact: true }),
  ).toBeDisabled();
  // Signed out everywhere: a browser that knows nothing of this person.
  await context.close();
  context = await newContext(
    page.context().browser() as NonNullable<ReturnType<BrowserContext["browser"]>>,
  );
  const again = await context.newPage();
  await signIn(again, robin);
  await again.goto("/permissions");
  await expect(everyone(again)).toBeVisible();
  await expect(repair(again)).toHaveCount(0);
});

if (ACP)
  test("on an ACP pod with only the profile public, Make private is disabled", async ({
    browser,
  }) => {
    await onlyProfilePublic(browser);
    const page = await context.newPage();
    await signIn(page, robin);
    await page.goto("/permissions");
    await expect(
      everyone(page).getByRole("button", { name: "Make private", exact: true }),
    ).toBeDisabled();
    await settled(page);
    expect(await strangerGets(profile())).toBe(200);
  });

test("a closed profile can be opened again from the page, and closing it is asked first", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await context.newPage();
  await signIn(page, robin);
  if (ACP) {
    expect(await requestsAs(browser, robin, [await ownerOnly(profile())])).toEqual([]);
  } else {
    await page.goto("/permissions/a/public");
    await page.getByRole("switch", { name: "Identity for Anyone with the link" }).click();
    await expect(closing(page).getByRole("button", { name: "Keep it public" })).toBeFocused();
    expect(await strangerGets(profile())).toBe(200);
    await closing(page).getByRole("button", { name: "Make it private anyway" }).click();
  }
  await expect.poll(() => strangerGets(profile())).toBe(401);
  await settled(page);
  // On from here without loading the page again. This server reads the profile to check who a
  // request is from and remembers it for two minutes, and the suite reads it to restore a sign-in:
  // after either, only whoever runs the server can open the profile.
  if (ACP)
    await page.evaluate(() =>
      (window as unknown as { next: { router: { push(to: string): void } } }).next.router.push(
        "/permissions",
      ),
    );
  await repair(page).click();
  await expect(repair(page)).toHaveCount(0);
  await expect(page.getByText("Everyone can read your profile again")).toBeVisible();
  expect(await strangerGets(profile())).toBe(200);
  await settled(page);
  await page.reload();
  await expect(everyone(page)).toBeVisible();
});
