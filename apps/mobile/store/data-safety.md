<!-- AUTHORED-BY Claude Opus 5.6 -->
# Google Play data safety answers

Derived from the code on the date of the last commit to this file. Google counts data as
"collected" when the app sends it off the phone, whoever receives it, and as "shared" when it goes
to a third party. It leaves out data a person sends somewhere by their own clear action, and
data handled by a service provider for the developer.

## What the app sends, and where

| What | Where it goes | When | In the code |
| --- | --- | --- | --- |
| Everything saved in the suite: documents, files, photos, contacts, events, messages and so on | The person's own provider | When they save | `packages/storage-client` |
| Sign-in | The person's provider, on its own page in the system browser | When they sign in | `packages/pod-auth`, `SuiteAuthSessionPlugin` |
| Feedback answers, app version, browser engine, and a name and email address if given | The Solid Suite team: a private GitHub repository | When they press Submit | `apps/suite/src/feedback` |
| Answers in the guided feedback interview | Anthropic, which writes the next question | As each answer is sent; the page says so first | `apps/suite/src/app/api/feedback/turn` |
| The account's web address (WebID), the storage and topic addresses to watch, this installation's push token and public keys | The push relay, then Google or Apple to deliver | Only when notifications are turned on, and only in a build with a relay | `apps/notification-relay`, `src/push.ts` |
| Imports from services such as GitHub or Spotify | Between the phone and that service, in some cases through a small server that exchanges the sign-in code | When a person connects one | `packages/pod-connectors` |

There are no analytics, advertising or crash-reporting libraries in the app. The release build does
include Firebase Messaging, which registers with Google only after notifications are turned on
(token auto-initialisation is off in the manifest).

## Form answers

| Question | Answer |
| --- | --- |
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected encrypted in transit? | Yes. The app loads and sends over HTTPS only |
| Which methods of account creation does your app support? | The app links to the provider's sign-up page. Choose "Other" and describe it that way |
| Link to delete an account | The provider's account page. See [RELEASING.md](RELEASING.md): Google asks for a link that works without the app |

Data types to declare. None is used for advertising, tracking or personalisation, and none is
sold or shared.

| Type | Collected | Required or optional | Purpose |
| --- | --- | --- | --- |
| Personal info: name | Yes | Optional | App functionality |
| Personal info: email address | Yes | Optional | App functionality |
| Personal info: user IDs | Yes | Optional | App functionality |
| Files and docs | Yes | Optional | App functionality |
| Photos and videos | Yes | Optional | App functionality |
| Audio files: other audio files | Yes | Optional | App functionality |
| Calendar events | Yes | Optional | App functionality |
| Contacts | Yes | Optional | App functionality |
| Messages: other in-app messages | Yes | Optional | App functionality |
| Health and fitness | Yes | Optional | App functionality |
| App activity: other user-generated content | Yes | Optional | App functionality |
| Device or other IDs (only in a build with a push relay) | Yes | Optional | App functionality |

Contacts and calendar events here are the ones a person types or imports into the suite. The app
has no permission to read the phone's own address book or calendar.

Declaring pod data is the cautious reading. The provider is chosen by, and answers to, the person
rather than us, so there is a case that it is not our collection. Declaring it cannot mislead
anyone, and leaving it out could.

## Permissions

| Permission | Why |
| --- | --- |
| `INTERNET` | Reaching the pod |
| `USE_BIOMETRIC` | Unlocking the saved sign-in |
| `POST_NOTIFICATIONS` | Notifications, asked for when they are turned on |
| `RECEIVE_BOOT_COMPLETED` | Showing notifications that arrive before the phone is unlocked |

Google's libraries add a few normal permissions of their own; read the merged manifest of the
release build before filling in the form. The app asks for no camera, microphone, location,
contacts or storage access.
