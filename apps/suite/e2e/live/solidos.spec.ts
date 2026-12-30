// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// One pod, two separate sign-ins. Reopen in the other app so neither can pass on cached data.
import { Contact, parseAddressBook } from "@jeswr/solid-task-model/contacts";
import { Tracker } from "@jeswr/solid-task-model/tracker";
import { NS } from "@jeswr/suite-vocab";
import { type Browser, test as base, type Locator, type Page } from "@playwright/test";
import type { Quad } from "@rdfjs/types";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import {
  documentUrl,
  readGroupsIndex,
  readPeopleIndex,
} from "../../src/apps/contacts/lib/model/data";
import { decodeRef } from "../../src/lib/refs";
import {
  createPerson,
  expect,
  newContext,
  type Person,
  pageErrors,
  quickAdd,
  settled,
  signIn,
} from "./people";
import {
  findInSolidOS,
  makeInSolidOS,
  openInSolidOS,
  openProfileInSolidOS,
  readTriples,
  registerPrivately,
  signInToSolidOS,
} from "./solidos";

async function app({ browser }: { browser: Browser }, use: (page: Page) => Promise<void>) {
  const context = await newContext(browser);
  try {
    await use(await context.newPage());
  } finally {
    await context.close();
  }
}

const test = base.extend<{ person: Person; suite: Page; os: Page }>({
  person: async ({ browser }, use) => use(await createPerson(browser)),
  suite: app,
  os: app,
});
test.use({ trace: "off", screenshot: "off" });
test.beforeEach(async ({ os, person }) => {
  await signInToSolidOS(os, person);
});
test.afterEach(() => expect(pageErrors.splice(0)).toEqual([]));

const button = (inView: Page | Locator, name: string) =>
  inView.getByRole("button", { name, exact: true });
const box = (inView: Page | Locator, name: string) =>
  inView.getByRole("textbox", { name, exact: true });

// SolidOS links the label to the predicate. Some labels sit outside the accessibility tree.
const fieldFor = (pane: Locator, predicate: string) =>
  pane.locator(`.formFieldName:has(a[href="${predicate}"]) + .formFieldValue input`);

async function editField(os: Page, field: Locator, address: string, value: string) {
  await field.fill(value);
  const saved = os.waitForResponse(
    (r) => r.url() === documentUrl(address) && r.request().method() === "PATCH",
  );
  await field.press("Tab");
  expect((await saved).ok()).toBe(true);
}

/** A plain fetch from the other origin has no session. Check inherited access too. */
async function stillPrivate(os: Page, urls: string[]) {
  const answers = await os.evaluate(
    async (urls) =>
      Promise.all(
        urls.map(async (url) => {
          const response = await fetch(url, {
            credentials: "omit",
            cache: "no-store",
            redirect: "error",
            headers: { accept: "text/turtle" },
          });
          return { url, status: response.status };
        }),
      ),
    urls,
  );
  for (const { url, status } of answers)
    expect([401, 403], `Anonymous read of ${url}`).toContain(status);
}

async function privateLink(os: Page, kind: string) {
  const links = await findInSolidOS(os, kind);
  const [link] = links;
  if (!link) throw new Error(`SolidOS found no registration for ${kind}`);
  expect(links.filter((link) => link.scope !== "private")).toEqual([]);
  await stillPrivate(os, [link.index]);
  return link;
}

/** Allow additions and the particular edit being made. Blank node labels are local to a parse. */
async function preserve(os: Page, urls: string[], editing?: { subject: string; fields: string[] }) {
  const saved = await Promise.all(
    urls.map(async (url) => {
      const before = await readTriples(os, url);
      return { url, before };
    }),
  );
  return async () => {
    for (const { url, before } of saved) {
      const after = await readTriples(os, url);
      const blank = (q: Quad) =>
        q.subject.termType === "BlankNode" || q.object.termType === "BlankNode";
      const missing = [...before].filter(
        (q) =>
          !blank(q) &&
          !after.has(q) &&
          !(q.subject.value === editing?.subject && editing.fields.includes(q.predicate.value)),
      );
      expect(
        missing.map((q) => q.predicate.value),
        `Lost statements in ${url}`,
      ).toEqual([]);
      expect(
        isomorphic([...before].filter(blank), [...after].filter(blank)),
        `Blank nodes in ${url}`,
      ).toBe(true);
    }
  };
}

test("A name edited in SolidOS appears in the Suite and can be changed there", async ({
  os,
  person,
  suite,
}) => {
  const { webId } = person;
  await openProfileInSolidOS(os, webId);
  const heading = os.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(person.name);
  const check = await preserve(os, [webId], { subject: webId, fields: [`${NS.VCARD}fn`] });
  await os.getByRole("button", { name: "Edit", exact: true }).click();
  const editor = os.getByRole("dialog", { name: "Edit Heading" });
  await editor.getByRole("textbox", { name: "Full Name" }).fill("Robin Grove");
  await editor.getByRole("button", { name: "Save Changes" }).click();
  await expect(editor).toBeHidden();
  const profile = async () => new Agent(webId, await readTriples(os, webId), DataFactory);
  await expect.poll(async () => (await profile()).vcardFn).toBe("Robin Grove");
  await check();

  await signIn(suite, person);
  await suite.goto("/onboarding");
  await suite.getByRole("button", { name: "Next", exact: true }).click();
  const name = suite.getByRole("textbox", { name: "Your name", exact: true });
  await expect(name).toHaveValue("Robin Grove");
  const checkAgain = await preserve(os, [webId], {
    subject: webId,
    fields: [`${NS.VCARD}fn`, `${NS.FOAF}name`],
  });
  await name.fill("Robin Birch");
  await name.press("Tab");
  await expect(suite.getByRole("status").filter({ hasText: "Name saved" })).toBeVisible();
  await settled(suite);
  await checkAgain();
  await openProfileInSolidOS(os, webId);
  await expect(heading).toHaveText("Robin Birch");
  const saved = await profile();
  expect([saved.vcardFn, saved.foafName]).toEqual(["Robin Birch", "Robin Birch"]);
});

const details = (suite: Page) =>
  suite.getByRole("region", { name: "Contact details", exact: true });

/** Follow both indexes and keep the group, membership and card as well as the book. */
async function savedBook(os: Page, name: string) {
  const { address, index } = await privateLink(os, `${NS.VCARD}AddressBook`);
  const book = parseAddressBook(documentUrl(address), await readTriples(os, address));
  if (!book?.nameEmailIndex || !book.groupIndex) throw new Error("Address book has no indexes");
  const people = readPeopleIndex(address, await readTriples(os, book.nameEmailIndex));
  const groups = readGroupsIndex(address, await readTriples(os, book.groupIndex));
  const card = people.find((person) => person.name === name)?.id;
  if (!card || !groups[0]) throw new Error(`Expected ${name} and a group in the book`);
  const urls = [index, address, book.nameEmailIndex, book.groupIndex, card, groups[0].id];
  await stillPrivate(os, urls);
  const check = await preserve(os, urls);
  return {
    address,
    card,
    check: async () => {
      await check();
      await stillPrivate(os, urls);
      expect(new Contact(card, await readTriples(os, card), DataFactory).organization).toBe(
        "Garden Club",
      );
    },
  };
}

async function organisation(os: Page, address: string, name: string) {
  const pane = await openInSolidOS(os, address);
  const people = pane.getByRole("list", { name: "People list" });
  const person = people.getByRole("listitem", { name });
  await expect(person, `SolidOS lists ${name} in the registered book`).toBeVisible();
  await person.click();
  return fieldFor(pane, `${NS.VCARD}organization-name`);
}

async function makeSuiteBook(suite: Page, person: Person) {
  await signIn(suite, person);
  await suite.goto("/contacts");
  await expect(suite.getByRole("heading", { name: "No contacts yet" })).toBeVisible();
  await suite.getByRole("link", { name: "New contact", exact: true }).first().click();
  await box(suite, "Full name").fill("Hazel Fenn");
  await box(suite, "Email 1").fill("hazel@example.org");
  await box(suite, "New label").fill("Allotment");
  await box(suite, "New label").press("Enter");
  await button(suite, "Save contact").click();
  const card = details(suite);
  await expect(card.getByRole("heading", { name: "Hazel Fenn" })).toBeVisible();
  await settled(suite);
  return card;
}

test("A Suite contact can be edited in SolidOS without losing the email or label", async ({
  os,
  suite,
  person,
}) => {
  const card = await makeSuiteBook(suite, person);
  const book = await savedBook(os, "Hazel Fenn");
  const field = await organisation(os, book.address, "Hazel Fenn");
  await editField(os, field, book.card, "Garden Club");
  await book.check();
  await suite.reload();
  await expect(card).toContainText("Garden Club");
  await expect(card).toContainText("hazel@example.org");
  await expect(card).toContainText("Allotment");
});

async function addInSolidOS(os: Page, pane: Locator) {
  await button(pane, "New Contact").click();
  await os.getByRole("combobox", { name: "Contact type" }).click();
  await os.getByRole("option", { name: "Person" }).click();
  await box(os, "Individual name").fill("Rowan Lake");
  await button(os, "Add Contact").click();
  await expect(pane.getByRole("listitem", { name: "Rowan Lake" })).toBeVisible();
}

async function editInContacts(os: Page, suite: Page, address: string) {
  const book = await savedBook(os, "Rowan Lake");
  expect(book.address).toBe(address);
  await suite.goto("/contacts");
  const row = suite.getByRole("row", { name: "Rowan Lake", exact: true });
  await expect(row, "Contacts lists the person saved in SolidOS").toBeVisible();
  await row.getByText("Rowan Lake", { exact: true }).click();
  await details(suite).getByRole("link", { name: "Edit", exact: true }).click();
  await box(suite, "Organisation").fill("Garden Club");
  await button(suite, "Save contact").click();
  await expect(details(suite)).toContainText("Garden Club");
  await settled(suite);
  await book.check();
  await expect(await organisation(os, address, "Rowan Lake")).toHaveValue("Garden Club");
}

test("An address book made in SolidOS can be found and edited in Contacts", async ({
  os,
  suite,
  person,
}) => {
  const { address, pane } = await makeInSolidOS(os, person.storage, "Address Book", "Neighbours");
  await button(pane, "New Group").click();
  await box(os, "Group name").fill("Street");
  await button(os, "Create Group").click();
  await expect(button(pane, "Street")).toBeVisible();
  await addInSolidOS(os, pane);
  await button(pane, "More actions").click();
  await os.getByRole("menuitem", { name: "Sharing" }).click();
  await registerPrivately(os);
  await signIn(suite, person);
  await editInContacts(os, suite, address);
});

test("A SolidOS contact in a Suite book can be edited in Contacts", async ({
  os,
  suite,
  person,
}) => {
  await makeSuiteBook(suite, person);
  const { address } = await privateLink(os, `${NS.VCARD}AddressBook`);
  const pane = await openInSolidOS(os, address);
  await expect(button(pane, "Allotment")).toBeVisible();
  await addInSolidOS(os, pane);
  await editInContacts(os, suite, address);
});

const trackerClass = `${NS.WF}Tracker`;
const task = (suite: Page, name: string) =>
  suite.getByRole("main").getByRole("link", { name, exact: true });

async function href(link: Locator) {
  const url = await link.getAttribute("href");
  if (!url) throw new Error("Expected a link to the saved item");
  return url;
}

/** Both a tracker in the index and a project in a registered folder are discoverable. */
async function listedProject(os: Page, location: string) {
  if (!location.endsWith("/")) return location;
  const folder = await openInSolidOS(os, location);
  await folder.getByRole("option", { name: "orchard.ttl", exact: true }).dblclick();
  return href(folder.getByRole("link", { name: "Orchard", exact: true }));
}

/** Check the link out to the state store and the links back from the task. */
async function listedTask(os: Page, address: string, index: string, title: string) {
  const pane = await openInSolidOS(os, address);
  const link = pane.getByRole("link", { name: title, exact: true });
  await expect(link, "The SolidOS tracker table lists the saved task").toBeVisible();
  const id = await href(link);
  const tracker = new Tracker(address, await readTriples(os, address), DataFactory);
  const store = tracker.stateStore;
  if (!store) throw new Error("The tracker has no state store");
  expect(store.endsWith("/") ? new URL("./", id).href : documentUrl(id)).toBe(store);
  const urls = [index, address, id];
  await stillPrivate(os, urls);
  const check = await preserve(os, urls, {
    subject: id,
    fields: [`${NS.DC}title`, `${NS.DCT}title`, `${NS.DCT}modified`],
  });
  return {
    id,
    pane,
    link,
    check: async () => {
      await check();
      await stillPrivate(os, urls);
    },
  };
}

test("A task in a Suite project can be renamed in SolidOS and reopened in Tasks", async ({
  os,
  suite,
  person,
}) => {
  await signIn(suite, person);
  await suite.goto("/tasks/inbox");
  await expect(suite.getByText("Your Inbox is empty")).toBeVisible({ timeout: 60_000 });
  await button(suite, "New project").click();
  const project = suite.getByLabel("New project name", { exact: true });
  await project.fill("Orchard");
  await project.press("Enter");
  await expect(suite.getByRole("heading", { level: 1, name: "Orchard" })).toBeVisible();
  await quickAdd(suite);
  const input = box(suite, "Task title");
  await input.fill("Pick apples");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await input.press("Escape");
  const ref = new URL(await href(task(suite, "Pick apples")), suite.url()).searchParams.get("task");
  if (!ref) throw new Error("Expected a saved task link");
  await settled(suite);

  const { address, index } = await privateLink(os, trackerClass);
  const tracker = await listedProject(os, address);
  const issue = await listedTask(os, tracker, index, "Pick apples");
  expect(documentUrl(issue.id)).toBe(documentUrl(decodeRef(ref)));
  await issue.link.click();
  const title = fieldFor(issue.pane, `${NS.DC}title`);
  await expect(title).toHaveValue("Pick apples");
  await editField(os, title, issue.id, "Pick pears");
  await issue.check();
  await suite.reload();
  await expect(task(suite, "Pick pears")).toBeVisible();
});

test("A tracker and task made in SolidOS can be found and edited in Tasks", async ({
  os,
  suite,
  person,
}) => {
  const { address, pane } = await makeInSolidOS(os, person.storage, "Tracker", "Nursery");
  await button(pane, "Settings").click();
  await editField(os, fieldFor(pane, `${NS.DCT}title`), address, "Nursery");
  await registerPrivately(os);
  await button(pane, "New task").click();
  const input = pane.locator(".trackerNewIssueTitleField");
  await input.fill("Plant herbs");
  await input.press("Enter");
  await expect(fieldFor(pane, `${NS.DC}title`)).toHaveValue("Plant herbs");
  const registered = await privateLink(os, trackerClass);
  expect(registered.address).toBe(address);
  const issue = await listedTask(os, address, registered.index, "Plant herbs");

  await signIn(suite, person);
  await suite.goto("/tasks/inbox");
  const project = suite.getByRole("link", { name: /^Nursery\b/ });
  await expect(project, "Tasks lists the privately registered tracker").toBeVisible({
    timeout: 60_000,
  });
  await project.click();
  await task(suite, "Plant herbs").click();
  const title = box(suite.locator(".tsk-detail"), "Task title");
  await expect(title).toHaveValue("Plant herbs");
  await title.fill("Plant mint");
  await title.press("Enter");
  await expect(task(suite, "Plant mint")).toBeVisible();
  await settled(suite);
  await issue.check();
  const reopened = await openInSolidOS(os, address);
  await expect(reopened.getByRole("link", { name: "Plant mint", exact: true })).toHaveAttribute(
    "href",
    issue.id,
  );
});
