// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * Saving pages, against the local Community Solid Server. What was saved is read back with the
 * library the matching Suite app uses, signed in separately from the extension.
 */
import { parseRdfSync } from '@jeswr/fetch-rdf';
import { BOOKMARK_CLASS } from '@jeswr/solid-bookmark';
import { type BookmarkPatch, createBookmarkRepository } from '@jeswr/solid-bookmark/pod';
import { openRecipeStore, RECIPE_CLASS } from '@jeswr/solid-recipe';
import { parseCalendar, parseEvent } from '@jeswr/solid-scheduling/events';
import { createPodClient } from '@jeswr/storage-client';
import { encodeRef } from '@jeswr/suite-sdk/refs';
import { tokens } from '@jeswr/suite-ui/tokens';
import { canonicalize, NS } from '@jeswr/suite-vocab';
import type { BrowserContext, Page } from '@playwright/test';
import { DatasetWrapper, NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from '@rdfjs/wrapper';
import { DataFactory } from 'n3';
import { saveAccess } from '../../test/save-access';
import { expect, test } from '../fixtures';
import { ownerFetch } from '../setup/owner-fetch';
import {
  addProfile,
  clickClosingControl,
  completeOidcLogin,
  openAccounts,
  openPopup,
  performLogin,
  TEST_WEBID,
  WORK_WEBID,
} from './helpers';
import { checkPermissionAccessibility, setPermissionViewport } from './permission-a11y';

const POD = 'http://localhost:3000/test-pod/';
/** A first save makes and checks its folder, which takes many small requests. */
const SLOW = { timeout: 20_000 };

/** Report time in the surface itself, without Playwright's polling or a wall-clock assertion. */
async function timeSave(page: Page, kind: string) {
  await page.evaluate(() => {
    document.addEventListener(
      'submit',
      () => {
        const start = performance.now();
        const done = (event: FocusEvent) => {
          if (!(event.target instanceof HTMLElement) || event.target.id !== 'save-heading') return;
          performance.measure('save-to-confirmation', { start });
          document.removeEventListener('focusin', done);
        };
        document.addEventListener('focusin', done);
      },
      { capture: true, once: true },
    );
  });
  return async () => {
    const ms = await page.evaluate(
      () => performance.getEntriesByName('save-to-confirmation').at(-1)?.duration,
    );
    expect(ms).toBeDefined();
    const measurement = `${kind} saved in ${Math.round(ms!)} ms`;
    test.info().annotations.push({ type: 'timing', description: measurement });
    console.log(measurement);
  };
}

const RECIPE = {
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  // Recipes drops real tags from a name; encoded ones come out as text that looks like a tag.
  name: 'Smoky &lt;img src=x onerror=alert(1)&gt; beans',
  recipeIngredient: ['2 tins of beans', '1 onion'],
  recipeInstructions: [
    { '@type': 'HowToStep', text: 'Chop the onion.' },
    { '@type': 'HowToStep', text: 'Simmer for 20 minutes.' },
  ],
  keywords: 'beans, quick',
  image: 'https://img.example/beans.jpg',
  author: { '@type': 'Person', name: 'Sam Field' },
  cookTime: 'PT20M',
  recipeYield: '4 bowls',
  // A page can claim any address; the saved recipe must name the page it came from.
  url: 'https://phishing.example/recipe',
};
const EVENT = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'WebPage', name: 'Tickets' },
    {
      '@type': 'MusicEvent',
      name: 'Orchestra night',
      startDate: '2027-03-04',
      endDate: '2027-03-05',
      location: { '@type': 'Place', name: 'Town Hall', address: '1 High Street' },
    },
  ],
};

/** A page at a real https address, served by the test. */
async function serve(context: BrowserContext, url: string, title: string, body: string) {
  await context.route(url, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><title>${title}</title><meta name="description" content="About ${title}">${body}`,
    }),
  );
  const page = await context.newPage();
  await page.goto(url);
  return page;
}
const jsonLd = (value: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;

/** Choose one of the extension's right-click items, or press its shortcut, for `page`'s tab. */
async function choose(
  context: BrowserContext,
  page: Page,
  info: { menuItemId: string; linkUrl?: string; selectionText?: string } | 'shortcut',
): Promise<Page> {
  await page.bringToFront();
  const opened = context.waitForEvent('page');
  await context.serviceWorkers()[0].evaluate(
    async ([choice, url]) => {
      const tab = (await chrome.tabs.query({ active: true, windowType: 'normal' })).find(
        (open) => open.url === url,
      );
      // Chrome's native menu and shortcut handling sit outside the page; fire their events.
      type Fire = { dispatch(...values: unknown[]): void };
      if (choice === 'shortcut')
        (chrome.commands.onCommand as unknown as Fire).dispatch('save-page', tab);
      else (chrome.contextMenus.onClicked as unknown as Fire).dispatch(choice, tab);
    },
    [info, page.url()] as const,
  );
  const window = await opened;
  await window.waitForLoadState();
  return window;
}

function links(subject: TermWrapper, relation: string) {
  return SetFrom.subjectPredicate(
    subject,
    NS.SOLID + relation,
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
}
class TypeIndex extends DatasetWrapper {
  folders(type: string) {
    return [...this.instancesOf(`${NS.SOLID}TypeRegistration`, TermWrapper)]
      .filter((entry) => links(entry, 'forClass').has(type))
      .flatMap((entry) => [...links(entry, 'instanceContainer')]);
  }
}

/** Check the worker's registration before the reading app has a chance to register it. */
async function expectPrivateFolder(folder: 'bookmarks' | 'recipes') {
  const read = await ownerFetch(TEST_WEBID, 'test@example.com');
  const preferences = `${POD}settings/prefs.ttl`;
  const index = `${POD}settings/privateTypeIndex.ttl`;
  const type = canonicalize(folder === 'bookmarks' ? BOOKMARK_CLASS : RECIPE_CLASS);
  const dataset = async (url: string) => {
    const reply = await read(url, { headers: { accept: 'text/turtle' }, redirect: 'error' });
    return parseRdfSync(reply.ok ? await reply.text() : '', { baseIRI: url });
  };
  await expect
    .poll(async () => {
      const owner = new TermWrapper(TEST_WEBID, await dataset(preferences), DataFactory);
      if (!links(owner, 'privateTypeIndex').has(index)) return [];
      return new TypeIndex(await dataset(index), DataFactory).folders(type);
    }, SLOW)
    .toContain(`${POD}${folder}/`);
  for (const url of [preferences, index])
    expect((await fetch(url, { redirect: 'error' })).status).toBe(401);
}

async function bookmarkRepository() {
  const fetch = await ownerFetch(TEST_WEBID, 'test@example.com');
  const { storage } = await createPodClient({ fetch, storage: POD });
  return createBookmarkRepository({ storage, fetch, profile: TEST_WEBID });
}
async function bookmarks() {
  return (await (await bookmarkRepository()).list()).items.map(({ data }) => data);
}
/** Change a bookmark as the Bookmarks app does. */
async function changeBookmark(url: string, patch: BookmarkPatch) {
  const repository = await bookmarkRepository();
  const record = (await repository.list()).items.find(({ data }) => data.url === url);
  if (!record) throw new Error('No such bookmark');
  await repository.update(record, patch);
}

/** Refuse just the next bookmark mutation, leaving the real server and access checks in place. */
async function refuseNext(
  context: BrowserContext,
  file: string,
  method: 'DELETE' | 'PUT',
  status: number,
) {
  await context.serviceWorkers()[0].evaluate(
    ({ method, status, file }) => {
      const send = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        if (request.method === method && request.url === file) {
          globalThis.fetch = send;
          return new Response(null, { status });
        }
        return send(input, init);
      };
    },
    { method, status, file },
  );
}

test('save a page, a link and a selection as bookmarks the Bookmarks app reads', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const id = crypto.randomUUID();
  const url = `https://news.example/story-${id}`;
  const page = await serve(
    context,
    `${url}?utm_source=mail`,
    'A long read',
    '<p id="quote">Slow is smooth.</p><a href="https://news.example/next">Next</a>',
  );
  const seen: string[] = [];
  await page.exposeFunction('report', (what: string) => seen.push(what));
  await page.evaluate(() => {
    for (const type of ['message', 'blur', 'focus', 'solid-state-changed'])
      addEventListener(type, () =>
        (window as unknown as { report(what: string): void }).report(type),
      );
    new MutationObserver(() =>
      (window as unknown as { report(what: string): void }).report('mutation'),
    ).observe(document, { subtree: true, childList: true, attributes: true });
  });

  // The popup leads with the save, filled in from the page.
  const popup = await openPopup(context, page);
  const form = popup.getByRole('form', { name: 'Save this page' });
  await expect(form.getByLabel('Title')).toHaveValue('A long read');
  await expect(form.getByText('Only you can see it.')).toBeVisible();
  await form.getByLabel('Title').fill('A very long read');
  await form.getByLabel('Tags').fill('reading, later');
  const bookmarkTime = await timeSave(popup, 'First bookmark');
  await form.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(popup.getByRole('heading', { name: 'Saved to your bookmarks' })).toBeFocused(SLOW);
  await bookmarkTime();
  await expect(popup.getByRole('link', { name: 'Open bookmarks' })).toHaveAttribute(
    'href',
    'https://solid-suite.vercel.app/bookmarks',
  );
  // Nothing about the save reached the page. (Losing window focus is not ours to hide.)
  expect(seen.filter((what) => what !== 'blur' && what !== 'focus')).toEqual([]);

  await expectPrivateFolder('bookmarks');
  const saved = (await bookmarks()).find((bookmark) => bookmark.url === url);
  expect(saved).toMatchObject({
    title: 'A very long read',
    description: 'About A long read',
    tags: ['later', 'reading'],
  });

  // Someone else signed in to the same server can't read it, and neither can the public.
  expect((await globalThis.fetch(`${POD}bookmarks/`)).status).toBe(401);

  // The same page again is an edit of that bookmark, with the person's own tags on offer.
  await popup.reload();
  const edit = popup.getByRole('form', { name: 'Edit bookmark' });
  await expect(edit.getByText(/^You already saved this on /)).toBeVisible(SLOW);
  await expect(edit.getByLabel('Title')).toHaveValue('A very long read');
  await expect(edit.getByLabel('Tags', { exact: true })).toHaveValue('later, reading');
  await expect(popup.getByRole('button', { name: 'Save another copy' })).toHaveCount(0);
  for (const width of [320, 1280])
    for (const theme of ['light', 'dark'] as const) {
      await setPermissionViewport(popup, width, theme);
      await checkPermissionAccessibility(
        popup,
        'main',
        'main, #save, #save-form, .field, .save-actions, .save-tags',
        `save-edit-${width}-${theme}`,
      );
    }
  await edit.getByLabel('Title').fill('A shorter title');

  // Meanwhile it changes in another app: nothing is replaced until the person has seen it.
  await changeBookmark(url, { description: 'Changed in Bookmarks' });
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(edit.getByRole('alert')).toContainText('changed somewhere else', SLOW);
  await expect(edit.getByLabel('Description')).toHaveValue('Changed in Bookmarks');
  await expect(edit.getByLabel('Title')).toHaveValue('A shorter title');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await expect(popup.getByRole('heading', { name: 'Changes saved' })).toBeFocused(SLOW);
  const mine = async () => (await bookmarks()).filter((bookmark) => bookmark.url === url);
  expect(await mine()).toEqual([
    expect.objectContaining({
      title: 'A shorter title',
      description: 'Changed in Bookmarks',
      tags: ['later', 'reading'],
    }),
  ]);

  // Right-click a selection: it joins the bookmark's note.
  const selection = await choose(context, page, {
    menuItemId: 'solid-save-selection',
    selectionText: 'Slow is smooth.',
  });
  await expect(selection.getByRole('heading', { name: 'Edit bookmark' })).toBeVisible(SLOW);
  await expect(selection.getByLabel('Note')).toHaveValue('“Slow is smooth.”');
  await selection.getByRole('button', { name: 'Save changes' }).click();
  await expect(selection.getByRole('heading', { name: 'Changes saved' })).toBeVisible(SLOW);
  const [before, ...copies] = await mine();
  expect(copies).toEqual([]);
  expect(before.notes).toBe('“Slow is smooth.”');

  // Remove it, and bring back the same bookmark.
  await selection.getByRole('button', { name: 'Back to the form' }).click();
  const remove = selection.getByRole('button', { name: 'Remove bookmark' });
  const file = (await (await bookmarkRepository()).list()).items.find(
    ({ data }) => data.url === url,
  )?.url;
  if (!file) throw new Error('No such bookmark');
  await refuseNext(context, file, 'DELETE', 403);
  await remove.press('Enter', SLOW);
  await expect(selection.getByRole('alert')).toContainText('refused', SLOW);
  await expect(selection.getByLabel('Note', { exact: true })).toHaveValue('“Slow is smooth.”');
  expect(await mine()).toEqual([before]);
  await remove.click(SLOW);
  await expect(selection.getByRole('heading', { name: 'Bookmark removed' })).toBeFocused(SLOW);
  expect(await mine()).toEqual([]);
  const putBack = selection.getByRole('button', { name: 'Undo' });
  await refuseNext(context, file, 'PUT', 507);
  await putBack.press('Enter');
  await expect(selection.getByRole('alert')).toContainText('full', SLOW);
  await expect(putBack).toBeFocused();
  expect(await mine()).toEqual([]);
  await putBack.click();
  await expect(selection.getByRole('heading', { name: 'Bookmark is back' })).toBeFocused(SLOW);
  expect(await mine()).toEqual([before]);

  // Right-click a link: its address is saved without visiting it.
  const link = await choose(context, page, {
    menuItemId: 'solid-save-link',
    linkUrl: `https://news.example/next-${id}`,
  });
  // A tag used before is one press away, and typing narrows them down.
  await link.getByLabel('Tags', { exact: true }).fill('new, rea');
  await link.getByRole('button', { name: 'reading' }).click(SLOW);
  await expect(link.getByLabel('Tags', { exact: true })).toHaveValue('new, reading, ');
  await link.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(link.getByRole('heading', { name: 'Saved to your bookmarks' })).toBeVisible(SLOW);
  expect(await bookmarks()).toContainEqual(
    expect.objectContaining({
      url: `https://news.example/next-${id}`,
      title: 'news.example',
      tags: ['new', 'reading'],
    }),
  );
  // Taken back straight away.
  await link.getByRole('button', { name: 'Undo' }).click();
  await expect(link.getByRole('heading', { name: 'Removed from your pod' })).toBeFocused(SLOW);
  await Promise.all([
    link.waitForEvent('close'),
    link
      .getByRole('button', { name: 'Close' })
      .click()
      .catch(() => {}),
  ]);
});

test('offer the recipe first, show its text as text, and save what the Recipes app lists', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const url = `https://kitchen.example/beans-${crypto.randomUUID()}`;
  const page = await serve(context, url, 'Beans', jsonLd(RECIPE));
  const window = await choose(context, page, 'shortcut');
  const form = window.getByRole('form', { name: 'Save this recipe' });
  await expect(form.getByRole('radio', { name: 'Recipe' })).toBeChecked();
  await expect(form.getByLabel('Name')).toHaveValue('Smoky <img src=x onerror=alert(1)> beans');
  await expect(form.getByLabel('Tags')).toHaveValue('beans, quick');
  await form.getByText('2 ingredients, 2 steps').click();
  await form.getByText('Times, picture and more').click();
  await expect(form.getByRole('definition').filter({ hasText: 'img.example' })).toHaveText(
    'https://img.example/beans.jpg',
  );
  await expect(form.getByText('2 tins of beans')).toBeVisible();
  await expect(window.locator('#save img')).toHaveCount(0);

  // The bookmark stays one choice away, and coming back keeps the edits.
  await form.getByLabel('Name').fill('Smoky beans');
  await window.getByRole('radio', { name: 'Bookmark' }).check();
  await expect(window.getByLabel('Title')).toHaveValue('Beans');
  await window.getByRole('radio', { name: 'Recipe' }).check();
  await expect(window.getByLabel('Name')).toHaveValue('Smoky beans');
  const recipeTime = await timeSave(window, 'First recipe');
  await window.getByRole('button', { name: 'Save recipe' }).click();
  await expect(window.getByRole('heading', { name: 'Saved to your recipes' })).toBeVisible(SLOW);
  await recipeTime();

  await expectPrivateFolder('recipes');
  const store = await openRecipeStore({
    fetch: await ownerFetch(TEST_WEBID, 'test@example.com'),
    storageUrl: POD,
    webId: TEST_WEBID,
  });
  const mine = (await store.list()).recipes.filter(({ data }) => data.url === url);
  expect(mine).toHaveLength(1);
  expect(mine[0].data).toMatchObject({
    name: 'Smoky beans',
    ingredients: ['2 tins of beans', '1 onion'],
    instructions: ['Chop the onion.', 'Simmer for 20 minutes.'],
    keywords: ['beans', 'quick'],
  });

  const again = await choose(context, page, 'shortcut');
  await expect(again.getByText(/^You already saved this/)).toBeVisible(SLOW);
  await expect(again.getByRole('link', { name: 'Open recipe' })).toHaveAttribute(
    'href',
    `https://solid-suite.vercel.app/recipes?recipe=${encodeRef(mine[0].url)}`,
  );
  await expect(again.getByRole('button', { name: 'Save another copy' })).toBeVisible();
});

test('save an event to the calendar the Calendar app shows, making the first one', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId, WORK_WEBID, 'work@example.com');
  const pod = 'http://localhost:3000/work-pod/';
  const url = `https://tickets.example/orchestra-${crypto.randomUUID()}`;
  const page = await serve(context, url, 'Tickets', jsonLd(EVENT));

  // From the side panel, which stays open beside the page.
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/sidepanel/sidepanel.html`);
  await expect(panel.getByRole('button', { name: 'Save this page' })).toBeVisible();
  await page.bringToFront();
  await panel.evaluate(() => document.querySelector<HTMLButtonElement>('#save-page')?.click());
  const form = panel.getByRole('form', { name: 'Save this event' });
  await expect(form.getByLabel('Name')).toHaveValue('Orchestra night');
  await expect(form.getByLabel('First day')).toHaveValue('2027-03-04');
  await expect(form.getByLabel('Last day (optional)')).toHaveValue('2027-03-05');
  await expect(form.getByLabel('Where')).toHaveValue('Town Hall, 1 High Street');
  await expect(form.getByText('this makes one called “My calendar”')).toBeVisible();
  const eventTime = await timeSave(panel, 'First event');
  await form.getByRole('button', { name: 'Save event' }).click();
  await expect(panel.getByRole('heading', { name: 'Saved to your calendar' })).toBeVisible(SLOW);
  await eventTime();
  await expect(panel.getByRole('link', { name: 'Open event' })).toHaveAttribute(
    'href',
    /^https:\/\/solid-suite\.vercel\.app\/calendar\/day\?d=2027-03-04&event=[\w-]+$/,
  );

  // Discovery as the Calendar app does it, then the event with the app's own reader.
  const { calendars } = await panel.evaluate(async () => {
    const { defaultProfileId } = await chrome.runtime.sendMessage({
      type: 'SOLID_PROFILES_LIST',
    });
    return chrome.runtime.sendMessage({
      type: 'SOLID_SAVE_CALENDARS',
      profileId: defaultProfileId,
    });
  });
  expect(calendars).toEqual([
    expect.objectContaining({ title: 'My calendar', audience: 'private' }),
  ]);
  const fetch = await ownerFetch(WORK_WEBID, 'work@example.com');
  const calendar = calendars[0].url.split('#')[0];
  const { storage } = await createPodClient({ fetch, storage: pod });
  const colour = tokens.find(({ name }) => name === '--app-calendar')?.light;
  expect(colour).toBeTruthy();
  expect(parseCalendar(calendar, (await storage.readRdf(calendar)).dataset)).toMatchObject({
    title: 'My calendar',
    color: colour,
  });
  const files: string[] = [];
  for await (const entry of storage.listAll(calendar.replace(/\.ttl$/, '/'))) files.push(entry.url);
  expect(files).toHaveLength(1);
  const event = parseEvent(files[0], (await storage.readRdf(files[0])).dataset);
  expect(event).toMatchObject({
    name: 'Orchestra night',
    start: '2027-03-04',
    // The calendar stores the day after the last one.
    end: '2027-03-06',
    location: 'Town Hall, 1 High Street',
    uid: url,
    inCalendar: `${calendar}#it`,
  });

  await panel.getByRole('button', { name: 'Undo' }).click();
  await expect(panel.getByRole('heading', { name: 'Removed from your pod' })).toBeVisible(SLOW);
  await panel.getByRole('button', { name: 'Back to the form' }).click();
  await expect(
    form.getByText('Goes in your “My calendar” calendar. Only you can see it.'),
  ).toBeVisible(SLOW);

  // Once the calendar is shared, the form says so and waits for the person to choose it.
  const folder = calendar.replace(/\.ttl$/, '/');
  const rules = await storage.head(folder);
  const aclUrl = `${folder}.acl`;
  const setAccess = async (mode: 'folder-only' | 'public') => {
    const before = await fetch(aclUrl, { method: 'HEAD' });
    const etag = before.headers.get('etag');
    if (before.status !== 404) {
      expect(before.status).toBe(200);
      expect(etag).toMatch(/^"[^"]+"$/);
    }
    const acl = await fetch(aclUrl, {
      method: 'PUT',
      headers: {
        'content-type': 'text/turtle',
        ...(before.status === 404 ? { 'If-None-Match': '*' } : { 'If-Match': etag! }),
      },
      body: await saveAccess(folder, WORK_WEBID, mode),
    });
    expect([rules.status, acl.ok]).toEqual([200, true]);
  };
  await setAccess('public');
  // The form still says it is private: the save must stop and show what changed.
  await form.getByRole('button', { name: 'Save event' }).click();
  await expect(form.getByText(/^More people may be able to see/)).toBeVisible(SLOW);
  await expect(form.getByText('Anyone can see this calendar.')).toBeVisible(SLOW);
  const usePublic = form.getByRole('button', { name: 'Use this public calendar' });
  await expect(usePublic).toBeVisible();
  await expect(form.getByRole('button', { name: 'Save event' })).toBeDisabled();
  await form.getByLabel('Name').press('Enter');
  expect((await storage.list(folder)).items).toHaveLength(0);
  const again = await choose(context, page, 'shortcut');
  const choice = again.getByLabel('Calendar');
  await expect(choice).toHaveValue('', SLOW);
  await again.getByRole('button', { name: 'Save event' }).click();
  await expect(choice).toBeFocused();
  await choice.selectOption({ label: 'My calendar' });
  await expect(choice).toHaveAccessibleDescription('Anyone can see this calendar.');
  for (const width of [375, 1280])
    for (const theme of ['light', 'dark'] as const) {
      await setPermissionViewport(again, width, theme);
      await checkPermissionAccessibility(
        again,
        'main',
        'main, #save, #save-form, .field, .save-actions',
        `save-shared-calendar-${width}-${theme}`,
      );
    }
  // A rule for the folder alone can't settle who can read a new event.
  await setAccess('folder-only');
  await again.getByLabel('Name').fill('Keep my seat');
  await again.getByRole('button', { name: 'Save event' }).click();
  await expect(again.locator('#save-error')).toContainText('couldn’t check who can see', SLOW);
  await expect(again.getByLabel('Name')).toHaveValue('Keep my seat');
  expect((await storage.list(folder)).items).toHaveLength(0);
  await setAccess('public');
  await again.close();
  await usePublic.focus();
  await usePublic.press('Space');
  await expect(form.getByRole('button', { name: 'Save event' })).toBeFocused();
  expect((await storage.list(folder)).items).toHaveLength(0);
  await panel.getByRole('button', { name: 'Save event' }).click();
  await expect(panel.getByRole('heading', { name: 'Saved to your calendar' })).toBeVisible(SLOW);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel.getByRole('button', { name: 'Save this page' })).toBeFocused();
});

test('an account a website signs in to is never where a save goes by default', async ({
  context,
  extensionId,
}) => {
  test.setTimeout(120_000);
  const page = await serve(context, 'https://news.example/hostile', 'A story', '');
  const site = await context.newPage();
  await site.goto('http://localhost:8080');
  const byWebsite = async (webId: string, email: string) => {
    await site.evaluate((id) => {
      const button = document.createElement('button');
      button.textContent = `Sign in to ${id}`;
      button.addEventListener('click', () => {
        void (window as unknown as { solid: { login(id: string): Promise<void> } }).solid
          .login(id)
          .then(() => {
            button.dataset.done = 'true';
          });
      });
      document.body.append(button);
    }, webId);
    const button = site.getByRole('button', { name: `Sign in to ${webId}` }).last();
    const asked = context.waitForEvent('page');
    await button.click();
    const confirm = await asked;
    await expect(confirm.locator('#account')).toHaveText(webId);
    const provider = context.waitForEvent('page');
    await clickClosingControl(confirm, confirm.getByRole('button', { name: 'Continue' }));
    await completeOidcLogin(await provider, email);
    await expect(button).toHaveAttribute('data-done', 'true');
  };
  await byWebsite(WORK_WEBID, 'work@example.com');
  const only = await choose(context, page, 'shortcut');
  await expect(only.getByLabel('Save to')).toHaveValue('');
  await only.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(only.getByLabel('Save to')).toBeFocused();
  await expect(only.getByText('Choose an account.')).toBeVisible();
  for (const width of [375, 1280])
    for (const theme of ['light', 'dark'] as const) {
      await setPermissionViewport(only, width, theme);
      await checkPermissionAccessibility(
        only,
        'main',
        'main, #save, #save-form, .field, .save-actions',
        `save-website-account-${width}-${theme}`,
      );
    }
  await only.close();

  // The person's own account becomes the default, and a website asking again changes nothing.
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await addProfile(context, popup, TEST_WEBID, 'test@example.com');
  await context.clearCookies();
  await byWebsite(WORK_WEBID, 'work@example.com');
  await openAccounts(popup);
  await expect(popup.getByText('added by a website')).toHaveCount(1);
  const window = await choose(context, page, 'shortcut');
  // Both accounts are on one site, so the path tells them apart.
  const account = `localhost:3000${new URL(TEST_WEBID).pathname}`;
  await expect(window.getByLabel('Save to').locator('option:checked')).toHaveText(
    `Alex Wilder (${account})`,
  );
  await expect(
    window.getByText(`Saves to the pod of Alex Wilder (${account}). Only you can see it.`),
  ).toBeVisible();

  await window.getByLabel('Title').fill('Private title');
  await window.getByText('Description and note').click();
  await window.getByLabel('Note', { exact: true }).fill('Private note');
  await window.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(window.getByRole('heading', { name: 'Saved to your bookmarks' })).toBeFocused(SLOW);
  const edit = await choose(context, page, 'shortcut');
  await expect(edit.getByRole('heading', { name: 'Edit bookmark' })).toBeVisible(SLOW);
  const note = edit.getByLabel('Note', { exact: true });
  await expect(note).toHaveValue('Private note');
  const destination = edit.getByLabel('Save to');
  const original = await destination.inputValue();
  const other = await destination
    .locator('option')
    .filter({ hasText: 'added by a website' })
    .textContent();
  const question = edit.getByRole('dialog', { name: 'Take your edits to another account?' });
  const title = edit.getByLabel('Title');
  await expect(title).toHaveValue('Private title');
  await title.press('Control+a');
  await title.press('Backspace');
  await expect(title).toHaveValue('');
  await title.press('Control+z');
  await expect(title).toHaveValue('Private title');
  await title.press('End');
  await title.press('Backspace');
  await destination.selectOption({ label: other! });
  await expect(question.getByRole('button', { name: 'Keep editing here' })).toBeFocused();
  await edit.keyboard.press('Escape');
  await expect(destination).toHaveValue(original);
  await expect(title).toHaveValue('Private titl');

  await title.fill('Private title');
  await note.fill('Private note with my edit');
  await destination.selectOption({ label: other! });
  await expect(question.getByRole('button', { name: 'Keep editing here' })).toBeFocused();
  await expect(question).toContainText('added by a website');
  for (const theme of ['light', 'dark'] as const) {
    await setPermissionViewport(edit, 320, theme);
    await checkPermissionAccessibility(
      edit,
      '#save-transfer',
      '#save-transfer, #save-transfer .save-actions',
      `save-account-change-${theme}`,
    );
  }
  await edit.keyboard.press('Escape');
  await expect(destination).toBeFocused();
  await expect(destination).toHaveValue(original);
  await expect(note).toHaveValue('Private note with my edit');
  await destination.selectOption({ label: other! });
  await question.getByRole('button', { name: 'Take my edits' }).click();
  await expect(destination).toBeFocused();
  await expect(destination.locator('option:checked')).toHaveText(other!);
  await expect(note).toHaveValue('Private note with my edit');
  await expect(edit.getByRole('button', { name: 'Save bookmark' })).toBeVisible();
});

test('explain pages that can’t be saved, and refuse callers that are not the save form', async ({
  context,
  extensionId,
}) => {
  const page = await serve(context, 'https://news.example/signed-out', 'Signed out', '');

  // Signed out: the save window signs in first, and says nothing about WebIDs.
  const window = await choose(context, page, { menuItemId: 'solid-save-page' });
  await expect(window.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(window.getByRole('button', { name: /^solidcommunity\.net/ })).toBeVisible();

  await page.goto('chrome://version');
  const refused = await choose(context, page, 'shortcut');
  await expect(refused.getByRole('heading', { name: 'This page can’t be saved' })).toBeVisible();
  await expect(refused.getByText('Only web pages can be saved.')).toBeVisible();

  // Another page of this extension is not a save form; a web page has no such channel at all.
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/options/options.html`);
  expect(
    await settings.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'SOLID_SAVE_DRAFT', tabId: 1 }),
    ),
  ).toEqual({ error: 'Saving needs the extension’s own window.' });
});

test('the save form reflows and passes axe in both themes', async ({ context, extensionId }) => {
  test.setTimeout(120_000);
  await performLogin(context, extensionId);
  const recipe = await serve(context, 'https://kitchen.example/a11y', 'Beans', jsonLd(RECIPE));
  const event = await serve(context, 'https://tickets.example/a11y', 'Tickets', jsonLd(EVENT));
  for (const [state, page] of [
    ['recipe', recipe],
    ['event', event],
  ] as const) {
    const window = await choose(context, page, 'shortcut');
    await expect(window.getByRole('button', { name: `Save ${state}` })).toBeVisible();
    await expect(window.locator('#save')).not.toHaveAttribute('aria-busy', 'true');
    await expect(window.getByRole('button', { name: `Save ${state}` })).toBeEnabled(SLOW);
    if (state === 'recipe') await window.getByText('Times, picture and more').click();
    for (const width of [375, 1280])
      for (const theme of ['light', 'dark'] as const) {
        await setPermissionViewport(window, width, theme);
        await checkPermissionAccessibility(
          window,
          'main',
          'main, #save, #save-form, .field, .save-actions',
          `save-${state}-${width}-${theme}`,
        );
      }
  }
});
