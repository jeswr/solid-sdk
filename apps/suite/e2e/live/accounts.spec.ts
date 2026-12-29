// AUTHORED-BY Claude Opus 5.6
// The ways an account can be set up. The other journeys use the simplest one: a WebID inside its
// only pod, whose profile names that pod as its storage.
import { randomUUID } from "node:crypto";
import { type Browser, type Page, test } from "@playwright/test";
import { markKnownGap } from "./known-gaps";
import { ID_ORIGIN, POD_ORIGIN, podUrl } from "./origins";
import {
  expect,
  logIn,
  newContext,
  type Person,
  pageErrors,
  register,
  settled,
  signIn,
} from "./people";

test.beforeEach(() => markKnownGap(test.info()));
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

type Account = Awaited<ReturnType<typeof register>>;

/** Someone new on the server, with whatever pods and WebID `setUp` gives them. */
async function account(
  browser: Browser,
  setUp: (
    account: Account,
    person: Person & { slug: string },
    page: Page,
  ) => Promise<Partial<Person> | undefined>,
): Promise<Person> {
  const slug = `ash-${randomUUID().slice(0, 8)}`;
  const person: Person = {
    name: `Ash ${slug}`,
    email: `${slug}@example.com`,
    password: `live-${randomUUID()}`,
    storage: podUrl(slug),
    webId: `${podUrl(slug)}profile/card#me`,
  };
  const context = await newContext(browser);
  const page = await context.newPage();
  const changes = await setUp(await register(page, person), { ...person, slug }, page);
  await context.close();
  return { ...person, ...changes };
}

/** A WebID on a web host of its own, linked to the account, that names these storages. */
async function webIdElsewhere(
  page: Page,
  { webId: link }: Account,
  name: string,
  storages: string[],
  issuers = [`${POD_ORIGIN}/`],
  extra: (webId: string) => string = () => "",
) {
  const document = `${ID_ORIGIN}/${randomUUID()}`;
  const webId = `${document}#me`;
  const publish = async (proof = "") => {
    const profile = `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
      @prefix solid: <http://www.w3.org/ns/solid/terms#>.
      @prefix pim: <http://www.w3.org/ns/pim/space#>.
      <${webId}> a foaf:Person; foaf:name "${name}"${[
        ...issuers.map((issuer) => `; solid:oidcIssuer <${issuer}>`),
        ...storages.map((storage) => `; pim:storage <${storage}>`),
      ].join("")}.
      ${extra(webId)} ${proof}`;
    await page.evaluate(
      async ({ document, profile }) => {
        const response = await fetch(document, { method: "PUT", body: profile });
        if (!response.ok) throw new Error(`The profile was refused: ${response.status}`);
      },
      { document, profile },
    );
  };
  await publish();
  await link(webId, publish);
  return webId;
}

/** Saves a note, and returns where its first write went. */
async function saveNote(page: Page, title: string) {
  await page.goto("/notes");
  const written = page.waitForRequest(
    (request) => request.method() === "PUT" && request.url().includes("/notes/"),
  );
  await page.getByRole("textbox", { name: "Take a note", exact: true }).click();
  await page.getByRole("textbox", { name: "Note title", exact: true }).fill(title);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("main").getByText(title).first()).toBeVisible();
  await settled(page);
  return (await written).url();
}
const findNote = async (page: Page, title: string) => {
  await page.goto("/notes");
  await expect(page.getByRole("main").getByText(title).first()).toBeVisible();
};

test("a WebID with several storages asks which one to use, and keeps to it", async ({
  browser,
}) => {
  const slug = `ash-${randomUUID().slice(0, 8)}`;
  const [home, work] = [podUrl(`${slug}-home`), podUrl(`${slug}-work`)] as const;
  const person = await account(browser, async (created, { name }, page) => {
    const webId = await webIdElsewhere(page, created, name, [home, work]);
    for (const pod of ["home", "work"])
      await created.pod({ name: `${slug}-${pod}`, settings: { webId } });
    return { webId };
  });
  const context = await newContext(browser);
  const page = await context.newPage();
  const label = (storage: string) => storage.replace(/^https:\/\/|\/$/g, "");
  const pick = async (storage: string) => {
    await page.goto("/signin");
    const provider = page.getByRole("button", { name: /Test pods/ }).first();
    await expect(provider).toBeEnabled();
    await logIn(page, () => provider.click(), person);
    const question = page.getByRole("alertdialog", { name: "Choose where to keep your data" });
    await expect(question.getByRole("listitem")).toHaveCount(2);
    await question.getByRole("button", { name: label(storage), exact: true }).click();
    await page.waitForURL((url) => !/^\/(signin|auth)/.test(url.pathname));
  };
  await test.step("everything goes to the storage chosen", async () => {
    await pick(work);
    expect(await saveNote(page, "Minutes")).toContain(work);
  });
  await test.step("opening the suite again does not ask again", async () => {
    await findNote(page, "Minutes");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });
  await test.step("signing out lets them choose the other one", async () => {
    await page.goto("/home");
    await page.getByRole("button", { name: /^Account: / }).click();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.waitForURL(/\/(signin|welcome)/);
    await pick(home);
    expect(await saveNote(page, "Shopping")).toContain(home);
    await expect(page.getByText("Minutes")).toHaveCount(0);
  });
  await context.close();
});

test("a WebID kept away from the pod works with the pod it names", async ({ browser }) => {
  const person = await account(browser, async (created, { name, slug, storage }, page) => {
    const webId = await webIdElsewhere(page, created, name, [storage]);
    await created.pod({ name: slug, settings: { webId } });
    return { webId };
  });
  const context = await newContext(browser);
  const page = await context.newPage();
  await signIn(page, person);
  expect(await saveNote(page, "Away from home")).toContain(person.storage);
  await findNote(page, "Away from home");
  await context.close();
});

test("a pod whose profile does not name its storage is still found", async ({ browser }) => {
  const person = await account(browser, async (created, { name, slug }) => {
    await created.pod({ name: slug, settings: { name } });
    return undefined;
  });
  const context = await newContext(browser);
  const page = await context.newPage();
  await signIn(page, person);
  expect(await saveNote(page, "Found it")).toContain(person.storage);
  await findNote(page, "Found it");
  await context.close();
});

test("a WebID away from its pod that names no storage says what is missing", async ({
  browser,
}) => {
  const person = await account(browser, async (created, { name }, page) => ({
    webId: await webIdElsewhere(page, created, name, []),
  }));
  const context = await newContext(browser);
  const page = await context.newPage();
  await page.goto("/signin");
  const provider = page.getByRole("button", { name: /Test pods/ }).first();
  await expect(provider).toBeEnabled();
  await logIn(page, () => provider.click(), person);
  await expect(page.getByText(/This account doesn't say where its pod is/)).toBeVisible();
  await context.close();
});

test("a WebID with several identity providers signs in through any of them", async ({
  browser,
}) => {
  const person = await account(browser, async (created, { name, slug, storage }, page) => {
    const webId = await webIdElsewhere(
      page,
      created,
      name,
      [storage],
      ["https://other.test/", `${POD_ORIGIN}/`],
    );
    await created.pod({ name: slug, settings: { webId } });
    return { webId };
  });
  const context = await newContext(browser);
  const page = await context.newPage();
  await signIn(page, person);
  expect(await saveNote(page, "Two ways in")).toContain(person.storage);
  await context.close();
});

test("a profile that already has type indexes keeps them", async ({ browser }) => {
  let index = "";
  const person = await account(browser, async (created, { name, slug, storage }, page) => {
    index = `${storage}lists/mine.ttl`;
    const open = `${storage}lists/open.ttl`;
    const statements = (webId: string) =>
      `<${webId}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${index}>;
        <http://www.w3.org/ns/solid/terms#publicTypeIndex> <${open}>.`;
    const webId = await webIdElsewhere(page, created, name, [storage], undefined, statements);
    await created.pod({ name: slug, settings: { webId } });
    const typeIndex = (kind: string) =>
      `<> a <http://www.w3.org/ns/solid/terms#TypeIndex>, <http://www.w3.org/ns/solid/terms#${kind}Document>.`;
    await created.put(webId, { [index]: typeIndex("Unlisted"), [open]: typeIndex("Listed") });
    return { webId };
  });
  const context = await newContext(browser);
  const page = await context.newPage();
  await signIn(page, person);
  const written: string[] = [];
  page.on("request", (request) => {
    if (["PUT", "PATCH"].includes(request.method())) written.push(request.url());
  });
  await page.goto("/docs/new");
  await page.getByRole("textbox", { name: "Document title", exact: true }).fill("Trellis plan");
  await expect(page.getByText(/^Saved/).first()).toBeVisible();
  await settled(page);
  expect(written).toContain(index);
  expect(written.filter((url) => /typeIndex/i.test(url))).toEqual([]);
  await context.close();
});
