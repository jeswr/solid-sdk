<!-- AUTHORED-BY Claude Opus 5.6 -->
# App Store privacy answers

The same facts as [data-safety.md](data-safety.md), in Apple's terms. Apple counts data as collected
when it leaves the phone and "you and/or your third-party partners" can read it for longer than the
request needs. A pod is held by a provider the person chose and has their own agreement with, so
what is saved there is not collected by us.

That reading depends on us not running the provider. If a release points sign-up at a provider we
run, everything a person can store must be declared too, here and in
`ios/App/App/PrivacyInfo.xcprivacy`.

**Do you or your third-party partners collect data from this app?** Yes.

| Data type | Why we have it | Linked to the person | Tracking | Purpose |
| --- | --- | --- | --- | --- |
| Contact info: name | Feedback, if they give one | Yes | No | App functionality |
| Contact info: email address | Feedback, if they give one | Yes | No | App functionality |
| User content: customer support | The feedback itself | Yes | No | App functionality |
| Diagnostics: other diagnostic data | App version and browser engine, sent with feedback | Yes | No | App functionality |
| Identifiers: user ID | WebID, for push notifications | Yes | No | App functionality |
| Identifiers: device ID | Push token and installation ID | Yes | No | App functionality |
| Other data | Addresses of the inbox and chats to watch for push | Yes | No | App functionality |

The last three apply only to a build with a push relay. No relay is deployed yet. The privacy
manifest lists them already because push code ships in every build; the App Store answers can leave
them out until a relay exists.

## Privacy manifests

| Target | Collects | Required-reason APIs |
| --- | --- | --- |
| App | The table above | User defaults `CA92.1` (the app's own settings), file timestamps `C617.1` (cleaning its own staged files), system boot time `35F9.1` (measuring elapsed time) |
| Share extension | Nothing: it copies the shared item to the app on the phone | None |
| Notification service | Nothing: it decrypts a notification on the phone | None |

Capacitor ships its own manifest. In Xcode, **Generate Privacy Report** on the archive shows
them combined; read it before each submission.
