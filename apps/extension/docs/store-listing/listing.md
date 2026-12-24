<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
# Solid — store listing draft

**DRAFT — pending Jesse Wright's review. Preparation only; do not submit or publish.**

## Name

Solid

## Short description

Save bookmarks, recipes and events from any page to your own Solid pod, and sign in to Solid apps with one account.

## Detailed description

Save what you find on the web to a place you own. Solid keeps your bookmarks, recipes and
events in your own data store, called a pod, where any app you choose can use them.

- Save the page you are on from the toolbar, the side panel, the right-click menu or
  Alt+Shift+S. Check the title, add a note and tags, then save.
- Save a recipe with its ingredients and steps, or an event to your calendar, when the page
  describes one.
- Save a link without opening it, or keep the words you selected as a note.
- See when a page is already saved, and undo a save straight away.

Keep your Solid accounts together in your browser and choose what you share with each site.
Solid lets you keep your account and data with providers you choose. This extension connects
supported websites to those accounts after you approve access.

- Sign in by choosing your provider. Add up to eight accounts, give them useful names, and choose a default account.
- Choose which account a site can use. Your work and personal sites can use different accounts
  at the same time.
- Review a site's request before sharing. The approval window shows the account, the data
  requested, the actions allowed, and when access ends.
- Open the side panel to see sites with access, review their permissions, shorten access,
  change the connected account, or revoke access. Changing an account requires fresh approval
  before the site can read that account's data.
- Fill contact and address forms from your profile. Click the small button on a form field,
  or right-click it, review the exact values in an extension window, and choose what to fill.
  Nothing is filled or submitted without your choice, and password and payment fields are
  never touched.
- Use the toolbar menu for quick account controls, or keep the side panel open while browsing.
- Remove an account from the extension when you no longer want to use it here.

Signing in does not automatically share your account with every website. A site receives
your account address and approved data only after you give it access. Sign-in tokens and
private security keys stay inside the extension's background storage.

Saving needs only a Solid account, which several providers offer free. Sharing your account
with a website needs a website that supports Solid. This extension does not create an account
or host your data. Removing an account from the extension leaves the account and
its files with your provider.

There are no analytics, advertisements, or sales of your data.

## Category

Productivity

## Single purpose statement

Connect the browser to a person's own Solid accounts: save pages to their data store, and
control which account and data each supported website can access.

## Screenshots

The five captures below are committed in [`screenshots/`](screenshots/) as **1280 × 800 PNGs**.
`e2e/tests/screenshots.spec.ts` produces them from the two seeded local demonstration accounts
(Alex Wilder and Morgan Chen on `localhost`); they contain no real account or data. Each shows
the extension page itself, without browser window chrome. Regenerate them after a UI change,
from `apps/extension`:

```sh
pnpm run build
CAPTURE_STORE_SCREENSHOTS=1 pnpm exec playwright test --config e2e/playwright.config.ts screenshots.spec.ts
```

Without that variable the spec is skipped, so a normal E2E run never rewrites the files.
Jesse must review the captures and captions before submission.

| File | Surface and state | Caption |
|---|---|---|
| `01-sign-in.png` | Toolbar popup with the providers to choose from and the pin reminder | Choose your provider to sign in. |
| `02-save-page.png` | Toolbar popup on a recipe page, with the recipe ready to check and save | Save pages, recipes and events to your own pod. |
| `03-approve-access.png` | Access approval window with the account picker, requesting site, selected data, allowed actions, and expiry | Choose what to share and which account to use. |
| `04-sites-with-access.png` | Side panel with two sites bound to different accounts; expand one site's access details | Review each site's access in one place. |
| `05-revoke-access.png` | Side panel with the “Revoke site access?” confirmation open | Stop a site's access whenever you choose. |

## Review before use

Jesse must approve the wording, category, and screenshots, and supply the final public
privacy-policy URL and support contact. This folder does not submit a store listing.
