<!-- AUTHORED-BY Claude Opus 5.6 -->
# Releasing the phone app

The code, icons, store text and build workflow are ready. What remains needs the owner's accounts,
keys or decisions. The steps are in the order they block each other.

Identifiers, which can't change after the first upload:

| | |
| --- | --- |
| App, both stores | `org.jeswr.suite` |
| iOS share extension | `org.jeswr.suite.share` |
| iOS notification service | `org.jeswr.suite.push-service` |
| iOS App Group | `group.org.jeswr.suite` |

## 1. Decide before the first upload

- **Privacy policy.** Both stores require one that covers everything in
  [data-safety.md](data-safety.md). The suite's `/privacy` page does, but it gives no way to contact
  us: add an address, and have it read by whoever answers for the app legally.
- **A support contact.** Google Play publishes an email address. The App Store needs a support page.
- **Chat is left out of the first release**, decided by the owner on 24 December 2026. The phone build
  leaves it out by default (`NEXT_PUBLIC_SUITE_WITHOUT` in `apps/suite/scripts/native-settings.mjs`),
  and a link to a conversation offers to open the web suite. Both stores have rules for apps where
  people message each other
  ([App Store guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content),
  [Google Play's user-generated content policy](https://support.google.com/googleplay/android-developer/answer/9876937)).
  Chat can report a message and block its author, and reports go to whoever runs the conversation.
  Before a release includes Chat, it also needs:
  - someone who answers reports in good time, at an address the app publishes (both stores hold the
    developer responsible, not the pod's provider);
  - terms of use that a person accepts before they post (Google Play);
  - a way to filter objectionable content before it is posted (App Store);
  - its line back in the store description, and a note telling App Review where to report and block.
- **Account deletion.** Settings › Account links to the provider's page. Both stores accept
  deletion on a website; Google also wants the link in its form. Check that the provider the app
  suggests by default has such a page.
- **Repeated web content.** Apple turns down apps that are only a website (guideline 4.2). The
  release build carries the suite inside the app and adds sharing, unlocking, files and shortcuts.
  The review notes in [listing.md](listing.md) can point to these if Apple asks.

## 2. Accounts

1. [Google Play Console](https://play.google.com/console/signup): a one-off fee and identity
   check. A new personal account must also run a closed test with at least 12 people for 14 days
   before it can publish.
2. [Apple Developer Program](https://developer.apple.com/programs/enroll/): a yearly fee.

## 3. GitHub environment

In the repository's **Settings › Environments**, create `mobile-release`. Limit it to the `main`
branch, and add yourself as a required reviewer. Put the secrets below in this environment, not in
the repository, so no other workflow can read them.

## 4. Android signing

1. Make an upload key on your own computer, and keep the file and passwords in a password manager:

   ```sh
   keytool -genkeypair -v -keystore suite-upload.keystore -alias suite-upload \
     -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Add these environment secrets:

   | Secret | Value |
   | --- | --- |
   | `ANDROID_KEYSTORE_BASE64` | `base64 < suite-upload.keystore` |
   | `ANDROID_KEYSTORE_PASSWORD` | The keystore password |
   | `ANDROID_KEY_ALIAS` | `suite-upload` |
   | `ANDROID_KEY_PASSWORD` | The key password. The same as the keystore's unless you chose otherwise |
   | `ANDROID_GOOGLE_SERVICES_JSON` | Optional: Firebase's `google-services.json`, only for push |

3. When you create the app in Play Console, accept **Play App Signing**. Google then holds the key
   phones check, and a lost upload key can be replaced.

## 5. iOS signing

1. In [Identifiers](https://developer.apple.com/account/resources/identifiers/list), register the App
   Group and the three app IDs above. Give the app App Groups, Keychain Sharing and Push
   Notifications; the share extension App Groups; and the notification service App Groups and
   Keychain Sharing. (Keychain Sharing may not be listed. Xcode adds it from the entitlements.)
2. Register at least one iPhone or iPad under **Devices**. Automatic signing can't make a
   development profile for a team with none.
3. In [App Store Connect](https://appstoreconnect.apple.com/), create the app with bundle ID
   `org.jeswr.suite`.
4. Under **Users and Access › Integrations**, make a team API key with the Admin role, which cloud
   signing needs. The file downloads once.
5. Add these environment secrets:

   | Secret | Value |
   | --- | --- |
   | `APP_STORE_CONNECT_KEY` | The whole contents of the `.p8` file |
   | `APP_STORE_CONNECT_KEY_ID` | The key's ID |
   | `APP_STORE_CONNECT_ISSUER_ID` | The issuer ID shown above the keys |
   | `APPLE_TEAM_ID` | The ten-character team ID from the membership page |

Each run may create a development certificate named "Created via API". Apple limits how many a team
has, so delete old ones if a run says the limit is reached.

## 6. Build

Run **Actions › mobile-release › Run workflow** from `main`. Give a version name such as `1.0.0` and
a version code higher than any uploaded before. Both platforms use the same code. If a secret is
missing the run stops at its first step and names it.

The run saves the files as artifacts for 14 days. The repository is public, so any signed-in GitHub
user can download them; they hold no secrets.

| Platform | File | Send it with |
| --- | --- | --- |
| Android | `app-release.aab` | Play Console, starting with internal testing |
| Android | `app-release.apk` | Nothing: install it on your own phone to try the release |
| Android | `mapping.txt` | Play Console, so crash reports show real names |
| iOS | `*.ipa` | Apple's [Transporter](https://apps.apple.com/app/transporter/id1450874784) app, then TestFlight |

To build Android locally, set `SUITE_KEYSTORE_FILE` (an absolute path), `SUITE_KEYSTORE_PASSWORD`,
`SUITE_KEY_ALIAS`, `SUITE_KEY_PASSWORD`, `SUITE_VERSION_NAME` and `SUITE_VERSION_CODE`, sync with
`SUITE_MODE=bundled`, and run `./gradlew bundleRelease` in `android/`. Without the keystore file the
build is unsigned.

## 7. Check on real phones

Automated tests run on an emulator and a simulator, and only on debug builds. Try the release build
on an Android phone and an iPhone:

- Launch in light and dark: no white flash between the splash and the first page.
- The home screen icon, including Android's themed icon and iOS's dark and tinted ones.
- All four icon shortcuts, with the app closed and with it open.
- Sign in, close the app, and unlock it again.
- Share a photo into the app, save a file out of it, and take a photo from a file picker.

## 8. Store pages

1. Paste the text from [listing.md](listing.md).
2. Fill in Google's data safety form from [data-safety.md](data-safety.md) and Apple's privacy
   questions from [privacy-labels.md](privacy-labels.md).
3. Take screenshots on the release build with a test account that holds only made-up data. Apple
   needs a 6.9-inch iPhone set and, because the app runs on iPad, a 13-inch iPad set. Google needs at
   least two phone screenshots and a 1024 × 500 feature graphic.
4. Fill in the age rating forms. Say that people can share things with each other and that the app opens
   web content the person chooses. A release with Chat must also say that people can message each
   other.
5. Give both stores a test account with a provider, and paste the review notes. A reviewer who
   can't sign in will reject the app.

## Push notifications

Push is off in every build until someone deploys the relay in `apps/notification-relay`, creates a
Firebase project and an APNs key, and sets the repository variable `PUSH_RELAY_URL`. The first
release can go out without it.

## Before every release

- Raise the version code.
- Read [data-safety.md](data-safety.md) against what changed since the last release.
- Check the encryption answer. `ITSAppUsesNonExemptEncryption` is false because the app encrypts only
  with what the system provides (TLS, CryptoKit, the Keychain and WebKit's Web Crypto). A library
  that brings its own cipher changes the answer.
