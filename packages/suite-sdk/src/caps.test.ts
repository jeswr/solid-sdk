// AUTHORED-BY Claude Fable 5.2
import type { Feature, Features } from "@jeswr/storage-capabilities";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, test } from "vitest";
import { deriveSuiteCaps, type SuiteCaps, type SuiteCapsContext } from "./caps.js";

const unknown = <T>(detail: T): Feature<T> => ({ state: "unknown", evidence: "test", detail });
const on = <T>(detail: T): Feature<T> => ({ state: "available", evidence: "test", detail });
const off = <T>(detail: T): Feature<T> => ({ state: "unavailable", evidence: "test", detail });

/** Nothing is known: every flag must be false. */
function features(protocol: "solid" | "lws", overrides: Partial<Features> = {}): Features {
  return {
    protocol,
    liveUpdates: unknown({ channels: [] }),
    realtimeCollab: unknown({ protocols: [] }),
    serverSearch: unknown({}),
    typeIndex: unknown({ mode: "client" }),
    accessRequests: unknown({ profiles: [] }),
    accessGrants: unknown({ profiles: [] }),
    accessControl: unknown({ model: "none" }),
    versioning: unknown({}),
    trash: unknown({}),
    move: unknown({ native: false, containers: false, preservesIdentifier: null }),
    patch: unknown({ formats: {} }),
    resumableUploads: unknown(undefined),
    recursiveDelete: unknown(undefined),
    pagination: unknown(undefined),
    rdfConneg: unknown({ formats: [] }),
    ...overrides,
  };
}

const closed: SuiteCaps = {
  protocol: "lws",
  accessControl: "none",
  realtimeCollab: false,
  liveUpdates: false,
  serverSearch: false,
  accessRequests: false,
  versioning: false,
  trash: false,
  quota: false,
  move: false,
  resumableUploads: false,
  publicLinks: false,
  authenticatedAgentGrants: false,
  grantExpiry: false,
  grantPurpose: false,
  notifyAgents: false,
  typeIndex: false,
  selfRegistration: false,
  patchMediaTypes: [],
};

test("unknown and unavailable features leave every flag false", () => {
  expect(deriveSuiteCaps(features("lws"))).toEqual(closed);
  expect(
    deriveSuiteCaps(
      features("lws", {
        liveUpdates: off({ channels: ["websocket"] }),
        accessControl: off({ model: "wac" }),
        move: off({ native: true, containers: true, preservesIdentifier: true }),
        patch: off({ formats: { "text/turtle": ["text/n3"] } }),
        trash: off({ endpoint: "https://pod.example/.trash/" }),
      }),
    ),
  ).toEqual(closed);
});

// One case per SuiteCaps row: the input that turns it on, and exactly what changes.
const rows: [
  keyof SuiteCaps,
  "solid" | "lws",
  Partial<Features>,
  SuiteCapsContext,
  Partial<SuiteCaps>,
][] = [
  ["protocol", "solid", {}, {}, { protocol: "solid", notifyAgents: true }],
  [
    "accessControl",
    "lws",
    { accessControl: on({ model: "wac" }) },
    {},
    { accessControl: "wac", publicLinks: true, authenticatedAgentGrants: true },
  ],
  [
    "realtimeCollab",
    "lws",
    { realtimeCollab: on({ protocols: ["y"] }) },
    {},
    { realtimeCollab: true },
  ],
  ["liveUpdates", "lws", { liveUpdates: on({ channels: ["sse"] }) }, {}, { liveUpdates: true }],
  [
    "serverSearch",
    "lws",
    { serverSearch: on({ endpoint: "https://pod.example/q" }) },
    {},
    { serverSearch: true },
  ],
  ["accessRequests", "lws", { accessRequests: on({ profiles: [] }) }, {}, { accessRequests: true }],
  ["versioning", "lws", { versioning: on({}) }, {}, { versioning: true }],
  ["trash", "lws", { trash: on({}) }, {}, { trash: true }],
  ["quota", "lws", {}, {}, {}],
  [
    "move",
    "lws",
    { move: on({ native: true, containers: true, preservesIdentifier: false }) },
    {},
    { move: true },
  ],
  ["resumableUploads", "lws", { resumableUploads: on(undefined) }, {}, { resumableUploads: true }],
  [
    "publicLinks",
    "lws",
    { accessControl: on({ model: "acp" }) },
    {},
    { accessControl: "acp", publicLinks: true, authenticatedAgentGrants: true },
  ],
  [
    "authenticatedAgentGrants",
    "lws",
    { accessControl: on({ model: "wac" }) },
    {},
    { accessControl: "wac", publicLinks: true, authenticatedAgentGrants: true },
  ],
  [
    "grantExpiry",
    "lws",
    { accessControl: on({ model: "odrl-grants" }) },
    {},
    { accessControl: "odrl-grants", grantExpiry: true, grantPurpose: true },
  ],
  [
    "grantPurpose",
    "lws",
    { accessControl: on({ model: "odrl-grants" }) },
    {},
    { accessControl: "odrl-grants", grantExpiry: true, grantPurpose: true },
  ],
  ["notifyAgents", "solid", {}, {}, { protocol: "solid", notifyAgents: true }],
  ["typeIndex", "lws", { typeIndex: on({ mode: "server" }) }, {}, { typeIndex: true }],
  ["selfRegistration", "lws", {}, { selfRegistration: true }, { selfRegistration: true }],
  [
    "patchMediaTypes",
    "lws",
    {
      patch: on({
        formats: {
          "text/turtle": ["text/n3", "application/sparql-update"],
          "application/json": ["application/json-patch+json"],
          "application/ld+json": ["text/n3"],
        },
      }),
    },
    {},
    { patchMediaTypes: ["text/n3", "application/sparql-update", "application/json-patch+json"] },
  ],
];

test.each(rows)("%s", (row, protocol, overrides, context, expected) => {
  const caps = deriveSuiteCaps(features(protocol, overrides), context);
  expect(caps).toEqual({ ...closed, ...expected });
  if (row !== "quota") expect(caps[row]).not.toEqual(closed[row]);
});

test("every SuiteCaps row has a case", () => {
  expect(rows.map(([row]) => row).sort()).toEqual(Object.keys(closed).sort());
});

test("derivations that are not one feature", () => {
  // An access-control model of "none" grants nothing even when the feature is available.
  expect(deriveSuiteCaps(features("lws", { accessControl: on({ model: "none" }) }))).toEqual(
    closed,
  );
  // Solid moves are emulated: available, but not native.
  const emulated = on({ native: false, containers: true, preservesIdentifier: false });
  expect(deriveSuiteCaps(features("solid", { move: emulated })).move).toBe(false);
  // Access requests work over LDN on Solid when the identity has an inbox; never on LWS.
  expect(deriveSuiteCaps(features("solid"), { hasInbox: true }).accessRequests).toBe(true);
  expect(deriveSuiteCaps(features("solid"), { hasInbox: false }).accessRequests).toBe(false);
  expect(deriveSuiteCaps(features("lws"), { hasInbox: true }).accessRequests).toBe(false);
  expect(deriveSuiteCaps(features("lws"), { selfRegistration: false }).selfRegistration).toBe(
    false,
  );
});

test.each([
  "solid",
  "lws",
] as const)("the %s memory storage derives a consistent view", (protocol) => {
  const storage = createMemoryStorage({ protocol, moveResource: true, trash: true });
  const caps = deriveSuiteCaps(storage.features);
  expect(caps.protocol).toBe(protocol);
  expect(caps.notifyAgents).toBe(protocol === "solid");
  expect(caps.move).toBe(protocol === "lws");
  expect(caps.trash).toBe(true);
  expect(caps.quota).toBe(false);
  expect(caps.patchMediaTypes).toContain("application/json-patch+json");
});
