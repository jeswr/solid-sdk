<!-- AUTHORED-BY Codex GPT-6.1-Sol -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Store listing

The text to paste into the Chrome Web Store and Microsoft Edge Add-ons. It names no browser, so
the same words suit both. [submit.md](submit.md) is the order to do things in.

## Name

Solid

The stores read this from the package (`name` in `src/manifest.json`; the limit is 75 characters).
See the first choice in [submit.md](submit.md) before sending it.

## Short description

Save bookmarks, recipes and events from any page to your own Solid pod, and sign in to Solid apps with one account.

(Also read from the package; Chrome's limit is 132 characters.)

## Detailed description

Save what you find on the web to a place you own. This extension keeps your bookmarks, recipes
and events in your own Solid pod: a place for your things online that you control, where any app
you choose can use them.

Save
- Save the page you are on from the toolbar, the side panel, the right-click menu or Alt+Shift+S.
  Check the title, add a note and tags, then save.
- Save a recipe with its ingredients and steps, or an event to your calendar, when the page
  describes one.
- Save a link without opening it, or keep the words you selected as a note.
- See when a page is already saved, change or remove its bookmark there and then, and undo straight away.

Choose what sites can use
- Apps made for Solid can ask to use your pod. You see who is asking, for what and until when,
  and nothing is shared until you agree.
- Give each site the account you want it to know. Work and personal accounts can be used side by
  side, up to eight of them.
- See every site with access in one place. Shorten it, change the account or take it away.
- Fill contact and address forms from your profile. Pick a field, check the exact values, then
  choose Fill. Nothing is filled or sent on its own, and password, payment and one-time-code
  fields are never touched.

What you need
A Solid account. Several providers offer one free, and the extension links to one of them. The
extension does not create an account or store your pod: your provider does.

Your privacy
There are no analytics, no advertising and no sale of your data. Your pod's contents go between
your browser and the provider you chose. The extension reads a page only when you open the save
form for it, and looks for fields it could fill only while you are signed in.

An independent open-source project. It is not run by a Solid provider or by the Solid project.

## Category

Chrome: **Tools** (under Productivity). Edge: **Productivity**.

## Search terms (Edge only; at most 7 terms, 30 characters each, 21 words together)

solid pod, bookmarks, save recipe, save page, personal data, form filling, read later

## Single purpose

Connect your browser to your own Solid pod: save what you find on the web to it, and choose what
each site can use from it.

## Pictures

`e2e/tests/screenshots.spec.ts` makes all of them, and the toolbar icons, from the running
extension and `src/icons/mark.svg`:

```sh
pnpm run build
CAPTURE_STORE_SCREENSHOTS=1 pnpm exec playwright test --config e2e/playwright.config.ts screenshots.spec.ts
```

Each screenshot (1280 by 800) shows a real page of the extension beside a caption. The accounts
are invented. The captures run against servers on this computer, so their `localhost` addresses
are replaced with example ones before the picture is taken.

| File | Caption in the picture |
|---|---|
| `screenshots/01-save-page.png` | Save it somewhere that’s yours |
| `screenshots/02-approve-access.png` | You decide what a site sees |
| `screenshots/03-sites-with-access.png` | Every site, in one place |
| `screenshots/04-revoke-access.png` | Change your mind any time |
| `screenshots/05-sign-in.png` | Bring your own pod |

| File | Where it goes |
|---|---|
| `images/promo-small-440x280.png` | Small promotional tile, both stores. Optional, but Chrome ranks items without one lower. |
| `images/promo-large-1400x560.png` | Marquee tile (Chrome), large tile (Edge). Optional. |
| `images/edge-logo-300.png` | Edge's store logo. Chrome takes its icon from the package. |

## Notes for the reviewer

Chrome: the **Test instructions** tab. Edge: **Notes for certification**. Fill in the account.

> The extension needs a Solid account. Use this one: provider **https://solidcommunity.net**,
> user name **[test user]**, password **[test password]**.
>
> 1. Click the toolbar icon, choose solidcommunity.net and sign in. A window from the provider
>    opens; approve it.
> 2. Open any article, click the icon and choose Save bookmark. "Saved to your bookmarks"
>    appears, with Undo.
> 3. Open https://solid-suite.vercel.app/signin and choose "Use the Solid extension". A window
>    shows what the site asks for. Tick it and choose Share.
> 4. Right-click the toolbar icon and choose "Open Solid side panel". "Sites with access" lists
>    that site. Choose Revoke: the site loses access.
>
> The extension asks for access to all sites because a person's pod and sign-in provider can be
> at any address, and because any page can be saved. It loads no remote code.
