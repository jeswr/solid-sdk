// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// Somebody leaves Inrupt PodSpaces and takes their pod to solidcommunity.net. Everything goes
// through the screens as they would do it, against stand-ins for both services under their real
// names (podspaces.ts, solidcommunity.ts). What arrived is checked from outside the app, as the
// owner, a friend, somebody else with an account, and somebody with none.
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  type Browser,
  type BrowserContext,
  chromium,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { DataFactory } from "n3";
import { communityPerson, type Person, podSpacesPerson } from "./people.js";
import { ID_ORIGIN, LOGIN_ORIGIN, PodSpaces, STORAGE_ORIGIN } from "./podspaces.js";
import { solidCommunity } from "./solidcommunity.js";
import { APP_ORIGIN, type Stack, startStack } from "./stack.js";

const POD_LIMIT = 24 * 1024 * 1024;
const SOLID = "http://www.w3.org/ns/solid/terms#";
const service = new PodSpaces();
let stack: Stack;
let browser: Browser;
let context: BrowserContext;
let friend: Person;
let other: Person;
const stranger: Person["fetch"] = (...request) => stack.fetch(...request);

test.beforeAll(async () => {
  test.setTimeout(240_000);
  stack = await startStack([
    { origin: ID_ORIGIN, listener: service.idHost },
    { origin: STORAGE_ORIGIN, listener: service.storageHost },
    { origin: LOGIN_ORIGIN, css: "@css:config/file.json" },
    solidCommunity(POD_LIMIT),
  ]);
  service.fetch = stack.fetch;
  friend = await podSpacesPerson(service, "bob", ["alice", "erin", "fran"]);
  other = await podSpacesPerson(service, "carol", ["alice", "erin", "fran"]);
  browser = await chromium.launch({
    executablePath: process.env.SUITE_E2E_CHROMIUM,
    args: stack.browserArgs,
  });
});
test.beforeEach(async () => {
  // This run's own certificate is self-signed.
  context = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: APP_ORIGIN });
});
test.afterEach(() => context.close());
test.afterAll(async () => {
  await browser?.close();
  await stack?.stop();
});

/** Keeps a picture of this step as a wide and as a narrow screen show it. */
async function picture(page: Page, name: string) {
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over, `${name} is wider than a ${width} pixel screen`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `e2e/screens/leave-${name}-${width}.png`, fullPage: true });
  }
}

/** Picks the service in this side's card, then completes that service's own login and consent. */
async function signIn(page: Page, side: "source" | "target", provider: RegExp, person: Person) {
  const card = page.getByRole("region", {
    name: side === "source" ? "Your old pod" : "Your new pod",
  });
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    card.getByRole("button", { name: provider }).click(),
  ]);
  await popup.locator("#email").fill(person.login.email);
  await popup.locator("#password").fill(person.login.password);
  await popup.getByRole("button", { name: "Log in", exact: true }).click();
  // The consent page ignores clicks until its script has listed the WebID.
  await popup.getByRole("radio").first().waitFor();
  await Promise.all([
    popup.waitForEvent("close"),
    popup.getByRole("button", { name: "Authorize", exact: true }).click(),
  ]);
  await expect(card.getByText("Connected", { exact: true })).toBeVisible();
}

async function connect(page: Page, name: string, old: Person, next: Person) {
  await page.goto("/");
  await expect(page.getByRole("button", { name: /PodSpaces/ })).toBeVisible();
  await picture(page, `${name}-1-start`);
  await signIn(page, "source", /PodSpaces/, old);
  await picture(page, `${name}-2-old-pod`);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await signIn(page, "target", /solidcommunity\.net/, next);
  await picture(page, `${name}-3-both-pods`);
  await page.getByRole("button", { name: /^Continue/ }).click();
  await picture(page, `${name}-4-options`);
}

/** Signs in to both services and asks for a plan. */
async function plan(page: Page, name: string, old: Person, next: Person) {
  await connect(page, name, old, next);
  await page.getByRole("button", { name: /^Make the plan/ }).click();
  await expect(page.getByRole("button", { name: /^Start / })).toBeVisible({
    timeout: 60_000,
  });
  await picture(page, `${name}-5-questions`);
  // A plan that could not be made has nothing to choose but to stop. Say why.
  const stopped = page.getByRole("region", { name: "A file that can’t be read" });
  if (await stopped.isVisible()) {
    await stopped.getByText("Details", { exact: true }).click();
    throw new Error(await stopped.getByRole("listitem").first().innerText());
  }
}

/** Takes every suggestion that is left, as most people would, and starts. */
async function start(page: Page, name: string, suggested = true) {
  if (!suggested) await page.getByRole("radio", { name: /^Leave them as they are/ }).check();
  else {
    const all = page.getByRole("button", { name: "Use all suggestions" });
    await all.click();
    await expect(all).toBeHidden();
  }
  await page.getByRole("checkbox", { name: /I have checked/ }).check();
  await picture(page, `${name}-6-answered`);
  await page.getByRole("button", { name: /^Start / }).click();
}

const status = async (who: Person["fetch"], url: string, init?: RequestInit) =>
  (await who(url, init)).status;

test("a closed tab resumes the public and one-person folders after a lost connection", async () => {
  test.setTimeout(300_000);
  const me = await podSpacesPerson(service, "fran", []);
  const mine = await communityPerson(stack.fetch, "fran");
  const oldPod = await service.createPod(me.webId);
  const folders = ["everyone/", "friend/"];
  const excluded = "keep-here.txt";
  await service.seed(oldPod + excluded, "stay here", "text/plain", { owner: me.webId });
  for (const folder of folders) {
    await service.seed(oldPod + folder, "", "text/turtle", {
      rules: folder === "everyone/" ? "public-reads" : "friend-reads",
      friend: friend.webId,
      owner: me.webId,
      members: true,
    });
    await service.seed(`${oldPod}${folder}note.txt`, `For ${folder}`, "text/plain");
  }
  const before = service.snapshot(oldPod);
  const page = await context.newPage();
  await plan(page, "again", me, mine);
  await page.getByText("Choose what to move", { exact: true }).click();
  await page.getByRole("checkbox", { name: excluded }).uncheck();
  await expect(page.getByText(/Staying behind: keep-here/)).toBeVisible();
  let lost = 0;
  let throttled = false;
  let uploads = 0;
  const gate = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  // Only Chromium may forward a request here. Its host rules point at this test's HTTPS proxy.
  await page.route(`${oldPod}**`, async (route) => {
    const request = route.request();
    if (request.method() === "GET" && request.url().endsWith("note.txt")) {
      if (lost < 3) {
        lost++;
        return route.abort("connectionreset");
      }
      if (!throttled) {
        throttled = true;
        return route.fulfill({
          status: 429,
          headers: {
            "access-control-allow-origin": APP_ORIGIN,
            "access-control-expose-headers": "Retry-After",
            "retry-after": "1",
          },
        });
      }
    }
    if (uploads === 2 && request.method() === "GET" && request.url().endsWith("?ext=acr")) {
      ready.resolve();
      await gate.promise;
    }
    return route.continue();
  });
  page.on("response", (response) => {
    const request = response.request();
    if (
      response.ok() &&
      request.url().startsWith(mine.pod) &&
      request.url().endsWith("note.txt") &&
      request.method() === "PUT" &&
      request.headers()["if-match"]
    )
      uploads++;
  });
  await start(page, "lost");
  await expect(page.getByRole("heading", { name: "The move is paused" })).toBeVisible();
  await expect(page.getByText(/The connection was lost/)).toBeVisible();
  expect(lost).toBe(3);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start the move" })).toBeVisible();
  await expect(page.getByText(/Staying behind: keep-here/)).toBeVisible();
  await start(page, "again");
  // Hold the first recheck before any grant. Even a second tab with the right accounts
  // cannot acquire the destination lock while this tab is running.
  const second = await context.newPage();
  try {
    await ready.promise;
    expect(throttled).toBe(true);
    await second.goto("/");
    const saved = second.getByRole("region", { name: "Saved move" });
    await saved.getByRole("button", { name: "Continue" }).click();
    await expect(second.getByText(/Another tab is moving files/)).toBeVisible();
    await page.getByRole("button", { name: "Stop the move" }).click();
  } finally {
    gate.resolve();
  }
  await expect(page.getByRole("heading", { name: "You stopped the move" })).toBeVisible();
  expect(uploads).toBe(2);
  await page.close();
  await second.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(second.getByRole("button", { name: "Start the move" })).toBeVisible();
  await expect(second.getByText(/Staying behind: keep-here/)).toBeVisible();
  await second.getByText("Choose what to move", { exact: true }).click();
  await expect(second.getByRole("checkbox", { name: excluded })).not.toBeChecked();
  await second.close();
  async function check(shared: boolean) {
    for (const folder of folders) {
      for (const part of ["", "note.txt"]) {
        const url = mine.pod + folder + part;
        const allowed = shared && folder === "everyone/";
        expect(await status(friend.fetch, url), url).toBe(shared ? 200 : 403);
        expect(await status(other.fetch, url), url).toBe(allowed ? 200 : 403);
        expect(await status(stranger, url), url).toBe(allowed ? 200 : 401);
      }
      expect(await (await mine.fetch(`${mine.pod}${folder}note.txt`)).text()).toBe(`For ${folder}`);
    }
  }
  await check(false);
  const fresh = await context.newPage();
  const uploadsAfterReopen: string[] = [];
  fresh.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("note.txt"))
      uploadsAfterReopen.push(request.url());
  });
  await fresh.goto("/");
  const saved = fresh.getByRole("region", { name: "Saved move" });
  await saved.getByRole("button", { name: "Continue" }).click();
  await expect(fresh.getByRole("button", { name: "Start the move" })).toBeVisible();
  await expect(fresh.getByText(/Staying behind: keep-here/)).toBeVisible();
  await start(fresh, "resumed");
  await expect(fresh.getByText("The copies are checked", { exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(fresh.getByText(/Still private in your new pod/)).toBeHidden();
  expect(uploadsAfterReopen).toEqual([]);
  expect(await status(mine.fetch, mine.pod + excluded)).toBe(404);
  await check(true);
  expect(service.snapshot(oldPod)).toEqual(before);
  await fresh.getByRole("button", { name: "Remove move record" }).click();
  await expect(fresh.getByRole("button", { name: "Remove move record" })).toBeHidden();
  await fresh.reload();
  await expect(fresh.getByText("Connected", { exact: true })).toHaveCount(2);
  await expect(saved).toHaveCount(0);
});

test("including a file again after reload restores its folder’s sharing without another upload", async () => {
  test.setTimeout(240_000);
  const me = await podSpacesPerson(service, "ivy", []);
  const mine = await communityPerson(stack.fetch, "ivy");
  const oldPod = await service.createPod(me.webId);
  await service.seed(`${oldPod}club/`, "", "text/turtle", {
    rules: "public-reads",
    owner: me.webId,
    members: true,
  });
  await service.seed(`${oldPod}club/note.txt`, "For the club", "text/plain");
  await service.seed(`${oldPod}club/list.txt`, "Another file", "text/plain");
  const before = service.snapshot(oldPod);
  const folder = `${mine.pod}club/`;
  const note = `${folder}note.txt`;
  const page = await context.newPage();
  await plan(page, "club", me, mine);
  // Let the lock and fill arrive, then refuse each attempt to share the file.
  let refused = 0;
  await page.route(`${note}.acl`, (route) => {
    const request = route.request();
    if (request.method() !== "PUT" || !request.headers()["if-match"]) return route.continue();
    refused++;
    return route.fulfill({
      status: 429,
      headers: {
        "access-control-allow-origin": APP_ORIGIN,
        "access-control-expose-headers": "Retry-After",
        "retry-after": "0",
      },
    });
  });
  await start(page, "club");
  await expect(page.getByRole("heading", { name: "The move is paused" })).toBeVisible();
  expect(refused).toBe(3);
  await page.unroute(`${note}.acl`);
  expect(await (await mine.fetch(note)).text()).toBe("For the club");
  expect(await status(stranger, note)).toBe(401);
  expect(await status(stranger, folder)).toBe(401);

  const uploads: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith(".txt")) uploads.push(request.url());
  });
  const resume = page.getByRole("button", { name: "Continue", exact: true });
  const choice = page.getByRole("checkbox", { name: "note.txt" });
  const showFiles = async () => {
    await page.getByText("Choose what to move", { exact: true }).click();
    await page.getByRole("button", { name: "Open club/" }).click();
  };
  await resume.click();
  await showFiles();
  await choice.uncheck();
  await start(page, "club-held");
  await expect(page.getByRole("heading", { name: "Some folders stayed private" })).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: /Sharing this folder could reveal/ }),
  ).toContainText("club/");
  await expect(resume).toHaveCount(0);
  expect(await status(stranger, folder)).toBe(401);
  expect(await status(stranger, note)).toBe(401);
  expect(await status(stranger, `${folder}list.txt`)).toBe(200);

  await page.reload();
  await page.getByRole("button", { name: /Continue to your new pod/ }).click();
  await page.getByRole("button", { name: /Continue to options/ }).click();
  await page.getByRole("button", { name: /Make the plan/ }).click();
  await expect(page.getByText(/Staying behind: club\/note.txt/)).toBeVisible();
  await showFiles();
  await expect(choice).not.toBeChecked();
  await choice.check();
  await start(page, "club-included");
  await expect(page.getByText("The copies are checked", { exact: true })).toBeVisible();
  await expect(page.getByText(/Still private in your new pod/)).toHaveCount(0);
  await expect(resume).toHaveCount(0);
  expect(await status(stranger, folder)).toBe(200);
  const arrived = await stranger(note);
  expect(arrived.status).toBe(200);
  expect(await arrived.text()).toBe("For the club");
  expect(uploads).toEqual([]);
  expect(service.snapshot(oldPod)).toEqual(before);
});

test("three hundred files and a damaged Turtle file through PodSpaces and CSS", async () => {
  test.setTimeout(1_200_000);
  const me = await podSpacesPerson(service, "gail", []);
  const mine = await communityPerson(stack.fetch, "gail");
  const oldPod = await service.createPod(me.webId);
  await service.seed(`${oldPod}bad.ttl`, "broken Turtle", "text/turtle");
  const paths = Array.from(
    { length: 300 },
    (_, i) => `archive/set-${Math.floor(i / 50)}/record-${i}.txt`,
  );
  for (const path of paths) await service.seed(oldPod + path, path, "text/plain");
  const before = service.snapshot(oldPod);
  const page = await context.newPage();
  await connect(page, "large", me, mine);
  const destination = `${mine.pod}Old%20files/`;
  await page.getByRole("textbox", { name: "Folder in your new pod" }).fill("Old files");
  await expect(page.getByLabel("Where your files will go")).toHaveText(destination);
  await page.getByRole("button", { name: "Make the plan" }).click();
  await expect(page.getByRole("button", { name: "Start the move" })).toBeVisible({
    timeout: 240_000,
  });
  const suggestions = page.getByRole("button", { name: "Use all suggestions" });
  if (await suggestions.isVisible()) await suggestions.click();
  await page.getByRole("checkbox", { name: /I have checked/ }).check();
  await page.getByRole("button", { name: "Start the move" }).click();
  await expect(page.getByText("Reading your files", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Copied, except 1 file" })).toBeVisible({
    timeout: 900_000,
  });
  await expect(page.getByText(/^bad\.ttl: The file is damaged/)).toBeVisible();
  await expect(page.getByText("The copies are checked", { exact: true })).toBeVisible();
  expect(await status(mine.fetch, `${destination}bad.ttl`)).toBe(404);
  for (const path of paths) {
    const response = await mine.fetch(destination + path);
    expect(response.status, path).toBe(200);
    expect(await response.text(), path).toBe(path);
  }
  expect(await status(stranger, `${destination}${paths[0]}`)).toBe(401);
  expect(service.snapshot(oldPod)).toEqual(before);
});

test("someone leaving PodSpaces takes everything to solidcommunity.net", async () => {
  test.setTimeout(240_000);
  const me = await podSpacesPerson(service, "alice", ["alice"]);
  const mine = await communityPerson(stack.fetch, "alice");
  const oldPod = await service.createPod(me.webId);
  const { pod } = mine;
  const add = (path: string, body: string | Buffer, type: string, rules?: string) =>
    service.seed(oldPod + path, body, type, { rules, owner: me.webId, friend: friend.webId });
  const photo = Buffer.from(Uint8Array.from({ length: 40_000 }, (_, i) => (i * 73) % 256));
  const files: Record<string, [body: string | Buffer, type: string]> = {
    "notes/diary.txt": ["Only I can read this. Café, 漢字.\n", "text/plain"],
    "notes/10:30 call.txt": ["Ring the bank.\n", "text/plain"],
    "photos/garden.jpg": [photo, "image/jpeg"],
    "photos/kitchen.jpg": [photo.subarray(100), "image/jpeg"],
    "photos/garden.mp4": [Buffer.alloc(20 * 1024 * 1024, "large-video"), "video/mp4"],
    "recipes/bread.txt": ["Flour, water, salt.\n", "text/plain"],
    "house move/budget.csv": ["item,cost\nvan,120\n", "text/csv"],
    "house move/lists/boxes.txt": ["Twelve boxes.\n", "text/plain"],
    "street/meeting.txt": ["Thursday at seven.\n", "text/plain"],
    "letters/contract.txt": ["Signed by both.\n", "text/plain"],
    "letters/reference.txt": ["Bob could read this once.\n", "text/plain"],
    // The new pod has these places already: one that everyone reads, one that everyone adds to,
    // and a different file.
    "public/plans.txt": ["Not for everyone yet.\n", "text/plain"],
    "public/drafts/poem.txt": ["Roses are red.\n", "text/plain"],
    "inbox/hello.txt": ["Hello Alice, this is Bob.\n", "text/plain"],
    README: ["My old pod.\n", "text/plain"],
    // Community Solid Server keeps this ending for itself. PodSpaces does not.
    "notes/backup.meta": ["A file of mine.\n", "text/plain"],
  };
  const renamed: Record<string, string> = {
    "inbox/hello.txt": "inbox-from-old-pod/hello.txt",
    README: "README-from-old-pod",
    "notes/backup.meta": "notes/backup.meta.txt",
  };
  const rules: Record<string, string> = {
    "photos/garden.jpg": "public-reads",
    "recipes/bread.txt": "friend-reads",
    "house move/": "friend-edits-folder",
    "street/": "signed-in-reads-folder",
    "letters/contract.txt": "access-grant",
    "letters/reference.txt": "friend-removed",
  };
  const encoded = (path: string) => path.replaceAll(" ", "%20");
  for (const [path, [body, type]] of Object.entries(files))
    await add(encoded(path), body, type, rules[path]);
  for (const folder of ["house move/", "street/"])
    await add(encoded(folder), "", "text/turtle", rules[folder]);
  // Tasks an app finds through the type index, which the extended profile names.
  const linked: Record<string, string> = {
    "tasks/moving.ttl": `@prefix s: <http://schema.org/>.
<#van> a s:Action; s:name "Book the van – früh"; s:object <../house%20move/budget.csv>; s:image <${oldPod}photos/garden.jpg>.
`,
    "settings/privateTypeIndex.ttl": `@prefix solid: <${SOLID}>.
<> a solid:TypeIndex, solid:UnlistedDocument.
<#tasks> a solid:TypeRegistration; solid:forClass <http://schema.org/Action>; solid:instance <../tasks/moving.ttl>.
`,
    extendedProfile: `@prefix solid: <${SOLID}>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<${me.webId}> foaf:name "Alice Example"; foaf:img <${oldPod}photos/garden.jpg>; solid:privateTypeIndex <settings/privateTypeIndex.ttl>.
`,
  };
  for (const [path, body] of Object.entries(linked)) await add(path, body, "text/turtle");
  service.extendedProfile(me.webId, `${oldPod}extendedProfile`);
  const before = service.snapshot(oldPod);
  service.writes.length = 0;
  const newProfile = await (await stranger(mine.webId)).text();
  const newReadme = await (await mine.fetch(`${pod}README`)).text();

  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await plan(page, "all", me, mine);
  await expect(page.getByRole("region", { name: "Suggested answers" })).toContainText(
    "all your files are in the new pod",
  );
  await start(page, "all");
  await expect(page.getByRole("heading", { name: /move/i })).toBeVisible({ timeout: 90_000 });
  await picture(page, "all-7-result");
  await expect(
    page.getByRole("heading", { name: "Your move is finished", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("The copies are checked", { exact: true })).toBeVisible();
  await expect(page.getByText("inbox/ is now inbox-from-old-pod/")).toBeVisible();
  await expect(page.getByText("README is now README-from-old-pod")).toBeVisible();
  await expect(page.getByText("notes/backup.meta is now notes/backup.meta.txt")).toBeVisible();
  await expect(page.getByText(/stayed only in your old pod/)).toBeHidden();
  expect(errors).toEqual([]);

  // Everything is there, and each person can do what they could do before.
  const change = { method: "PUT", headers: { "content-type": "text/plain" }, body: "changed" };
  const allowed: Record<string, [friend: number, other: number, stranger: number]> = {
    "photos/garden.jpg": [200, 200, 200],
    "recipes/bread.txt": [200, 403, 401],
    "house move/budget.csv": [200, 403, 401],
    "house move/lists/boxes.txt": [200, 403, 401],
    "street/meeting.txt": [200, 200, 401],
  };
  for (const [path, [body]] of Object.entries(files)) {
    const url = pod + encoded(renamed[path] ?? path).replace(":", "%3A");
    const copy = await mine.fetch(url);
    expect.soft(copy.status, path).toBe(200);
    expect.soft(Buffer.from(await copy.arrayBuffer()).equals(Buffer.from(body)), path).toBe(true);
    const who = [friend.fetch, other.fetch, stranger];
    const got = await Promise.all(who.map((fetch) => status(fetch, url)));
    expect
      .soft(got, `${path} for the friend, someone else, a stranger`)
      .toEqual(allowed[path] ?? [403, 403, 401]);
    // The account they leave gets nothing that somebody else would not get.
    expect
      .soft(await status(me.fetch, url), `${path} for the old account`)
      .toBe((allowed[path]?.[1] ?? 403) as number);
    expect.soft(await status(stranger, url, change), `${path} changed by a stranger`).toBe(401);
    expect.soft(await status(other.fetch, url, change), `${path} changed by someone`).toBe(403);
    if (!path.startsWith("house move/"))
      expect.soft(await status(friend.fetch, url, change), `${path} changed by Bob`).toBe(403);
  }
  // What the new pod had is as it was, and strangers can add nothing to the old messages.
  expect.soft(await (await mine.fetch(`${pod}README`)).text()).toBe(newReadme);
  const post = { ...change, method: "POST" };
  expect.soft(await status(friend.fetch, `${pod}inbox-from-old-pod/`, post)).toBe(403);
  // The folder the friend works in still works for them, old files and new ones.
  const moving = `${pod}house%20move/`;
  expect.soft(await status(friend.fetch, `${moving}budget.csv`, change)).toBe(205);
  expect.soft(await status(friend.fetch, `${moving}lists/new.txt`, change)).toBe(201);
  expect.soft(await status(friend.fetch, moving), "the folder's own list").toBe(200);
  // The new account still works as it did, and its new inbox still takes messages.
  expect.soft(await status(stranger, mine.webId)).toBe(200);
  const profile = await (await stranger(mine.webId)).text();
  expect.soft(profile).toContain(`solid:oidcIssuer`);
  expect(newProfile).toContain("solid:oidcIssuer");
  expect.soft(await status(stranger, `${pod}settings/prefs.ttl`)).toBe(401);
  expect.soft(await status(friend.fetch, `${pod}inbox/`, { ...change, method: "POST" })).toBe(201);

  // An app looking for tasks starts from the new account's type index, and the links it follows
  // lead to the new pod.
  const read = async (url: string) => {
    const response = await mine.fetch(url, { headers: { accept: "text/turtle" } });
    expect(response.status, url).toBe(200);
    return parseRdf(await response.text(), "text/turtle", { baseIRI: url });
  };
  const index = await read(`${pod}settings/privateTypeIndex.ttl`);
  const instances = [...index.match(null, DataFactory.namedNode(`${SOLID}instance`), null)];
  expect.soft(instances.map((quad) => quad.object.value)).toEqual([`${pod}tasks/moving.ttl`]);
  const tasks = [...(await read(`${pod}tasks/moving.ttl`))].map((quad) => quad.object.value);
  expect.soft(tasks).toContain("Book the van – früh");
  expect.soft(tasks).toContain(`${pod}house%20move/budget.csv`);
  expect.soft(tasks).toContain(`${pod}photos/garden.jpg`);

  // Nothing about the old pod has changed.
  expect(service.snapshot(oldPod)).toEqual(before);
  expect(service.writes).toEqual([]);
});

test("a new pod that is too small says what arrived and what to do", async () => {
  test.setTimeout(180_000);
  const me = await podSpacesPerson(service, "dana", []);
  const mine = await communityPerson(stack.fetch, "dana");
  const oldPod = await service.createPod(me.webId);
  const film = Buffer.alloc(POD_LIMIT, 7);
  const files: [string, Buffer][] = [
    ["a-letter.txt", Buffer.from("Dear Bob,\n")],
    ["b-film.bin", film],
    ["c-note.txt", Buffer.from("Buy milk.\n")],
    ["d-song.bin", film.subarray(2_000)],
    ["e-list.txt", Buffer.from("Eggs.\n")],
  ];
  for (const [name, body] of files)
    await service.seed(
      oldPod + name,
      body,
      name.endsWith("bin") ? "application/octet-stream" : "text/plain",
    );
  const before = service.snapshot(oldPod);
  const page = await context.newPage();
  await plan(page, "full", me, mine);
  await start(page, "full");
  await expect(page.getByRole("heading", { name: "Your new pod is full" })).toBeVisible({
    timeout: 90_000,
  });
  await picture(page, "full-7-result");
  // One plain reason, not a failure for every file that no longer fits.
  const reason = page.getByRole("region", { name: "The new pod is full" });
  await expect(reason).toContainText("Your old pod still has everything.");
  // The film alone said nothing about the rest. The song, which is smaller, did.
  await expect(reason).toContainText("1 file was too big.");
  await expect(reason).toContainText("d-song.bin");
  await expect(page.getByText("3 files stayed only in your old pod.")).toBeVisible();
  await expect(page.getByText(/^b-film\.bin: It is too big/)).toBeVisible();
  await expect(page.getByText("The copies are checked", { exact: true })).toBeHidden();
  // What the result calls copied is whole, private, and nothing half-written is left behind.
  let arrived = 0;
  for (const [name, body] of files) {
    const url = mine.pod + name;
    const copy = await mine.fetch(url);
    if (copy.status === 404) continue;
    arrived += 1;
    expect.soft(copy.status, name).toBe(200);
    expect.soft(body.equals(Buffer.from(await copy.arrayBuffer())), name).toBe(true);
    expect.soft(await status(stranger, url), name).toBe(401);
  }
  expect(arrived).toBe(2);
  await expect(reason).toContainText(`${arrived} ${arrived === 1 ? "file" : "files"} arrived`);
  expect(service.snapshot(oldPod)).toEqual(before);
});

test("files the new pod already has under the same names are kept or replaced as asked", async () => {
  test.setTimeout(180_000);
  const me = await podSpacesPerson(service, "erin", []);
  const mine = await communityPerson(stack.fetch, "erin");
  const oldPod = await service.createPod(me.webId);
  const old = (path: string, rules?: string) =>
    service.seed(oldPod + path, `Old ${path}`, "text/plain", {
      rules,
      owner: me.webId,
      friend: friend.webId,
    });
  await old("notes/list.txt");
  await old("notes/only-old.txt", "friend-reads");
  await old("public/hello.txt", "public-reads");
  await old("public/only-old.txt", "public-reads");
  await old("private/secret.txt", "friend-reads");
  await old("README");
  for (const path of ["notes/list.txt", "public/hello.txt"]) {
    const headers = { "content-type": "text/plain" };
    const made = await mine.fetch(mine.pod + path, { method: "PUT", headers, body: `New ${path}` });
    expect(made.status, path).toBe(201);
  }
  const page = await context.newPage();
  await plan(page, "names", me, mine);
  // Their answers: keep what is there, except for one file, and use the new pod's folders.
  const question = (place: string) =>
    page.getByRole("article").filter({ has: page.getByRole("group", { name: place }) });
  const same = question("README");
  await same.getByRole("radio", { name: /^Keep only what is already there/ }).check();
  await same.getByText(/^Choose one by one/).click();
  await same
    .getByRole("combobox", { name: /notes\/list\.txt$/ })
    .selectOption({ label: "Replace it with the old pod’s version" });
  for (const folders of await page
    .getByRole("radio", { name: /^Copy into the folder that is there/ })
    .all())
    await folders.check();
  await start(page, "names", false);
  await expect(page.getByRole("heading", { name: "Copied, except 2 files" })).toBeVisible({
    timeout: 90_000,
  });
  await picture(page, "names-7-result");
  await expect(page.getByText("2 files stayed only in your old pod.")).toBeVisible();
  await expect(page.getByText(/^public\/hello\.txt: /)).toBeVisible();
  const body = async (path: string) => (await mine.fetch(mine.pod + path)).text();
  await expect(page.getByText("The copies are checked", { exact: true })).toBeVisible();
  expect.soft(await body("notes/list.txt")).toBe("Old notes/list.txt");
  expect.soft(await status(stranger, `${mine.pod}notes/list.txt`)).toBe(401);
  expect.soft(await body("public/hello.txt")).toBe("New public/hello.txt");
  expect.soft(await body("README")).toContain("Welcome to your pod");
  expect.soft(await body("public/only-old.txt")).toBe("Old public/only-old.txt");
  expect.soft(await status(stranger, `${mine.pod}public/only-old.txt`)).toBe(200);
  // What it didn't have arrives beside it, shared with the same people.
  for (const path of ["notes/only-old.txt", "private/secret.txt"]) {
    expect.soft(await body(path)).toBe(`Old ${path}`);
    expect.soft(await status(friend.fetch, mine.pod + path), path).toBe(200);
    expect.soft(await status(other.fetch, mine.pod + path), path).toBe(403);
    expect.soft(await status(stranger, mine.pod + path), path).toBe(401);
  }
});
