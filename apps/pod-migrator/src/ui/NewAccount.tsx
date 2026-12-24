// AUTHORED-BY Claude Opus 5.6
import type { AccountProfile, Registration } from "../auth/account.js";
import { podPath } from "./report-words.js";

/** What the old account says about itself, already with addresses in the new pod. */
export interface AccountOffer {
  registrations: Registration[];
  profile: AccountProfile;
}
export interface AccountChoice {
  registrations: boolean;
  profile: boolean;
}

/** "http://www.w3.org/2006/vcard/ns#AddressBook" reads as "Address book". */
export function kindOfData(forClass: string): string {
  const name = forClass.split(/[#/]/).filter(Boolean).at(-1) ?? forClass;
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function Places({ entries, root }: { entries: readonly Registration[]; root: string }) {
  return (
    <ul className="report-list">
      {entries.map((entry) => (
        <li key={JSON.stringify(entry)}>
          <strong>{kindOfData(entry.forClass)}</strong>
          <p className="muted report-path">{podPath(entry.location, root)}</p>
        </li>
      ))}
    </ul>
  );
}

const placeCount = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "place" : "places"}`;

export function NewAccountChoices({
  offer,
  choice,
  root,
  onChange,
}: {
  offer: AccountOffer;
  choice: AccountChoice;
  root: string;
  onChange: (choice: AccountChoice) => void;
}) {
  const { registrations, profile } = offer;
  const has = [profile.name && "name", profile.photo && "photo"].filter(Boolean).join(" and ");
  if (!registrations.length && !has) return null;
  return (
    <section aria-label="For your new account" className="report-group">
      <div className="group-heading">
        <h3>For your new account</h3>
      </div>
      {registrations.length > 0 && (
        <div className="report-item">
          <label className="toggle-option">
            <input
              type="checkbox"
              checked={choice.registrations}
              onChange={(event) => onChange({ ...choice, registrations: event.target.checked })}
            />
            <span>
              <strong>Help your apps find your data</strong>
              <small>
                Apps look in a list in your account to find your data. This adds{" "}
                {placeCount(registrations.length)} from your old list to your new one. What is on it
                stays, and what was private stays private.
              </small>
            </span>
          </label>
          <details>
            <summary>{placeCount(registrations.length)}</summary>
            <Places entries={registrations} root={root} />
          </details>
        </div>
      )}
      {has && (
        <div className="report-item">
          <label className="toggle-option">
            <input
              type="checkbox"
              checked={choice.profile}
              onChange={(event) => onChange({ ...choice, profile: event.target.checked })}
            />
            <span>
              <strong>Use your old {has} on your new profile</strong>
              <small>
                Your new profile has no {has.replace("and", "or")} yet.{" "}
                {profile.name && `The name is “${profile.name}”. Anyone can see it there. `}
                {profile.photo &&
                  "The photo shows to people who may open the copied picture. Its permissions stay as they are."}
              </small>
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
