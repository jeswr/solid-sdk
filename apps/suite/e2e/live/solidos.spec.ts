// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// One pod, two separate sign-ins. Reopen in the other app so neither can pass on cached data.
import { NS } from "@jeswr/suite-vocab";
import { type Browser, test as base, type Page } from "@playwright/test";
import type { Quad } from "@rdfjs/types";
import { Agent } from "@solid/object";
import { DataFactory } from "n3";
import { isomorphic } from "rdf-isomorphic";
import {
  createPerson,
  expect,
  newContext,
  type Person,
  pageErrors,
  settled,
  signIn,
} from "./people";
import { openProfileInSolidOS, readTriples, signInToSolidOS } from "./solidos";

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
