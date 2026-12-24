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
    reason: "Drive reads and changes access with WAC only",
    titles: [
      "Drive keeps an uploaded file",
      "a file shared from Drive opens for that person, until it is taken back",
      "a private folder shared from Drive opens for that person",
    ],
  },
  {
    on: ({ acp }) => acp,
    reason: "Notes, Sheets and Tasks share with WAC only",
    titles: [
      "a shared note opens for the other person",
      "a shared spreadsheet opens for the other person",
      "a shared Tasks project takes tasks from both people",
    ],
  },
  {
    on: ({ acp }) => acp,
    reason: "Chat gives a room's members access with WAC only",
    titles: ["a room in Alice's pod takes messages from both, once Bob agrees to open it"],
  },
  {
    on: ({ subdomain }) => subdomain,
    reason: "Sign-up looks for the new pod under the server's own address",
    titles: ["sign up, first run, make something, sign out and come back to it"],
  },
  {
    on: ({ subdomain }) => subdomain,
    reason: "Sign-in does not take a pod's word when another hostname describes it",
    titles: ["a pod whose profile does not name its storage is still found"],
  },
  {
    on: ({ subdomain, acp }) => subdomain && !acp,
    reason: "Sheets opens shared workbooks from the reader's own server only",
    titles: ["a shared spreadsheet opens for the other person"],
  },
];

/** Marks the running test as expected to fail when it is a known gap on this server. */
export function markKnownGap(info: TestInfo) {
  const gap = GAPS.find(({ on, titles }) => on(server) && titles.includes(info.title));
  if (gap) info.fail(true, gap.reason);
}
