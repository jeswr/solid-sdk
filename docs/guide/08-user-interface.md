<!-- AUTHORED-BY Claude Opus 5.5 -->
<!-- AUTHORED-BY Codex GPT-6 -->

# 8. The user interface

Suite apps share one look so they feel like one product. Three packages provide it. None of them
knows about sign-in or storage: you pass them values and callbacks.

| Package | Use it for |
| --- | --- |
| `@jeswr/suite-ui` | Design tokens (colour, type, spacing, density) as CSS and TypeScript, bundled fonts, and shared React building blocks such as the shell, navigation, collections and date inputs |
| `@jeswr/app-shell` | React chrome: theme provider and toggle, account menu, feedback button, error boundary |
| `@jeswr/solid-elements` | The same chrome as framework-free web components, with React wrappers |

Read the [app-shell](../../packages/app-shell/SKILL.md) and
[solid-elements](../../packages/solid-elements/SKILL.md) skills before using them.

## Rules that keep apps consistent

- **Use the tokens.** Import `@jeswr/suite-ui`'s styles in the documented order and use its
  variables. Do not hard-code colours. `pnpm check:tokens` and `pnpm check:contrast` guard the
  token set, including contrast in light and dark themes.
- **Support light, dark and system themes.** Wrap the app in `ThemeProvider` and add
  `themeScript()` to the document head so the first paint is in the right theme.
- **Bundle fonts locally.** `pnpm run check:local-fonts` rejects remote font loading.
- **Do not restyle the shared components' own tokens**, and scope any filled-button styles to your
  own forms, so your CSS does not leak into the shared chrome.
- **Use real links for navigation.** The
  [accessible-html-links skill](../../skills/accessible-html-links/SKILL.md) has the rules.
- **Show empty, loading, error and saving states** with the shared components. Show friendly error
  text and keep raw errors for logs.
- **Check three widths.** Screenshot new screens at 375, 768 and 1280 pixels, in light and dark.

## The sign-in screen

Use `SignInCard` from `@jeswr/suite-ui/sign-in` for the sign-in screen, wired to `auth.login` as
chapter 3 shows. It draws the account list when accounts are remembered, then the WebID field,
provider buttons, "Other provider", and a footer for newcomers. The shared components render the
account menu once someone is signed in.

## Save preferences

For a setting such as a collapsed sidebar, use `createPreferences` from
`@jeswr/suite-sdk/preferences`. Call it once per signed-in session with the existing
`storage`, `typeIndex` and `webId`. It returns a hook. In a component, call
`usePreferences('rail', schema, { collapsed: false })` with a schema whose `parse`
validates the value. Render `value`, `loading`, `pending` and `error`. Use `set` to
change the value. Settings must be JSON and fit in 64 KiB per key.

- **Solid.** The store finds the preferences directory through `pim:preferencesFile` or
  the Type Index and uses `suite/<key>.json`. On WAC it can create a missing owner-only
  ACL for the suite folder. It leaves existing ACLs unchanged, including shared ones.
- **ACP and LWS.** Supply a trusted, idempotent `ensureOwnerOnly(url, signal)` that
  provisions or verifies private access to the folder and its descendants. Without a
  supported access check the store reports `unsupported-access`. On LWS, typed links
  and listings identify the actual server-assigned files. Without a profile pointer,
  discovery needs a working Type Index lookup.
- **Offline.** The store keeps the latest pending value per key separately from the
  [write outbox](06-live-updates-and-offline.md#work-offline). Awaiting `set` can leave
  delivery pending. It retries on reconnect, on mount or through `usePreferences.flush()`.
  Pending values are scoped to WebID and storage root. Without IndexedDB they last only
  in memory. Call `usePreferences.dispose()` on sign-out or session replacement.

See the [sidebar example](../../packages/suite-sdk/README.md#preferences-sdk-app-11)
and [preferences tests](../../packages/suite-sdk/src/preferences/preferences.test.ts).

## Show what the pod can do

Use `features` ([chapter 4](04-reading-and-writing.md)) or `useCapabilities()` in React.
Keep optional controls hidden until the required feature is available. Explain permission
errors separately when a server supports an action but refuses this user.

Next: [testing](09-testing.md).
