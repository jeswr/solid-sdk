// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (fallback reasons; no raw error text)
// AUTHORED-BY Claude Opus 5.5
//
// App — shared sign-in and chrome around the local Inbox. Pod reads receive
// pod-auth's bounded fetch explicitly; global fetch stays public. Mailbox discovery
// uses the Type Index, falling back to mail/folders/inbox.ttl with a visible note.
import { publicFetch } from "@jeswr/app-session";
import { EnvLoginScreen, SessionGate, useSession } from "@jeswr/app-session/react";
import { AppFrame, AppMain, useSessionResource } from "@jeswr/app-shell";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { Inbox } from "@jeswr/pod-mail/ui";
// SOLID-ELEMENTS PILOT (#115): the framework-agnostic W3C Web Components consumed
// through the @lit/react adapter. <Loading> is a Lit custom element (spinner +
// polite-live label, prefers-reduced-motion aware) wrapped by @lit/react's
// createComponent. It themes itself from the SAME app-shell OKLCH tokens as the rest
// of the chrome: its shadow-DOM styles read `--jeswr-*`, which fall back through the
// shadow boundary to app-shell's `--primary` / `--border` / `--muted-foreground`
// (set by styles.css and flipped by the `.dark` class), so it follows light/dark for
// free with no extra wiring. (COMPLEMENTS app-shell — it does not replace the React
// chrome components above.) Plain Vite/CSR React has no SSR step, so the client-only
// custom elements need no mount-gating here.
import { Loading } from "@jeswr/solid-elements/react";
import { conventionalMailbox, type DiscoveredMailbox, discoverMailbox } from "./mailbox-discovery";

export const FEEDBACK_REPO = "jeswr/pod-mail";
export const FEEDBACK_APP_NAME = "Pod Mail";

interface Discovery {
  mailbox: DiscoveredMailbox;
  /** True when the lookup itself failed and the conventional location is a guess. */
  failed: boolean;
}

export function App() {
  const { session, logout, fetch, verifiedStorages } = useSession();
  // Discover the inbox mailbox document once a session exists; re-runs when the session
  // changes. The result is held together with the session it was discovered for, so a
  // render that already carries the next account never sees the previous account's mailbox,
  // and a slow earlier discovery cannot overwrite a newer one.
  const discovery = useSessionResource(
    session,
    async (s): Promise<Discovery> => {
      // No storage address: nothing is shown and nothing is read (sst-u4mu).
      if (s.podRootIsFallback) return { mailbox: conventionalMailbox(s.podRoot), failed: false };
      // Read the profile and Type Index through the session credential boundary.
      const { dataset } = await fetchRdf(s.webId, { fetch });
      // An index is read with the session fetch only inside a storage verified for this account.
      return {
        mailbox: await discoverMailbox(
          s.webId,
          s.podRoot,
          dataset,
          fetch,
          publicFetch,
          verifiedStorages,
        ),
        failed: false,
      };
    },
    // Discovery failed entirely (e.g. the profile re-fetch threw before discoverMailbox could
    // apply its own fallback). Fall back to the conventional inbox document AND surface the
    // warning, so the user is never stranded without an <Inbox> to render. The error's own
    // text (status lines, parser messages) stays out of the page.
    (s): Discovery => ({ mailbox: conventionalMailbox(s.podRoot, "unreadable"), failed: true }),
    [fetch, verifiedStorages],
  );
  const mailbox = discovery?.mailbox ?? null;
  const discoveryError = discovery?.failed ?? false;

  return (
    <SessionGate
      appName="Pod Mail"
      login={<EnvLoginScreen appName="Pod Mail" env={import.meta.env} />}
      renderLoading={(label) => <Loading label={label} />}
    >
      {({ session }) => (
        <AppFrame
          appName="Pod Mail"
          feedback={{ repo: FEEDBACK_REPO, appVersion: __APP_VERSION__ }}
          session={session}
          onSignOut={logout}
          // Without a storage address Mail has no mailbox of the person's to open: it shows
          // nothing rather than reading the WebID's origin and then asking a signed-in person
          // to log in (sst-u4mu).
          storageNote={{ product: "Mail", kind: "messages", requiresStorage: true }}
        >
          {session.podRootIsFallback ? null : (
            <>
              {/* One note at a time: when discovery threw, the alert already explains
                  the conventional-location fallback. */}
              {mailbox?.isFallback && !discoveryError ? <FallbackNote mailbox={mailbox} /> : null}
              {discoveryError ? (
                <p className="app-note app-note-error" role="alert">
                  Mail could not look up your mailbox; reading the conventional inbox location
                  {mailbox ? (
                    <>
                      {" "}
                      (<code>{mailbox.mailboxUrl}</code>)
                    </>
                  ) : null}
                  .
                </p>
              ) : null}
              <AppMain value={mailbox} loading={<Loading label="Locating your mailbox…" />}>
                {(mailbox) => (
                  <Inbox
                    key={session.webId}
                    mailboxUrl={mailbox.mailboxUrl}
                    title="Your inbox"
                    fetch={fetch}
                  />
                )}
              </AppMain>
            </>
          )}
        </AppFrame>
      )}
    </SessionGate>
  );
}

function FallbackNote({ mailbox }: { mailbox: DiscoveredMailbox }) {
  // "Nothing registered" is wrong when the index could not be read at all.
  let why = "No schema:EmailMessage entry was found in your Type Index";
  if (mailbox.reason === "unreadable")
    why = "Mail could not read your Type Index, so a registered mailbox may be missing";
  else if (mailbox.reason === "outside")
    why =
      "Your Type Index registers schema:EmailMessage outside your pod, which Mail does not open";
  return (
    <p className="app-note" role="note">
      {why}; reading the conventional inbox location (<code>{mailbox.mailboxUrl}</code>).
    </p>
  );
}
