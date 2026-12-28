<!-- AUTHORED-BY Claude Opus 5.6 -->
# Submitting: what only Jesse can do

Everything else is prepared. Nothing has been submitted and no account has been created.

## Decide first

| Choice | Recommendation |
|---|---|
| Name | Change "Solid" to **Pod Companion for Solid**. One common word that is also a project's name invites a refusal for impersonation or for not saying what the item does. Edit `name` in `src/manifest.json`. Search both stores for the name first: that has not been done. |
| Privacy policy address | Use the file on GitHub: `https://github.com/jeswr/solid-sdk/blob/main/apps/extension/docs/store-listing/privacy-policy.md`. It is public once this is merged. A page on your own site would look better and can replace it later. |
| Contact in the policy | An address you read. Put it and the date into the two marked places in [privacy-policy.md](privacy-policy.md). |
| Support address | `https://github.com/jeswr/solid-sdk/issues` |

## Then

1. [ ] Merge, then take the two zips from the `extension-store-zips` artifact of the **extension**
   workflow on `main` (or run `pnpm run package:store` in `apps/extension`).
2. [ ] Make a test account at solidcommunity.net for the reviewers. Save one bookmark with it.
   Put its name and password only in the stores' forms, never in this repository.
3. [ ] **Chrome.** Register at the [developer dashboard](https://chrome.google.com/webstore/devconsole):
   turn on 2-step verification, accept the agreement, pay the registration fee.
   - [ ] New item: upload `solid-extension-chrome-….zip`.
   - [ ] Store listing: paste from [listing.md](listing.md), add the five screenshots and two tiles.
   - [ ] Privacy: paste from [permission-justifications.md](permission-justifications.md), read each
     certification before you tick it, add the policy address.
   - [ ] Test instructions: paste the reviewer notes with the test account.
   - [ ] Submit, with publishing held until you press the button.
4. [ ] **Edge.** Register at Partner Center (linked from Edge's publishing steps, below).
   Upload `solid-extension-edge-….zip`, then paste the same texts, the search terms, the logo and
   the reviewer notes.
5. [ ] From Chrome's Package tab, copy the public key and send it to Claude. The settings page's
   "document" sign-in mode is tied to an extension ID, and the store gives a new one. The default
   mode works without this.

Expect days, and possibly weeks: Chrome says broad site access and new publishers take longer.
Edge says up to seven working days.

## Where the rules come from

Read on 24 December 2026, some as stored copies: Chrome's [listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing),
[images](https://developer.chrome.com/docs/webstore/images),
[privacy](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy),
[review](https://developer.chrome.com/docs/webstore/review-process) and
[policies](https://developer.chrome.com/docs/webstore/program-policies/policies); Edge's
[publishing steps](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension) and
[policies](https://learn.microsoft.com/en-us/legal/microsoft-edge/extensions/developer-policies).
