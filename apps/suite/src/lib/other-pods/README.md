<!-- AUTHORED-BY Claude Opus 5.6 -->
# Items in other people's pods

What an app needs to open something that someone else shared, by its address:

- `address.ts` `mayOpenAddress`: whether the link may be followed at all. Ask before any request.
- `transport.ts` `sharedTransport`: the fetch to read (or save) it with. Nothing identifies the
  reader until they agree, address by address, through `components/open-shared-link.tsx`.
- `agreements.ts`: what the person agreed to there, kept on this device for their account until
  sign-out. Give `OpenSharedLink` a `keep` with the item the addresses belong to. Only exact
  addresses on the item's own origin are kept; a page that needs a folder (a calendar and its
  events, a Drive folder) is asked again after each load. `sharedTransport` reads the list before
  every request. Call `nameAgreement` once the item has opened, for Settings > Account, and
  `withdrawAgreement` where the person removes the item from a list.
- `opened-items.ts`: this device's list of what was opened, so it can be found again. Register
  each app's key in `lib/session/device-storage.ts`, so that signing out removes it.
- `components/other-pod-failure.tsx` `OtherPodFailure`: what the page says when it didn't open.
- `components/opened-from-others.tsx` `OpenedFromOthers`: the list, with a way to forget each.
- `apps/drive/state/foreign-owner.ts` `useForeignOwner`: the name the other pod gives its owner.
  That pod can claim any name, so always show its host beside it.
