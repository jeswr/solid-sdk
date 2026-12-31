// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// One pod, two separate sign-ins. Reopen in the other app so neither can pass on cached data.
import { Contact, ContactGroup, parseAddressBook } from "@jeswr/solid-task-model/contacts";
import { NS } from "@jeswr/suite-vocab";
import { type Browser, test as base, type Locator, type Page } from "@playwright/test";
import type { Quad } from "@rdfjs/types";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import { readMessages } from "../../src/apps/chat/lib/model/messages";
import { readRoom } from "../../src/apps/chat/lib/model/rooms";
import {
  documentUrl,
  readGroupsIndex,
  readPeopleIndex,
} from "../../src/apps/contacts/lib/model/data";
import { TypeRegistration } from "../../src/apps/contacts/lib/model/discovery";
import { TaskItem, taskDetails } from "../../src/apps/tasks/lib/model/task";
import { TaskTracker } from "../../src/apps/tasks/lib/model/tracker";
import { decodeRef, encodeRef } from "../../src/lib/refs";
import {
  createPerson,
  expect,
  newContext,
  type Person,
  pageErrors,
  quickAdd,
  sendMessage,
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
  const [saved] = await Promise.all([
    os.waitForResponse((r) => r.url() === documentUrl(address) && r.request().method() === "PATCH"),
    field.press("Tab"),
  ]);
  expect(saved.ok()).toBe(true);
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
  // The pane's tick comes from its store. Check the saved link independently, typed or not.
  const graph = await readTriples(os, link.index);
  const saved = [...graph].some(({ subject }) => {
    const entry = new TypeRegistration(subject, graph, DataFactory);
    return entry.classes.has(kind) && [entry.instance, entry.container].includes(link.address);
  });
  expect(saved, `The private index links to ${link.address}`).toBe(true);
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
      if (url.endsWith(".acl")) {
        expect(isomorphic([...before], [...after]), `Access rules changed in ${url}`).toBe(true);
        continue;
      }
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
  const urls = [webId, `${documentUrl(webId)}.acl`, `${person.storage}.acl`];
  const check = await preserve(os, urls, { subject: webId, fields: [`${NS.VCARD}fn`] });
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
  const checkAgain = await preserve(os, urls, {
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
  const group = new ContactGroup(groups[0].id, await readTriples(os, groups[0].id), DataFactory);
  expect(group.members).toContain(card);
  const urls = [index, address, book.nameEmailIndex, book.groupIndex, card, group.id];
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
  const tracker = new TaskTracker(address, await readTriples(os, address), DataFactory);
  const store = tracker.stateStore;
  if (!store) throw new Error("The tracker has no state store");
  expect(store.endsWith("/") ? new URL("./", id).href : documentUrl(id)).toBe(store);
  const saved = async () => new TaskItem(id, await readTriples(os, id), DataFactory);
  const item = await saved();
  expect(item.project).toBe(address);
  expect(item.title).toBe(title);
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
    check: async (renamed: string) => {
      await check();
      expect((await saved()).title).toBe(renamed);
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
  const url = decodeRef(ref);
  await stillPrivate(os, [tracker, url]);
  expect(taskDetails(url, await readTriples(os, url))).toMatchObject({
    title: "Pick apples",
    project: tracker,
  });
  const issue = await listedTask(os, tracker, index, "Pick apples");
  expect(documentUrl(issue.id)).toBe(documentUrl(url));
  await issue.link.click();
  const title = fieldFor(issue.pane, `${NS.DC}title`);
  await expect(title).toHaveValue("Pick apples");
  await editField(os, title, issue.id, "Pick pears");
  await issue.check("Pick pears");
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
  await expect(button(suite, "New project")).toBeEnabled({ timeout: 60_000 });
  const project = suite.getByRole("link", { name: /^Nursery\b/ });
  await expect(project, "Tasks lists the privately registered tracker").toBeVisible();
  await project.click();
  await task(suite, "Plant herbs").click();
  const title = box(suite.locator(".tsk-detail"), "Task title");
  await expect(title).toHaveValue("Plant herbs");
  await title.fill("Plant mint");
  await title.press("Enter");
  await expect(task(suite, "Plant mint")).toBeVisible();
  await settled(suite);
  await issue.check("Plant mint");
  const reopened = await openInSolidOS(os, address);
  await expect(reopened.getByRole("link", { name: "Plant mint", exact: true })).toHaveAttribute(
    "href",
    issue.id,
  );
});

const roomClass = `${NS.MEETING}LongChat`;
const log = (suite: Page) => suite.getByRole("log", { name: "Messages" });

/** Wait for the write, including the first post when SolidOS sets up message signing. */
async function post(page: Page, send: () => Promise<void>) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        ["PUT", "PATCH"].includes(r.request().method()) &&
        /\/\d{4}\/\d{2}\/\d{2}(?:\/chat)?\.ttl$/.test(r.url()),
      { timeout: 60_000 },
    ),
    send(),
  ]);
  expect(response.ok(), `Saving the message in ${response.url()}`).toBe(true);
  return response.url();
}

async function sayInChat(suite: Page, message: string) {
  const composer = suite.getByRole("textbox", { name: /^Message/ });
  await expect(composer, "The owner can reply in Chat").toBeEditable();
  await composer.fill(message);
  const day = await post(suite, () => sendMessage(suite, composer));
  await expect(log(suite)).toContainText(message);
  await expect(suite.getByText(/^Sending/)).toHaveCount(0);
  await settled(suite);
  return day;
}

async function sayInSolidOS(pane: Locator, message: string) {
  await pane.getByRole("textbox").fill(message);
  await post(pane.page(), () => button(pane, "Send").click());
  await expect(pane.getByText(message, { exact: true })).toBeVisible();
}

async function editInSolidOS(pane: Locator, before: string, after: string) {
  await expect(pane.getByText(before, { exact: true })).toBeVisible();
  await button(pane, "...").click();
  await button(pane, "edit").click();
  const field = pane.getByRole("textbox").first();
  await expect(field).toHaveValue(before);
  await field.fill(after);
  const actions = pane.getByRole("cell", { name: "Send Cancel", exact: true });
  await post(pane.page(), () => button(actions, "Send").click());
  await expect(pane.getByText(after, { exact: true })).toBeVisible();
}

test("A Suite room and message can be found and answered in SolidOS", async ({
  os,
  suite,
  person,
}) => {
  await signIn(suite, person);
  await suite.goto("/chat/new");
  await suite.getByRole("button", { name: /^Make it a room/ }).click();
  await box(suite, "Room name").fill("Allotment");
  await button(suite, "Create room").click();
  await suite.waitForURL(/\/chat\/r\//, { timeout: 60_000 });
  const day = await sayInChat(suite, "Shall we plant tulips?");
  await stillPrivate(os, [day]);
  expect(readMessages(await readTriples(os, day))).toMatchObject([
    { content: "Shall we plant tulips?", author: person.webId },
  ]);
  const { address, index } = await privateLink(os, roomClass);
  const urls = [index, address, day];
  await stillPrivate(os, urls);
  const check = await preserve(os, urls);
  const pane = await openInSolidOS(os, address);
  await editInSolidOS(pane, "Shall we plant tulips?", "Shall we plant mint?");
  await sayInSolidOS(pane, "Yes, by the gate");
  await check();
  await stillPrivate(os, urls);
  await suite.reload();
  await expect(log(suite)).toContainText("Shall we plant mint?");
  await expect(log(suite)).not.toContainText("Shall we plant tulips?");
  await expect(log(suite)).toContainText("Yes, by the gate");
});

async function makeChat(os: Page, person: Person) {
  const { address, pane } = await makeInSolidOS(os, person.storage, "Long Chat", "Tea");
  await sayInSolidOS(pane, "Tea at six");
  const message = await href(pane.locator('a[href*="chat.ttl#"]'));
  await button(pane, "Setting ...").click();
  await registerPrivately(os);
  const registered = await privateLink(os, roomClass);
  expect(registered.address).toBe(address);
  const room = new URL("./", address).href;
  expect(readRoom(room, await readTriples(os, address))).toMatchObject({
    id: address,
    name: "Chat channel",
  });
  expect(readMessages(await readTriples(os, message), { solidOs: true })).toMatchObject([
    { id: message, author: person.webId, content: "Tea at six" },
  ]);
  const check = await preserve(os, [
    registered.index,
    address,
    message,
    `${room}.acl`,
    `${documentUrl(address)}.acl`,
  ]);

  return {
    address,
    message,
    route: `/chat/r/${encodeRef(room)}`,
    check: async () => {
      await check();
      await stillPrivate(os, [registered.index]);
    },
  };
}

test("Chat opens a SolidOS room link and shows an edit without losing the original", async ({
  os,
  suite,
  person,
}) => {
  const chat = await makeChat(os, person);
  const pane = await openInSolidOS(os, chat.address);
  await editInSolidOS(pane, "Tea at six", "Tea at five");
  await chat.check();
  expect(readMessages(await readTriples(os, chat.message), { solidOs: true })).toMatchObject([
    { id: chat.message, author: person.webId, content: "Tea at five" },
  ]);
  const keepEdit = await preserve(os, [chat.message]);
  await signIn(suite, person);
  await suite.goto(chat.route);
  await expect(log(suite)).toContainText("Tea at five");
  await expect(log(suite)).not.toContainText("Tea at six");
  await expect(log(suite)).toContainText("edited");
  await settled(suite);
  await keepEdit();
  await chat.check();
});

test("A Long Chat made in SolidOS appears in Chat and accepts edits and replies", async ({
  os,
  suite,
  person,
}) => {
  const chat = await makeChat(os, person);
  await signIn(suite, person);
  await suite.goto("/chat");
  const listed = suite.getByRole("link", { name: /Chat channel/ });
  await expect(listed, "Chat lists the privately registered room").toHaveAttribute(
    "href",
    chat.route,
  );
  await listed.click();
  await expect(log(suite)).toContainText("Tea at six");
  const add = button(suite, "Add to my chats");
  if (await add.isVisible()) await add.click();
  const article = log(suite).getByRole("article").filter({ hasText: "Tea at six" });
  await article.hover();
  await button(article, "Message actions").click();
  await suite.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const editor = box(suite, "Edit message");
  await editor.fill("Tea at four");
  await editor.press("Enter");
  await expect(log(suite)).toContainText("Tea at four");
  await sayInChat(suite, "I'll bring biscuits");
  await chat.check();
  const reopened = await openInSolidOS(os, chat.address);
  await expect(reopened.getByText("Tea at four", { exact: true })).toBeVisible();
  await expect(reopened.getByText("Tea at six", { exact: true })).not.toBeVisible();
  await expect(reopened.getByText("I'll bring biscuits", { exact: true })).toBeVisible();
});
