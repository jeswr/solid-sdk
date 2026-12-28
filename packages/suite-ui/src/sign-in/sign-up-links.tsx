// AUTHORED-BY Claude Opus 5.6
"use client";
import { useSignInText } from "./messages.js";
import { safeHref } from "./model.js";
import type { SignInProvider } from "./types.js";

/** Each provider's sign-up page, or its website where no sign-up page is known. */
export function SignUpLinks({ providers }: { providers: readonly SignInProvider[] }) {
  const text = useSignInText();
  return (
    <ul className="su-sign-in-providers">
      {providers
        .filter(({ signInOnly }) => !signInOnly)
        .map((provider) => (
          <li key={provider.id}>
            <a
              href={safeHref(provider.signUpUrl) ?? safeHref(provider.issuer)}
              target="_blank"
              rel="noopener noreferrer"
            >
              {provider.name}
              <span className="suite-sr-only"> ({text("newTab")})</span>
            </a>
          </li>
        ))}
    </ul>
  );
}
