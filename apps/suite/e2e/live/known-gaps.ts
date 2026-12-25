// AUTHORED-BY Claude Opus 5.6
// What the suite cannot do yet on some servers or in some browsers. Each gap is EXPECTED to fail there: the journey
// still runs, and the run goes red the day it passes, so the entry is removed with the fix.
import type { TestInfo } from "@playwright/test";
import { LIVE_BROWSER } from "./origins";

const { SUITE_CSS_VERSION, SUITE_CSS_ACCESS, SUITE_CSS_PODS } = process.env;
const server = {
  version: SUITE_CSS_VERSION === "8" ? 8 : 7,
  acp: SUITE_CSS_ACCESS === "acp",
  subdomain: SUITE_CSS_PODS === "subdomain",
  browser: LIVE_BROWSER,
};

const GAPS: { on: (at: typeof server) => boolean; reason: string; titles: string[] }[] = [
  {
    on: ({ acp }) => acp,
    reason: "Permissions can't take back rules it reads from an ACP server yet (bead sst-2g8n)",
    titles: ["a site made private in Permissions stays private until it is opened again"],
  },
];

/** Marks the running test as expected to fail when it is a known gap on this server or browser. */
export function markKnownGap(info: TestInfo) {
  const gap = GAPS.find(({ on, titles }) => on(server) && titles.includes(info.title));
  if (gap) info.fail(true, gap.reason);
}
