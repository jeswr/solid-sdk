// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { useState } from "react";
import type { Registration } from "../auth/account.js";
import type { MigrationResult } from "../engine/index.js";
import { files } from "./leaving.js";
import { Places } from "./NewAccount.js";
import { podPath } from "./report-words.js";

/** What became of the choices about the new account. */
export interface AccountOutcome {
  added: Registration[];
  failed: Registration[];
  /** Absent when the profile was not to be changed. */
  profile?: boolean;
}

export function CopyAddress({ address, label }: { address: string; label: string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  return (
    <span className="copy-address">
      <code>{address}</code>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={() => {
          navigator.clipboard?.writeText(address).then(
            () => setState("copied"),
            () => setState("failed"),
          ) ?? setState("failed");
        }}
      >
        {state === "copied" ? "Copied" : "Copy"}
      </button>
      <span role="status" className="muted">
        {state === "failed" && "Copying did not work here. Select the address and copy it."}
      </span>
    </span>
  );
}

/** The new pod had no room left. */
export function PodFull({
  result,
  notTried,
  tooBig,
}: {
  result: MigrationResult;
  notTried: number;
  tooBig: number;
}) {
  const unshared = result.sharingLeft ?? [];
  const [failure] = result.failed;
  const first = failure?.sharing ? undefined : failure;
  return (
    <section className="notice error" aria-label="The new pod is full">
      <p>
        <strong>The new pod has no more room, so the move stopped.</strong>{" "}
        {files(result.copied.length)} arrived and can be used.{" "}
        {notTried > 0 && `${files(notTried)} ${notTried === 1 ? "was" : "were"} not tried. `}
        {tooBig > 0 && `${files(tooBig)} ${tooBig === 1 ? "was" : "were"} too big. `}
        Your old pod still has everything.
      </p>
      {first && (
        <p>
          The move stopped at <span className="report-path">{first.url}</span>, which did not fit.
        </p>
      )}
      {unshared.length > 0 && (
        <>
          <p>
            The sharing of {unshared.length.toLocaleString()}{" "}
            {unshared.length === 1 ? "item" : "items"} did not fit. For now only you can open{" "}
            {unshared.length === 1 ? "it" : "them"} in the new pod. Once there is room, share{" "}
            {unshared.length === 1 ? "it" : "them"} again there.
          </p>
          <details>
            <summary>Items that are not shared yet</summary>
            <ul>
              {unshared.slice(0, 100).map((url) => (
                <li key={url} className="report-path">
                  {url}
                </li>
              ))}
              {unshared.length > 100 && (
                <li>and {(unshared.length - 100).toLocaleString()} more</li>
              )}
            </ul>
          </details>
        </>
      )}
      <MakeRoom />
    </section>
  );
}

function MakeRoom() {
  return (
    <>
      <p>What you can do:</p>
      <ul>
        <li>Delete what you don’t need in the new pod, or ask its service for more room.</li>
        <li>Make a new plan and leave out some folders, or files that are very big.</li>
        <li>Choose a different service for your new pod.</li>
      </ul>
      <p>A new plan finds the files that already arrived and does not copy them again.</p>
    </>
  );
}

/** Some files were refused for their size, and everything else arrived. */
export function TooBig({ count }: { count: number }) {
  return (
    <section className="notice error" aria-label="Files that did not fit">
      <p>
        <strong>
          {files(count)} {count === 1 ? "is" : "are"} too big for the room that is left in your new
          pod, or for its service.
        </strong>{" "}
        Smaller files were still copied.
      </p>
      <MakeRoom />
    </section>
  );
}

/** Only the new owner can open these items, based on the final permission check. */
export function StillPrivate({
  urls,
  root,
  foldersWithKeptItems,
}: {
  urls: readonly string[];
  root: string;
  foldersWithKeptItems?: readonly string[] | undefined;
}) {
  const [limit, setLimit] = useState(200);
  const held = new Set(foldersWithKeptItems);
  // Keep the names that explain the result on the first page. Only
  // display addresses from the final check of who can open them.
  const items = held.size
    ? [...urls.filter((url) => held.has(url)), ...urls.filter((url) => !held.has(url))]
    : urls;
  return (
    <details open>
      <summary>Still private in your new pod ({urls.length.toLocaleString()})</summary>
      <p className="muted">
        Only you can open these in the new pod. Check who should have access before you share them.
      </p>
      {held.size > 0 && (
        <p>
          Keep the move record. Include the items again in a later plan to share their folders.
          We’ll check the files and rules first.
        </p>
      )}
      <ul>
        {items.slice(0, limit).map((url) => (
          <li key={url} className="report-path">
            {podPath(url, root)}
            {held.has(url) && (
              <span> Sharing this folder could reveal items you left out or chose to keep.</span>
            )}
          </li>
        ))}
      </ul>
      {items.length > limit && (
        <button type="button" className="text-button" onClick={() => setLimit(limit + 200)}>
          Show more ({(items.length - limit).toLocaleString()} left)
        </button>
      )}
      {urls.length > 200 && <p className="muted">All of them are in the report you can save.</p>}
    </details>
  );
}

export function AccountResult({ outcome, root }: { outcome: AccountOutcome; root: string }) {
  const { added, failed, profile } = outcome;
  return (
    <>
      {added.length > 0 && (
        <details>
          <summary>
            Your apps can find your data in {added.length.toLocaleString()} new{" "}
            {added.length === 1 ? "place" : "places"}
          </summary>
          <Places entries={added} root={root} />
        </details>
      )}
      {failed.length > 0 && (
        <details open>
          <summary>
            Not added to the list your apps look in ({failed.length.toLocaleString()})
          </summary>
          <p className="muted">
            The files are in your new pod. An app may ask you where they are, or start with an empty
            place of its own.
          </p>
          <Places entries={failed} root={root} />
        </details>
      )}
      {profile !== undefined && (
        <p>
          {profile
            ? "Your new profile has your old name and photo where it had none."
            : "Your new profile could not be changed. You can add your name and photo in your new account."}
        </p>
      )}
    </>
  );
}

/** Copied files in which the old pod's addresses remain. */
export function OldLinks({ urls }: { urls: readonly string[] }) {
  return (
    <details>
      <summary>Files that still mention the old pod ({urls.length.toLocaleString()})</summary>
      <p className="muted">
        Only links in linked data can be updated safely. These are web pages, notes, signed files or
        text, so they were copied as they are. Links in documents such as PDF or Word files are not
        checked.
      </p>
      <ul>
        {urls.slice(0, 200).map((url) => (
          <li key={url}>{url}</li>
        ))}
      </ul>
      {urls.length > 200 && (
        <p className="muted">All of them are in the report you can download.</p>
      )}
    </details>
  );
}

/** For someone who leaves the old service: what only they can do. */
export function NextSteps({
  oldWebId,
  newWebId,
  people,
}: {
  oldWebId: string;
  newWebId: string;
  people: readonly string[];
}) {
  return (
    <section className="next-steps" aria-label="What to do now">
      <h3>What to do now</h3>
      <ol>
        <li>
          <strong>Use your new account from now on.</strong> Sign in to your apps with your new
          WebID. That is the address of your account.
          <CopyAddress address={newWebId} label="your new WebID" />
          <span className="muted">
            Your old one, <span className="report-path">{oldWebId}</span>, stops working if its
            service closes.
          </span>
        </li>
        <li>
          <strong>Ask people to share with you again.</strong> What others shared with your old
          WebID does not move with you. Send them your new one.
        </li>
        {people.length > 0 && (
          <li>
            <strong>Ask these people for their new WebID.</strong> Their accounts are with the same
            service, so what you share with them stops working if it closes. Then share with them
            again.
            <ul>
              {people.map((person) => (
                <li key={person}>{person}</li>
              ))}
            </ul>
          </li>
        )}
        <li>
          <strong>Look through your new pod while the old one is still there.</strong> Open a few
          files, and check below if something you still need was not copied.
        </li>
      </ol>
    </section>
  );
}
