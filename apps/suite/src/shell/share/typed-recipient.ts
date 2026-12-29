// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { type SharingPerson, validatePersonEntry } from "@jeswr/suite-ui";

/** Someone a typed name could mean; without a `webId`, a contact that has no address. */
export interface NamedPerson {
  webId?: string;
  displayName?: string | undefined;
  emails?: readonly string[];
}
export type TypedRecipient =
  | { error: string }
  /** `typed` when the person entered this very address, rather than a name that led to it. */
  | { person: SharingPerson; typed: boolean };

const folded = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
/** One form per address, so that two spellings of it compare equal. */
export const addressOf = (webId: string) => (URL.canParse(webId) ? new URL(webId).href : webId);

/**
 * What the text left in the box means when someone presses Add. An address means itself. A name
 * or an email only finds a person when nobody else it could mean is known, including people who
 * have access already and contacts without an address.
 */
export function typedRecipient(
  entry: string,
  offered: readonly SharingPerson[],
  others: { shared: readonly NamedPerson[]; unaddressed: readonly string[] },
): TypedRecipient {
  const value = entry.trim();
  const already = (name: string) => ({
    error: `${name} already has access.`,
  });
  const result = validatePersonEntry(value, offered);
  if (result.valid && result.person.webId === value) {
    const shared = others.shared.find(
      ({ webId }) => webId && addressOf(webId) === addressOf(value),
    );
    return shared ? already(shared.displayName ?? value) : { person: result.person, typed: true };
  }
  const matches = new Map<string, NamedPerson>();
  const named: NamedPerson[] = [
    ...offered,
    ...others.shared,
    ...others.unaddressed.map((displayName) => ({ displayName })),
  ];
  for (const person of named)
    if (
      [person.displayName ?? "", ...(person.emails ?? [])].some(
        (text) => folded(text) === folded(value),
      )
    )
      matches.set(person.webId ? addressOf(person.webId) : "", person);
  if (matches.size > 1)
    return {
      error: `More than one person matches “${value}”. Pick one from the list, or enter their account ID.`,
    };
  const [match] = matches.values();
  const person = offered.find(({ webId }) => webId === match?.webId);
  if (person) return { person, typed: false };
  if (match?.webId) return already(match.displayName ?? value);
  if (
    !match &&
    value &&
    offered.some((choice) => folded(choice.displayName ?? "").includes(folded(value)))
  )
    return { error: "Choose the person you mean from the list." };
  // No one, or a contact without an address: say what can be entered instead.
  return result.valid ? { person: result.person, typed: false } : { error: result.message };
}
