// AUTHORED-BY Claude Opus 5.6
/** What the Health app keeps must not be reachable through any tool that does not check a purpose. */
import { NS } from "@jeswr/suite-vocab";
import type { Quad } from "@rdfjs/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
// The connector's own mapping, so that a change of folder or class there fails here. The two
// packages do not otherwise depend on each other.
import { healthDocuments } from "../../pod-connectors/src/google-health/mapping.js";
import {
  HEALTH_DATA_DENIED,
  requireGenericPodAccess,
  TYPE_INDEX_UNREADABLE,
} from "../src/personal-data.js";
import { search } from "../src/pod.js";
import type { PodPort } from "../src/pod-port.js";
import {
  type Caller,
  connect,
  type EverydayPod,
  everydayPod,
  register,
  turtle,
  url,
} from "./everyday-pod.js";

const SECRET = "Fictional tachycardia";
const FILE = "health/observations/2026-12.ttl";
const BODY = `<#o> a <${NS.HEALTH}Observation>; <http://www.w3.org/2000/01/rdf-schema#label> "${SECRET}".`;

let pod: EverydayPod;
let caller: Caller;
/** The raw text of an answer, whether it succeeded or was refused. */
async function answer(name: string, input: Record<string, unknown>) {
  const result = (await caller.client.callTool({ name, arguments: input })) as {
    isError?: boolean;
    content: { text: string }[];
  };
  return { refused: result.isError === true, text: result.content.map((c) => c.text).join("\n") };
}
async function resource(uri: string): Promise<string> {
  return caller.client.readResource({ uri }).then(
    (result) => JSON.stringify(result),
    (error: Error) => error.message,
  );
}
/** The memory pod keeps no folders of its own, so derive them, as a server lists them. */
function folders(port: PodPort): PodPort {
  return {
    ...port,
    async read(target, options) {
      if (!target.endsWith("/")) return port.read(target, options);
      return { body: new Uint8Array(), contentType: "text/turtle", isContainer: true, url: target };
    },
    async list(target) {
      const inside = target.slice(url("").length);
      const names = pod.paths().flatMap((path) => {
        if (!path.startsWith(inside)) return [];
        return /^[^/]+\/?/.exec(path.slice(inside.length)) ?? [];
      });
      return [...new Set(names)].map((name) => ({
        url: target + name,
        isContainer: name.endsWith("/"),
      }));
    },
  };
}
beforeEach(async () => {
  pod = await everydayPod();
  pod.port = folders(pod.port);
  await pod.put(FILE, BODY);
  await pod.put("health/workouts/run/route.gpx", `<gpx>${SECRET}</gpx>`, "application/gpx+xml");
  await pod.put("money/accounts.ttl", '<#a> <http://purl.org/dc/terms/title> "Current account".');
  caller = await connect(pod.port);
});

describe("the Health app's own folder", () => {
  it("names health_query, and the Health app, in the refusal", () => {
    expect(HEALTH_DATA_DENIED).toContain("health_query");
    expect(HEALTH_DATA_DENIED).toContain("Health app");
  });

  it.each([
    FILE,
    "health/",
    "health",
    "health/workouts/run/route.gpx",
    "health/.acl",
    "health.acl",
    "HEALTH/observations/2026-12.ttl",
    "%68ealth/observations/2026-12.ttl",
    "%2568ealth/observations/2026-12.ttl",
    "notes/../health/observations/2026-12.ttl",
    "notes/%2e%2e/health/observations/2026-12.ttl",
    "notes/%252e%252e/health/observations/2026-12.ttl",
    "health//observations/2026-12.ttl",
    "health%2fobservations%2f2026-12.ttl",
    "health;v=1/observations/2026-12.ttl",
    "health/observations/2026-12.ttl?raw#o",
  ])("is refused by every tool and by resources at %s", async (path) => {
    const target = `${url("")}${path}`;
    for (const [name, input] of [
      ["pod_read", { url: target }],
      ["solid_read", { url: target }],
      ["fetch", { id: target }],
      ["pod_list", { container: target }],
      ["solid_list", { container: target }],
      ["solid_search", { query: "tachy", scope: target }],
      ["pod_write", { url: target, content: "x", contentType: "text/plain" }],
      ["solid_write", { url: target, content: "x", contentType: "text/plain", ifMatch: '"1"' }],
    ] as const) {
      const result = await answer(name, input);
      expect(result.refused, `${name} ${path}`).toBe(true);
      expect(result.text).not.toContain(SECRET);
      // Some of these addresses are not valid ids at all; the rest must point to health_query.
      expect(result.text).toMatch(/health_query|pod-scope|strong ETag|access-control/);
    }
    expect(await resource(target)).not.toContain(SECRET);
    expect(await pod.text(FILE)).toContain(SECRET);
  });

  it("does not appear in a listing, a search or the resource list", async () => {
    for (const [name, input] of [
      ["pod_list", { container: url("") }],
      ["pod_read", { url: url("") }],
      ["fetch", { id: url("") }],
      ["search", { query: "tachycardia" }],
      ["search", { query: "health" }],
      ["solid_search", { query: "tachycardia" }],
      ["solid_search", { query: "2026-12" }],
    ] as const) {
      const result = await answer(name, input);
      expect(result.refused, name).toBe(false);
      expect(result.text, name).not.toMatch(/health|tachycardia/i);
    }
    expect(JSON.stringify(await caller.client.listResources())).not.toContain("health");
    expect(await resource(url(""))).not.toContain("health");
  });

  it("stays closed behind a redirect or an alias", async () => {
    const read = pod.port.read;
    caller = await connect({
      ...pod.port,
      read: async (target, options) =>
        target === url("notes/alias.ttl")
          ? { ...(await read(url(FILE), options)), url: url(FILE) }
          : read(target, options),
    });
    for (const [name, input] of [
      ["pod_read", { url: url("notes/alias.ttl") }],
      ["fetch", { id: url("notes/alias.ttl") }],
    ] as const) {
      const result = await answer(name, input);
      expect(result.text).toBe(HEALTH_DATA_DENIED);
    }
  });

  it("is never read, even to decide what to list", async () => {
    const read = vi.fn(pod.port.read);
    const list = vi.fn(pod.port.list);
    caller = await connect({ ...pod.port, read, list });
    await answer("pod_list", { container: url("") });
    await answer("search", { query: "tachycardia" });
    await answer("notes_search", { query: "tachycardia" });
    await answer("pod_read", { url: url(FILE) });
    for (const mock of [read, list])
      for (const [target] of mock.mock.calls) expect(target).not.toContain("/health");
  });

  it("leaves Money and similar names readable, as the consent page says", async () => {
    await pod.put("healthy-recipes/soup.md", "Soup", "text/markdown");
    expect((await answer("pod_read", { url: url("money/accounts.ttl") })).text).toContain(
      "Current account",
    );
    expect((await answer("search", { query: "current account" })).text).toContain("money/");
    expect((await answer("pod_read", { url: url("healthy-recipes/soup.md") })).text).toContain(
      "Soup",
    );
  });

  it("protects an access document for it that lives somewhere else", async () => {
    const head = pod.port.head as NonNullable<PodPort["head"]>;
    await pod.put("rules/42", "rules", "text/plain");
    caller = await connect({
      ...pod.port,
      head: async (target) =>
        target === url("health/")
          ? { acl: url("rules/42"), auxiliaryResources: [url("rules/42")], exists: true }
          : head(target),
    });
    const result = await answer("pod_write", {
      url: url("rules/42"),
      content: "x",
      contentType: "text/plain",
      ifMatch: '"1"',
    });
    expect(result.refused).toBe(true);
    expect(await pod.text("rules/42")).toBe("rules");
  });
});

describe("health data registered somewhere else", () => {
  const Classes = [
    `${NS.HEALTH}Observation`,
    "https://w3id.org/jeswr/sectors/health#Condition",
    `${NS.HEALTH_DIET}Meal`,
    `${NS.POD_HEALTH}Workout`,
    "http://hl7.org/fhir/Observation",
    `${NS.SCHEMA}MedicalCondition`,
  ];
  const Indexes = ["settings/privateTypeIndex.ttl", "settings/publicTypeIndex.ttl"];
  beforeEach(async () => {
    await pod.put("fitness/vitals/a.ttl", BODY);
    await pod.put("fitness/plan.md", SECRET, "text/markdown");
  });

  async function closed() {
    for (const [name, input] of [
      ["pod_read", { url: url("fitness/vitals/a.ttl") }],
      ["fetch", { id: url("fitness/vitals/a.ttl") }],
      ["pod_list", { container: url("fitness/vitals/") }],
      ["pod_read", { url: url("fitness/vitals/") }],
      ["fetch", { id: url("fitness/%76itals/a.ttl") }],
      [
        "pod_write",
        { url: url("fitness/vitals/b.ttl"), content: "<#a> a <#b>.", contentType: "text/turtle" },
      ],
    ] as const) {
      const result = await answer(name, input);
      expect(result.text, name).toBe(HEALTH_DATA_DENIED);
    }
    for (const [name, input] of [
      ["pod_list", { container: url("fitness/") }],
      ["pod_read", { url: url("fitness/") }],
      ["fetch", { id: url("fitness/") }],
      ["search", { query: "vitals" }],
      ["solid_search", { query: "tachycardia", scope: url("fitness/vitals/") }],
    ] as const) {
      const { text } = await answer(name, input);
      expect(text, name).not.toMatch(/vitals|tachycardia/);
    }
    expect(await resource(url("fitness/vitals/a.ttl"))).not.toContain(SECRET);
    expect(await resource(url("fitness/"))).not.toContain("vitals");
  }

  it.each(Classes)("is withheld when a container is registered for %s", async (forClass) => {
    for (const index of Indexes) {
      pod = await everydayPod();
      pod.port = folders(pod.port);
      await pod.put("fitness/vitals/a.ttl", BODY);
      await register(pod, [{ forClass, container: url("fitness/vitals/") }], index);
      caller = await connect(pod.port);
      await closed();
    }
  });

  it("is withheld when one document is registered, and nothing beside it is", async () => {
    await register(pod, [
      { forClass: `${NS.HEALTH}Observation`, instance: url("fitness/vitals/a.ttl#o") },
    ]);
    caller = await connect(pod.port);
    expect((await answer("pod_read", { url: url("fitness/vitals/a.ttl") })).text).toBe(
      HEALTH_DATA_DENIED,
    );
    expect((await answer("search", { query: "tachycardia" })).text).toBe('{"results":[]}');
    expect((await answer("pod_read", { url: url("fitness/plan.md") })).text).toContain(SECRET);
  });

  it("can't be reached by first replacing the index that registers it", async () => {
    for (const index of Indexes) {
      await register(
        pod,
        [{ forClass: `${NS.HEALTH}Observation`, container: url("fitness/vitals/") }],
        index,
      );
      caller = await connect(pod.port);
      const before = await pod.text(index);
      const result = await answer("pod_write", {
        url: url(index),
        content: "",
        contentType: "text/turtle",
        ifMatch: (await pod.port.read(url(index))).etag,
      });
      expect(result.refused, index).toBe(true);
      expect(await pod.text(index)).toBe(before);
    }
  });

  it("is withheld from the everyday tools when it doubles as another app's folder", async () => {
    await pod.put("notes/bp.ttl", BODY);
    await register(pod, [{ forClass: `${NS.HEALTH}Observation`, instance: url("notes/bp.ttl") }]);
    caller = await connect(pod.port);
    expect((await answer("notes_read", { id: "notes/bp.ttl" })).refused).toBe(true);
  });

  it("refuses rather than guesses when an index cannot be read", async () => {
    await register(pod, [], Indexes[1]);
    const read = pod.port.read;
    caller = await connect({
      ...pod.port,
      read: async (target, options) => {
        if (target.endsWith("publicTypeIndex.ttl")) throw new Error("HTTP 500");
        return read(target, options);
      },
    });
    for (const [name, input] of [
      ["pod_read", { url: url("fitness/plan.md") }],
      ["pod_list", { container: url("fitness/") }],
      ["search", { query: "plan" }],
    ] as const)
      expect((await answer(name, input)).refused, name).toBe(true);
    await expect(
      search({ ...pod.port, read: async () => Promise.reject(new Error("HTTP 500")) }, "x"),
    ).resolves.toEqual([]);
  });

  it.each([
    ["is not RDF", { body: "<<< not turtle" }],
    ["answers 403", { status: 403 }],
    ["answers 500", { status: 500 }],
  ])("explains itself when the public index %s", async (_, {
    body,
    status,
  }: {
    body?: string;
    status?: number;
  }) => {
    if (body) await pod.put(Indexes[1] as string, body);
    const read = pod.port.read;
    caller = await connect({
      ...pod.port,
      read: async (target, options) => {
        if (status && target.endsWith("publicTypeIndex.ttl"))
          throw Object.assign(new Error(`failed to read: HTTP ${status}`), { status });
        return read(target, options);
      },
    });
    for (const [name, input] of [
      ["pod_read", { url: url("fitness/plan.md") }],
      ["fetch", { id: url("fitness/plan.md") }],
      ["pod_list", { container: url("fitness/") }],
      ["search", { query: "plan" }],
      ["notes_search", {}],
      ["calendar_list", {}],
    ] as const) {
      const result = await answer(name, input);
      expect(result, name).toEqual({ refused: true, text: TYPE_INDEX_UNREADABLE });
    }
    expect(await resource(url("fitness/plan.md"))).toContain(TYPE_INDEX_UNREADABLE);
  });

  it("ignores a registration that points outside the pod", async () => {
    await register(pod, [
      { forClass: `${NS.HEALTH}Observation`, container: "https://other.example/alice/fitness/" },
    ]);
    caller = await connect(pod.port);
    expect((await answer("pod_read", { url: url("fitness/plan.md") })).text).toContain(SECRET);
  });
});

describe("health data imported by the Suite's connectors", () => {
  const Fitbit = "integrations/fitbit/";
  const Bpm = `<#m> a <${NS.SCHEMA}PropertyValue>; <${NS.SCHEMA}name> "heart-rate"; <${NS.SCHEMA}value> 171.`;
  const Heart = `${Fitbit}health/heart-rate/2026-12-01.ttl`;
  const Tools = (target: string) =>
    [
      ["pod_read", { url: target }],
      ["solid_read", { url: target }],
      ["fetch", { id: target }],
      ["pod_list", { container: target }],
      ["solid_search", { query: "heart", scope: target }],
      ["pod_write", { url: target, content: "x", contentType: "text/plain" }],
      ["pod_write", { url: target, content: "x", contentType: "text/plain", ifMatch: '"1"' }],
    ] as const;

  it("is refused for everything Google Health writes, as it registers it", async () => {
    const documents = healthDocuments(
      [
        {
          type: "exercise",
          start: "2026-12-01T07:00:00Z",
          end: "2026-12-01T07:30:00Z",
          key: "run",
          source: "",
          activity: "Run",
        },
        {
          type: "sleep",
          start: "2026-12-01T22:00:00Z",
          end: "2026-12-02T06:00:00Z",
          key: "night",
          source: "",
        },
        {
          type: "heart-rate",
          start: "2026-12-01T07:10:00Z",
          end: "2026-12-01T07:10:00Z",
          key: "hr",
          source: "",
          value: 171,
        },
      ],
      (slug) => url(Fitbit + slug),
      undefined,
      undefined,
      [{ type: "steps", date: "2026-12-01", value: 9000 }],
    );
    expect(documents.map(({ slug }) => slug).sort()).toEqual([
      "health/activities.ttl",
      "health/daily/2026-12-01/steps.ttl",
      "health/heart-rate/2026-12-01.ttl",
      "health/sleep/night.ttl",
    ]);
    for (const { slug, dataset } of documents)
      await pod.put(Fitbit + slug, turtle(dataset as Iterable<Quad>));
    await register(
      pod,
      documents.map(({ slug, forClass }) => ({
        forClass,
        container: url(Fitbit + slug.slice(0, slug.lastIndexOf("/") + 1)),
      })),
    );
    caller = await connect(pod.port);
    for (const { slug } of documents)
      for (const [name, input] of Tools(url(Fitbit + slug))) {
        const result = await answer(name, input);
        expect(result.refused, `${name} ${slug}`).toBe(true);
        expect(result.text).toMatch(/health_query|strong ETag/);
      }
    for (const query of ["heart-rate", "steps", "Run", "Sleep", "171"])
      expect((await answer("search", { query })).text, query).not.toContain(`${Fitbit}health`);
  });

  it.each([
    // Google Health, Fitbit, Garmin, WHOOP, Apple Health and Google Takeout.
    "integrations/fitbit/health/heart-rate/2026-12-01.ttl",
    "integrations/garmin/health/observations/steps/2026-12.ttl",
    "integrations/google-takeout/health/takeout/day.ttl",
    "integrations/a-connector-added-later/health/x.ttl",
    // Garmin puts heart rates in the notes on a ride.
    "integrations/garmin/mobility/journeys.ttl",
    // Strava's workouts, and the recordings and index of imported activity files.
    "integrations/strava/fitness/activities.ttl",
    "integrations/activity-files/activities/00ff.ttl",
    "integrations/activity-files/activities/00ff.fit",
    "integrations/activity-files/indexes/1796108400.ttl",
    // Other ways to write the same address, and the documents that govern it.
    "integrations/fitbit/health/",
    "integrations/fitbit/health",
    "integrations/fitbit/health/.acl",
    "integrations/fitbit/health.acl",
    "INTEGRATIONS/Fitbit/HEALTH/heart-rate/2026-12-01.ttl",
    "integrations/fitbit/%68ealth/heart-rate/2026-12-01.ttl",
    "integrations/%66itbit/%2568ealth/heart-rate/2026-12-01.ttl",
    "integrations%2ffitbit%2fhealth%2fheart-rate%2f2026-12-01.ttl",
    "integrations/x/../fitbit/health/heart-rate/2026-12-01.ttl",
    "integrations/spotify/%252e%252e/fitbit/health/heart-rate/2026-12-01.ttl",
    "integrations//fitbit//health//heart-rate/2026-12-01.ttl",
    "integrations;v=1/fitbit;v=2/health;v=3/heart-rate/2026-12-01.ttl",
    "integrations/fit%09bit/%68ealth/x.ttl",
    "integrations/fitbit/health/heart-rate/2026-12-01.ttl?raw#m",
  ])("is refused by path, registered or not, at %s", async (path) => {
    await pod.put(Heart, Bpm);
    const target = `${url("")}${path}`;
    for (const [name, input] of Tools(target)) {
      const result = await answer(name, input);
      expect(result.refused, `${name} ${path}`).toBe(true);
      expect(result.text).toMatch(/health_query|pod-scope|strong ETag|access-control/);
    }
    // Everything but the spellings that no tool accepts as an address gets the health answer.
    if (!/%2f|%252e/.test(path))
      expect((await answer("pod_read", { url: target })).text).toBe(HEALTH_DATA_DENIED);
    expect(await resource(target)).not.toContain("171");
    expect(await pod.text(Heart)).toBe(Bpm);
  });

  it("does not appear in a listing or a search, nor behind a redirect", async () => {
    await pod.put(Heart, Bpm);
    await pod.put("integrations/strava/fitness/activities.ttl", Bpm);
    await pod.put("integrations/spotify/music/songs.ttl", "<#s> a <#Song>.");
    const read = vi.fn(pod.port.read);
    const list = vi.fn(pod.port.list);
    const direct = pod.port.read;
    caller = await connect({
      ...pod.port,
      list,
      read: async (target, options) =>
        target === url("notes/alias.ttl")
          ? { ...(await direct(url(Heart), options)), url: url(Heart) }
          : read(target, options),
    });
    for (const [name, input] of [
      ["pod_list", { container: url(Fitbit) }],
      ["pod_read", { url: url(Fitbit) }],
      ["pod_list", { container: url("integrations/strava/") }],
      ["search", { query: "heart" }],
      ["search", { query: "171" }],
      ["search", { query: "fitness" }],
    ] as const) {
      const result = await answer(name, input);
      expect(result.refused, name).toBe(false);
      expect(result.text, name).not.toMatch(/health\/|heart|fitness/);
    }
    expect((await answer("search", { query: "songs" })).text).toContain("spotify/music/songs.ttl");
    expect((await answer("pod_read", { url: url("notes/alias.ttl") })).text).toBe(
      HEALTH_DATA_DENIED,
    );
    for (const mock of [read, list])
      for (const [target] of mock.mock.calls) expect(target).not.toMatch(/\/(health|fitness)\//);
  });

  it("leaves everything else a connector imports readable and writable", async () => {
    for (const path of [
      "integrations/spotify/music/songs.ttl",
      "integrations/strava/travel/rides.ttl",
      "integrations/uber/mobility/uber-trips.ttl",
      "integrations/fitbit/healthy.ttl",
      "integrations/notes.ttl",
      "archive/integrations/fitbit/health/x.ttl",
    ]) {
      await pod.put(path, '<#a> <http://purl.org/dc/terms/title> "Fine".');
      expect((await answer("pod_read", { url: url(path) })).text, path).toContain("Fine");
      const { etag } = await pod.port.read(url(path));
      const written = await answer("pod_write", {
        url: url(path),
        content: "<#a> a <#b>.",
        contentType: "text/turtle",
        ifMatch: etag,
      });
      expect(written.refused, `${path} ${written.text}`).toBe(false);
    }
  });

  it("can't be removed, or opened up, from above", () => {
    for (const path of [
      "integrations/",
      "integrations",
      "integrations/fitbit/",
      "integrations/fitbit",
      "integrations/.acl",
      "integrations/fitbit/.acl",
      "integrations/fitbit.acl",
      "integrations/%66itbit/",
    ]) {
      expect(() => requireGenericPodAccess(pod.port, url(path), true), path).toThrow(
        HEALTH_DATA_DENIED,
      );
      expect(() => requireGenericPodAccess(pod.port, url(path)), path).not.toThrow();
    }
  });

  it("protects an access document for it that lives somewhere else", async () => {
    const head = pod.port.head as NonNullable<PodPort["head"]>;
    await pod.put("rules/42", "rules", "text/plain");
    await pod.put(Heart, Bpm);
    await register(pod, [
      { forClass: `${NS.SCHEMA}PropertyValue`, container: url(`${Fitbit}health/heart-rate/`) },
    ]);
    caller = await connect({
      ...pod.port,
      head: async (target) =>
        target === url(`${Fitbit}health/`)
          ? { acl: url("rules/42"), auxiliaryResources: [url("rules/42")], exists: true }
          : head(target),
    });
    const result = await answer("pod_write", {
      url: url("rules/42"),
      content: "x",
      contentType: "text/plain",
      ifMatch: (await pod.port.read(url("rules/42"))).etag,
    });
    expect(result.refused).toBe(true);
    expect(await pod.text("rules/42")).toBe("rules");
  });
});
