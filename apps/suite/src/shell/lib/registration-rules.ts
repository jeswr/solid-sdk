// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.5
/**
 * Pure self-registration rules (02-suite-shell §8.2): the username rules shown
 * beside the field, the username suggested from the person's name, the
 * username status line, and an advisory password strength. The only password
 * requirement is length; there are no composition rules.
 */

import { defaultText, type RegistrationText } from "../registration/english";

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const PASSWORD_MIN = 12;

export interface UsernameRule {
  id: "length" | "characters" | "edges";
  label: string;
  met: boolean;
}

const ALLOWED = /^[a-z0-9-]+$/u;
/** A hostname label: a hyphen may not start or end it (`-sam`, `sam-`, `---`). */
const EDGES = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;

export function usernameRules(username: string): UsernameRule[] {
  return [
    {
      id: "length",
      label: `${USERNAME_MIN}–${USERNAME_MAX} characters`,
      met: username.length >= USERNAME_MIN && username.length <= USERNAME_MAX,
    },
    {
      id: "characters",
      label: "Lowercase letters, numbers and hyphens only",
      met: ALLOWED.test(username),
    },
    {
      id: "edges",
      label: "Starts and ends with a letter or number",
      met: EDGES.test(username),
    },
  ];
}

export function isValidUsername(username: string): boolean {
  return usernameRules(username).every((rule) => rule.met);
}

/** The first rule a username breaks, in plain words; null when it is valid. */
export function usernameProblem(
  username: string,
  t: RegistrationText = defaultText,
): string | null {
  if (username.length === 0) return t("missingUsername");
  if (username.length < USERNAME_MIN) return t("min", { min: USERNAME_MIN });
  if (username.length > USERNAME_MAX) return t("max", { max: USERNAME_MAX });
  if (!ALLOWED.test(username)) return t("allowed");
  if (!EDGES.test(username)) return t("edges");
  return null;
}

/** How many usernames are tried for one name before the person is asked to choose. */
export const USERNAME_ATTEMPTS = 5;

/**
 * "Zoë O'Neil" → "zoe-oneil", then "zoe-oneil-2" when that is taken: a username the person can
 * keep or change. Empty when their name leaves too little to make one from.
 */
export function suggestUsername(name: string, attempt = 1): string {
  const suffix = attempt > 1 ? `-${attempt}` : "";
  const base = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}'’]/gu, "")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-/u, "")
    .slice(0, USERNAME_MAX - suffix.length)
    .replace(/-$/u, "");
  return base.length < USERNAME_MIN ? "" : `${base}${suffix}`;
}

/** What an email field in a browser accepts, with a full domain. Providers refuse other letters. */
const EMAIL =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/iu;

/** The email address problem; null when it can be used. The provider decides whether it exists. */
export function emailProblem(email: string, t: RegistrationText = defaultText): string | null {
  const address = email.trim();
  if (!address) return t("missingEmail");
  return address.length <= 254 && EMAIL.test(address) ? null : t("invalidEmail");
}

export type UsernameCheck = "idle" | "checking" | "available" | "taken" | "unknown" | "error";

/** The live status line under the username field. */
export function usernameStatus(
  username: string,
  check: UsernameCheck,
  t: RegistrationText = defaultText,
): string {
  if (username.length === 0) return "";
  const problem = usernameProblem(username, t);
  if (problem) return problem;
  switch (check) {
    case "checking":
      return t("checking", { username });
    case "available":
      return t("available", { username });
    case "taken":
      return t("taken", { username });
    case "unknown":
      return t("unknown", { username });
    case "error":
      return t("checkError");
    case "idle":
      return "";
  }
}

export type PasswordScore = 0 | 1 | 2 | 3 | 4;
export interface PasswordStrength {
  score: PasswordScore;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
  /** Length is the only requirement; the score is advice. */
  acceptable: boolean;
}

const LABELS = ["Too short", "Weak", "Fair", "Good", "Strong"] as const;

function pool(characters: readonly string[]): number {
  let size = 0;
  if (characters.some((c) => /[a-z]/u.test(c))) size += 26;
  if (characters.some((c) => /[A-Z]/u.test(c))) size += 26;
  if (characters.some((c) => /[0-9]/u.test(c))) size += 10;
  if (characters.some((c) => /[^a-zA-Z0-9]/u.test(c))) size += 33;
  return size;
}

/**
 * Estimate strength from length and character variety. Repeated characters and
 * runs ("aaaa", "abcd", "1234") add nothing, and a password containing one of
 * the `avoid` words (the username, the display name) is at best weak.
 */
export function passwordStrength(
  password: string,
  avoid: readonly string[] = [],
): PasswordStrength {
  const characters = [...password];
  if (characters.length < PASSWORD_MIN) return { score: 0, label: LABELS[0], acceptable: false };
  let effective = 1;
  characters
    .map((character) => character.codePointAt(0) as number)
    .reduce((previous, point) => {
      if (Math.abs(point - previous) > 1) effective++;
      return point;
    });
  const bits = effective * Math.log2(pool(characters));
  let score: PasswordScore = bits < 50 ? 1 : bits < 65 ? 2 : bits < 80 ? 3 : 4;
  const lower = password.toLowerCase();
  if (
    avoid.some((word) => {
      const term = word.trim().toLowerCase();
      return term.length >= USERNAME_MIN && lower.includes(term);
    })
  )
    score = 1;
  return { score, label: LABELS[score], acceptable: true };
}

/**
 * The password problem to show before anything is sent; null when it can be
 * used. Length is the requirement; providers also trim spaces at the ends, so
 * those are refused rather than silently changed.
 */
export function passwordProblem(
  password: string,
  t: RegistrationText = defaultText,
): string | null {
  if ([...password].length < PASSWORD_MIN) return t("min", { min: PASSWORD_MIN });
  if (password.trim() !== password) return t("trim");
  return null;
}

/** The name problem; null when it can be used. Control characters are refused. */
export function displayNameProblem(
  displayName: string,
  t: RegistrationText = defaultText,
): string | null {
  if (displayName.trim().length === 0) return t("missingName");
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused.
  if (/[\u0000-\u001f\u007f-\u009f]/u.test(displayName)) return t("nameCharacters");
  return null;
}
