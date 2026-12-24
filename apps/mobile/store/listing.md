<!-- AUTHORED-BY Claude Opus 5.6 -->
# Store listing

Text to paste into Google Play Console and App Store Connect. The limits are the stores' own;
`test/release.test.ts` checks them. Say only what the app does today, and edit this file when that
changes.

## Name

```text name max=30
Solid Suite
```

## Short description (Google Play)

```text short max=80
Documents, files, calendar and tasks, saved with a provider you choose.
```

## Subtitle (App Store)

```text subtitle max=30
Your work, in your own space
```

## Full description (both stores)

```text full max=4000
Solid Suite is a set of everyday apps that share one place for your things. Write documents and spreadsheets, keep files and photos, plan your calendar, track tasks, take notes and look after your contacts.

Your things are saved in a pod: your own space, kept by a provider you choose. Solid Suite doesn't keep its own copy on a server. Other apps that work with Solid can use the same data if you let them.

WHAT YOU CAN DO
• Write documents, build spreadsheets and make slides
• Store, open and organise files
• Keep a calendar and task lists
• Take notes, save bookmarks and manage contacts
• Chat with other people who use Solid
• Search across your apps
• Share something with another person, and take that access away later

ON YOUR PHONE
• Send files, photos and links to Solid Suite from other apps
• Start a document or a task, or open search or your calendar, from the app's icon
• Unlock your saved sign-in with your face, fingerprint or screen lock
• Light and dark appearance, following your phone

BEFORE YOU START
Try it straight away with a demo pod that stays on your phone. To keep your own things, you need an account with a Solid provider: create one from the app, or sign in with one you already have. The provider's own terms and privacy notice cover how it stores your pod.

Solid Suite has no adverts and doesn't track you. Its source code is public.
```

## Keywords (App Store)

```text keywords max=100
solid,pod,documents,spreadsheet,files,calendar,tasks,notes,contacts,photos,privacy,office
```

## What's new (first release)

```text whatsnew max=500
The first release of Solid Suite for phones and tablets.
```

## Other fields

| Field | Value |
| --- | --- |
| Category | Productivity |
| Price | Free, no in-app purchases |
| Contains adverts | No |
| Website | https://solid-suite.vercel.app |
| Privacy policy | https://solid-suite.vercel.app/privacy (needs a contact address first; see [RELEASING.md](RELEASING.md)) |
| Support page and contact email | Owner to choose |
| Icon | `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon.png`; Google Play wants it resized to 512 × 512 |
| Google Play feature graphic (1024 × 500) and screenshots | Not made yet; see [RELEASING.md](RELEASING.md) |

## Notes for App Review

```text review max=4000
Solid Suite reads and writes a person's own Solid pod, so it needs an account with a Solid provider. To look around without one, choose "Try it with a demo pod" on the first screen: it holds made-up data and stays on the phone. For a real account, sign in with the test account given above: choose the provider named there, then enter its email and password on the provider's page.

In Chat, the menu of another person's message can report it or block its author. The demo pod shows both, but sending a report needs a real account.

Accounts belong to the provider, not to this app. Settings > Account links to the provider's own page for deleting one.

The camera and microphone are used only when you choose "Take Photo or Video" in the system file picker. Push notifications are off until you turn them on in Settings.
```
