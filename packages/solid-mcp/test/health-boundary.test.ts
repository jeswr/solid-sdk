// AUTHORED-BY Claude Opus 5.6
/** What the Health app keeps must not be reachable through any tool that does not check a purpose. */
import { NS } from "@jeswr/suite-vocab";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HEALTH_DATA_DENIED } from "../src/personal-data.js";
import { search } from "../src/pod.js";
import type { PodPort } from "../src/pod-port.js";
import {
  type Caller,
  connect,
  type EverydayPod,
  everydayPod,
  register,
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

  it("ignores a registration that points outside the pod", async () => {
    await register(pod, [
      { forClass: `${NS.HEALTH}Observation`, container: "https://other.example/alice/fitness/" },
    ]);
    caller = await connect(pod.port);
    expect((await answer("pod_read", { url: url("fitness/plan.md") })).text).toContain(SECRET);
  });
});
