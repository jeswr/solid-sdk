// AUTHORED-BY Claude Opus 5.6
import type { AppSlug } from "@jeswr/suite-ui";

/**
 * Apps this build leaves out, as slugs with commas between them. Only the phone app sets it
 * (scripts/build-native.mjs); the web suite has every app. Nothing in the pod changes: this only
 * decides what the build shows.
 */
const leftOut = () => (process.env.NEXT_PUBLIC_SUITE_WITHOUT ?? "").split(",");

/** Whether this build has the app. */
export const hasApp = (slug: AppSlug): boolean => !leftOut().includes(slug);

/** Whether a path in the pod, such as `chat/rooms/a/`, is in the folder of an app left out. */
export const inLeftOutApp = (path: string): boolean => {
  const [folder = ""] = path.split("/");
  return folder !== "" && leftOut().includes(folder);
};
