// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import type { Locator, Page } from "@playwright/test";
import { POD_ORIGIN, SOLIDOS_ORIGIN } from "./origins";
import { completeLogIn, expect, type Person } from "./people";

const browse = `${SOLIDOS_ORIGIN}/browse.html`;

// mashlib/src/globals.ts exposes solid-logic's public session. Never copy credentials out.
type NamedNode = { uri: string };
type Instance = { instance: NamedNode; scope: { label: string; index: NamedNode } };
type SolidOSWindow = typeof window & {
  panes: { runDataBrowser: (uri: string) => void };
  SolidLogic: {
    store: { sym: (uri: string) => NamedNode };
    authSession: { info: { webId: string }; authFetch: typeof fetch };
    solidLogicSingleton: {
      typeIndex: {
        getScopedAppInstances: (kind: NamedNode, user: NamedNode) => Promise<Instance[]>;
      };
    };
  };
};

/** Start with a fresh context so the server asks who is signing in. */
export async function signInToSolidOS(page: Page, person: Person) {
  // Some panes reference icons on the public web. Keep this browser on the live stack.
  await page.route(
    (url) => url.origin !== POD_ORIGIN && url.origin !== SOLIDOS_ORIGIN,
    (route) => route.abort(),
  );
  const response = await page.goto(browse, { timeout: 45_000 });
  expect(response?.status(), "Could not load mashlib").toBe(200);
  // browse.html's fixed address bar can overlap the account button during layout.
  const login = page.getByRole("button", { name: "Log In", exact: true });
  await expect(login).toBeVisible();
  await login.press("Enter");
  await page.getByRole("combobox", { name: "Solid Identity Provider" }).fill(`${POD_ORIGIN}/`);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL((url) => url.origin === POD_ORIGIN);
  await completeLogIn(page, person);
  await page.locator("solid-ui-account solid-ui-avatar").waitFor();
  expect(
    await page.evaluate(() => (window as SolidOSWindow).SolidLogic.authSession.info.webId),
  ).toBe(person.webId);
}

/** The explorer exists before it has fetched the subject and chosen its pane. */
export async function waitForPane(explorer: Locator, address: string) {
  await expect(explorer).toHaveJSProperty("subjectUri", address);
  const pane = explorer.locator(":scope > .paneDiv");
  await expect(pane).toBeVisible();
  await expect(pane).not.toHaveClass(/exceptionPane/);
  return pane;
}

/** A fresh page drops rdflib's in-memory copy after a save in the other app. */
export async function openInSolidOS(page: Page, address: string) {
  await page.goto(`${browse}?uri=${encodeURIComponent(address)}`);
  await page.locator("solid-ui-account solid-ui-avatar").waitFor();
  return waitForPane(page.locator("#OutlineView .paneView"), address);
}

/** The name editor lives in the main browser's Profile heading, outside the profile pane. */
export async function openProfileInSolidOS(page: Page, webId: string) {
  await page.goto(browse);
  await page.locator("solid-ui-account solid-ui-avatar").waitFor();
  // Use mashlib's entry point with a WebID. databrowser.html defaults to previewing itself.
  await page.evaluate((id) => (window as SolidOSWindow).panes.runDataBrowser(id), webId);
  await page.locator("solid-panes-header solid-ui-avatar").click();
  await page.getByRole("menuitem", { name: "Profile", exact: true }).click();
  await waitForPane(page.locator("#OutlineView .paneView"), webId);
}

/** Use folder-pane's Add menu. These three panes each create a folder with an index. */
export async function makeInSolidOS(
  page: Page,
  folder: string,
  kind: "Address Book" | "Tracker" | "Long Chat",
  name: string,
) {
  const root = await openInSolidOS(page, folder);
  await root.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: `New ${kind}`, exact: true }).click();
  await page.getByRole("textbox", { name: `${kind} name`, exact: true }).fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const address = new URL(`${encodeURIComponent(name)}/index.ttl#this`, folder).href;
  const pane = await waitForPane(
    root.locator("folder-pane-view solid-ui-file-explorer-provider"),
    address,
  );
  return { address, pane };
}

/** The panes offer this control in Sharing or Settings. Never select the public row. */
export async function registerPrivately(page: Page) {
  // In a Long Chat this table is itself inside another row with the same leading text.
  const row = (name: RegExp) =>
    page
      .getByRole("row", { name })
      .filter({ hasNot: page.getByRole("row") })
      .getByRole("button");
  const link = row(/^private link to this/);
  await expect(link).toHaveText("");
  await link.click();
  await expect(link).toHaveText("✓");
  await expect(row(/^public link to this/)).toHaveText("");
}

/** Ask SolidOS to follow the WebID, preferences and indexes, as its own panes do. */
export function findInSolidOS(page: Page, classIri: string) {
  return page.evaluate(async (iri) => {
    const { SolidLogic } = window as SolidOSWindow;
    const { typeIndex } = SolidLogic.solidLogicSingleton;
    const user = SolidLogic.store.sym(SolidLogic.authSession.info.webId);
    const found = await typeIndex.getScopedAppInstances(SolidLogic.store.sym(iri), user);
    return found.map(({ instance, scope }) => ({
      address: instance.uri,
      scope: scope.label,
      index: scope.index.uri,
    }));
  }, classIri);
}

/** Read what reached the pod, independently of the page's cache and its optimistic changes. */
export async function readTriples(page: Page, address: string) {
  const document = new URL(address);
  document.hash = "";
  expect(document.origin).toBe(POD_ORIGIN);
  const { body, type } = await page.evaluate(async (url) => {
    const response = await (window as SolidOSWindow).SolidLogic.authSession.authFetch(url, {
      headers: { accept: "text/turtle" },
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) throw new Error(`GET ${url} returned ${response.status}`);
    return { body: await response.text(), type: response.headers.get("content-type") };
  }, document.href);
  return parseRdf(body, type, { baseIRI: document.href });
}
