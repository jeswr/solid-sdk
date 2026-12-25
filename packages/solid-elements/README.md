<!-- AUTHORED-BY Codex GPT-5 -->
<!-- AUTHORED-BY Codex GPT-6.1-Sol -->

# @jeswr/solid-elements

Framework-independent Lit web components for shared Solid application chrome and status UI.

The root package is presentation-only: hosts provide state through properties and listen for
`CustomEvent`s. Optional React wrappers and a legacy authentication adapter use separate subpaths.

> Security-critical surfaces such as login and feedback remain host-controlled. Prefer
> `@jeswr/solid-auth-core` for new shared authentication logic.

## Install

```sh
npm install github:jeswr/solid-elements#main
```

For React wrappers, also install `react`, `react-dom`, and the optional peers listed for the
`./react` entry. The `./auth` entry requires all of its declared optional auth peers.

## Minimal usage

```js
import "@jeswr/solid-elements";

const menu = document.createElement("jeswr-account-menu");
menu.name = "Ada Lovelace";
menu.webId = "https://id.example/profile#me";
menu.addEventListener("sign-out", () => signOut());
document.body.append(menu);
```

Or use the registered tags directly:

```html
<jeswr-theme-toggle></jeswr-theme-toggle>
<jeswr-loading label="Loading profile"></jeswr-loading>
<jeswr-saving-indicator state="saved"></jeswr-saving-indicator>
```

## Key API

- Components: `jeswr-theme-toggle`, `jeswr-account-menu`, `jeswr-feedback-button`,
  `jeswr-login-panel`, `jeswr-empty-state`, `jeswr-error-state`, `jeswr-loading`, and
  `jeswr-saving-indicator`.
- Events: `theme-change`, `sign-out`, `feedback-submit`, `session-change`, `login`, `logout`.
- React wrappers: `@jeswr/solid-elements/react` (client-only under SSR frameworks).
- Optional auth adapter: `createReactiveAuthController` from `@jeswr/solid-elements/auth`.
- Theme and feedback helpers are exported from the root.

## Proactive resource origins

`deriveProactiveAllowedOrigins` from `@jeswr/solid-elements/auth` derives the proactive
credential boundary from `podRoot`, `extraOrigins`, and the WebID origin. Set
`includeWebIdOrigin: false` when the WebID document is not served by the pod. Passing
`issuer` does not add its origin by default; `includeIssuerOrigin: true` explicitly opts in.
A pod on the issuer origin stays allowed through `podRoot`.

`computeAllowedOrigins` keeps its separate default of including the issuer origin. See the
[proactive API behavior report](./etc/proactive-fetch.api.md) for the helper's contract.

The adapter's `login()` rejects with `ProviderNotIdentifiedError` when the provider's answer does not
name, in `iss` (RFC 9207), the issuer the sign-in was started with. Its message tells the person what to do.

## Login panel field label

Set `webid-label` on `<jeswr-login-panel>` or its reflected `webIdLabel` string property
to customize the sign-in field label. The default remains `Your WebID`. The value renders
as plain text, never HTML, and the wrapping label supplies the input's accessible name.
The host must also set the panel's `controller` property to show the sign-in form.

```html
<jeswr-login-panel webid-label="Your account address"></jeswr-login-panel>
```

```js
panel.webIdLabel = "Your account address"; // Reflects to webid-label.
```

## Links

- [Source](https://github.com/jeswr/solid-elements)
- [Issues](https://github.com/jeswr/solid-elements/issues)
- [Custom Elements Manifest](./custom-elements.json)
- [Lit](https://lit.dev/)

## License

[MIT](./LICENSE) © Jesse Wright
