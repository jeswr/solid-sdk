// AUTHORED-BY Claude Opus 5.6
import type { ModeId, RoleId } from "./types";

const ORDER: ModeId[] = ["read", "append", "write", "control"];
export function unionModes(modes: Iterable<ModeId>): ModeId[] {
  const set = new Set(modes);
  if (set.has("write")) set.add("append");
  return ORDER.filter((mode) => set.has(mode));
}
export function roleForModes(modes: Iterable<ModeId>): RoleId {
  const set = new Set(modes);
  if (set.has("control")) return "manager";
  if (set.has("write")) return "editor";
  if (set.has("append")) return "commenter";
  return "viewer";
}
