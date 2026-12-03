// AUTHORED-BY Claude Sonnet 5.5
import { wacAllowView } from "@jeswr/storage-client";

/** What a `WAC-Allow` header says about the signed-in agent. */
export type WacUserAllow =
  | { state: "absent" }
  /** `user` is present but cannot speak for the signed-in agent (the anonymous view). */
  | { state: "unknown" }
  | { state: "known"; read: boolean; write: boolean; append: boolean; control: boolean };

/**
 * Classify a `WAC-Allow` header with the shared storage-client view: `known` for a proven
 * identified requester (or every mode granted), `unknown` when `user` grants at least one mode
 * but may describe an anonymous request (CSS: `user="read",public="read"` even to the owner),
 * `absent` otherwise (no header, unparseable, or no mode granted to `user`, including no `user`
 * group, `user=""` and a differently-cased `User`). Callers must not treat `unknown` as a denial.
 */
export function wacUserAllow(header: string | null): WacUserAllow {
  const view = wacAllowView(header);
  if (!view) return { state: "absent" };
  const { user } = view;
  const any = user.read || user.write || user.append || user.control;
  if (!any) return { state: "absent" };
  if (view.identified || (user.read && user.write && user.append && user.control)) {
    return { state: "known", ...user };
  }
  return { state: "unknown" };
}
