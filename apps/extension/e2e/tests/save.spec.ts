// AUTHORED-BY Claude Opus 5.6
/**
 * Saving pages, against the local Community Solid Server. What was saved is read back with the
 * library the matching Suite app uses, signed in separately from the extension.
 */
import { type BookmarkPatch, createBookmarkRepository } from '@jeswr/solid-bookmark/pod';
import { openRecipeStore } from '@jeswr/solid-recipe';
import { parseEvent } from '@jeswr/solid-scheduling/events';
import { createPodClient } from '@jeswr/storage-client';
import { encodeRef } from '@jeswr/suite-sdk/refs';
import type { BrowserContext, Page } from '@playwright/test';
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
  await form.getByRole('button', { name: 'Save bookmark' }).click();
  await expect(popup.getByRole('heading', { name: 'Saved to your bookmarks' })).toBeFocused(SLOW);
  await expect(popup.getByRole('link', { name: 'Open bookmarks' })).toHaveAttribute(
    'href',
    'https://solid-suite.vercel.app/bookmarks',
  );
  // Nothing about the save reached the page. (Losing window focus is not ours to hide.)
  expect(seen.filter((what) => what !== 'blur' && what !== 'focus')).toEqual([]);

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
  await selection.getByRole('button', { name: 'Remove bookmark' }).click(SLOW);
  await expect(selection.getByRole('heading', { name: 'Bookmark removed' })).toBeFocused(SLOW);
  expect(await mine()).toEqual([]);
  await selection.getByRole('button', { name: 'Undo' }).click();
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
  await window.getByRole('button', { name: 'Save recipe' }).click();
  await expect(window.getByRole('heading', { name: 'Saved to your recipes' })).toBeVisible(SLOW);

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
  await form.getByRole('button', { name: 'Save event' }).click();
  await expect(panel.getByRole('heading', { name: 'Saved to your calendar' })).toBeVisible(SLOW);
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
  const acl = await fetch(`${folder}.acl`, {
    method: 'PUT',
    headers: { 'content-type': 'text/turtle' },
    body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.
<#owner> a acl:Authorization; acl:agent <${WORK_WEBID}>; acl:accessTo <${folder}>; acl:default <${folder}>;
  acl:mode acl:Read, acl:Write, acl:Control.
<#all> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${folder}>; acl:default <${folder}>;
  acl:mode acl:Read.`,
  });
  expect([rules.status, acl.ok]).toEqual([200, true]);
  // The form still says it is private: the save must stop and show what changed.
  await form.getByRole('button', { name: 'Save event' }).click();
  await expect(form.getByText(/^More people may be able to see/)).toBeVisible(SLOW);
  await expect(form.getByText('Anyone can see this calendar.')).toBeVisible(SLOW);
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
  await again.close();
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
