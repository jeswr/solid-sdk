// AUTHORED-BY Claude Opus 5.6
// What the suite cannot do yet on some servers. Each gap is EXPECTED to fail there: the journey
// still runs, and the run goes red the day it passes, so the entry is removed with the fix.
import type { TestInfo } from "@playwright/test";

const { SUITE_CSS_VERSION, SUITE_CSS_ACCESS, SUITE_CSS_PODS } = process.env;
const server = {
  version: SUITE_CSS_VERSION === "8" ? 8 : 7,
  acp: SUITE_CSS_ACCESS === "acp",
  subdomain: SUITE_CSS_PODS === "subdomain",
};

const GAPS: { on: (at: typeof server) => boolean; reason: string; titles: string[] }[] = [
  {
    on: ({ acp }) => acp,
    reason: "Forms can take answers without showing them to others with WAC only, and says so",
    titles: [
      "a form open to anyone takes answers that only its author can read, until it closes",
      "a form for one person asks before using their account, and refuses everyone else",
    ],
  },
  {
    on: ({ acp }) => acp,
    reason: "Chat gives a room's members access with WAC only",
    titles: ["a room in Alice's pod takes messages from both, once Bob agrees to open it"],
  },
  {
    on: ({ acp }) => acp,
    reason:
      "The server does not say who may write, so a viewer sees the editor until a save is refused",
    titles: [
      "a spreadsheet shared to view cannot be changed by that person",
      "a presentation shared to view opens and presents for that person",
    ],
  },
];

/** Marks the running test as expected to fail when it is a known gap on this server. */
export function markKnownGap(info: TestInfo) {
  const gap = GAPS.find(({ on, titles }) => on(server) && titles.includes(info.title));
  if (gap) info.fail(true, gap.reason);
}
