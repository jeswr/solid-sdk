// AUTHORED-BY Codex GPT-6
import type { PersonChange } from "./document-access";

export type AudienceRole = "viewer" | "editor" | null;
export type Audience = { kind: "group"; id: string; name?: string } | { kind: "public" };
export type AudienceChange<T extends Audience = Audience> = T & {
  readonly webId?: never;
  /** The previous folder role. A document with a different role keeps its own choice. */
  readonly before: AudienceRole;
  readonly role: AudienceRole;
  readonly narrowOnly: boolean;
};
export type DocumentChange = PersonChange | AudienceChange;

export function audienceChange<T extends Audience>(
  audience: T,
  before: AudienceRole,
  role: AudienceRole,
): AudienceChange<T> {
  return { ...audience, before, role, narrowOnly: !role || before === "editor" };
}

/** Keep a group's identity separate from a WebID even when the two IRIs coincide. */
export function changeKey(change: DocumentChange): string {
  if (change.kind === "public") return "public";
  if (change.kind === "group") return `group:${change.id}`;
  return change.webId;
}

export function audienceName(change: DocumentChange): string {
  if (change.kind === "public") return "Anyone with the link";
  if (change.kind === "group") return change.name ?? `Group ${change.id}`;
  return change.webId;
}
