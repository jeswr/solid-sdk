// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { readContainerMembers } from "@jeswr/ldp-container";
import {
  type AcpDialect,
  createAccessClient,
  type EffectivePolicy,
  ownerPolicy,
  writeAcp,
} from "@jeswr/pod-access";
import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient, type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { type Mock, vi } from "vitest";
import {
  createEventsRepository,
  EVENT_STATUS,
  type EventData,
  type EventsRepositoryOptions,
} from "../src/index.js";

export const ROOT = "https://host.example/";
export const OWNER = `${ROOT}profile/card#me`;
export const session = (fetch: typeof globalThis.fetch) => ({
  fetch,
  storageUrl: ROOT,
  webId: OWNER,
  mode: "solid",
});
export const ownerGrant = (
  acl: string,
  _target: string,
  who: EffectivePolicy["grants"][number]["who"],
): EffectivePolicy["grants"][number] => ({
  modes: new Set(["read", "write", "control"]),
  who,
  except: [],
  appliesTo: "both",
  source: { url: acl, node: `${acl}#rule` },
});
export const eventData = (): EventData => ({
  name: "Supper",
  startDate: new Date("2027-02-01T18:00:00Z"),
  organizer: OWNER,
  eventStatus: EVENT_STATUS.scheduled,
  guestListVisible: false,
  visibility: "link",
  publication: "published",
  created: new Date("2026-11-11T12:00:00Z"),
  modified: new Date("2026-11-11T12:00:00Z"),
});
export function harness(owner = OWNER, model: "wac" | "acp" = "wac", rel = "acl") {
  const suffix = model === "wac" ? ".acl" : ".acr";
  const storage = createMemoryStorage({ root: ROOT, protocol: "solid" });
  storage.features.accessControl = {
    state: "available",
    detail: { model },
    evidence: "fixture",
  };
  const head = storage.head.bind(storage);
  storage.head = async (...args) => {
    const result = await head(...args);
    return {
      ...result,
      allow: model === "acp" ? null : result.allow,
      links: new Map([
        ...result.links,
        [rel.toLowerCase(), [{ target: args[0] + suffix, params: {} }]],
      ]),
    };
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    try {
      if (method === "POST") {
        const name = new Headers(init?.headers).get("slug") ?? "assigned.ttl";
        const created = await storage.create(url, String(init?.body ?? ""), {
          name,
          contentType: "text/turtle",
        });
        return new Response(null, { status: 201, headers: { location: created.url } });
      }
      if (method === "PUT") {
        const headers = new Headers(init?.headers);
        if (headers.get("if-none-match") === "*") {
          await storage.create(new URL(".", url).href, String(init?.body ?? ""), {
            name: url.split("/").at(-1),
            contentType: headers.get("content-type") ?? "text/turtle",
          });
        } else
          await storage.write(url, String(init?.body ?? ""), {
            contentType: "text/turtle",
            ifMatch: headers.get("if-match") ?? "missing",
          });
        return new Response(null, { status: 201 });
      }
      const result = await storage.read(url);
      return new Response(await result.text(), {
        headers: {
          "content-type": "text/turtle",
          etag: result.etag ?? "",
          link: `<${url}${suffix}>; rel="${rel}"`,
          "wac-allow": `user="read write control",public=""`,
        },
      });
    } catch (error) {
      if (error instanceof StorageError) return new Response(null, { status: error.status ?? 500 });
      throw error;
    }
  };
  vi.mocked(createPodClient).mockResolvedValue({ storage, features: storage.features } as Awaited<
    ReturnType<typeof createPodClient>
  >);
  vi.mocked(readContainerMembers).mockImplementation(async (_fetch, url) => {
    try {
      const entries = [];
      for await (const e of storage.listAll(url))
        entries.push({ url: e.url, container: e.kind === "container" });
      return entries;
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return null;
      throw error;
    }
  });
  const register: Mock<(...args: unknown[]) => Promise<unknown>> = vi
    .fn()
    .mockResolvedValue(undefined);
  const unregister: Mock<(...args: unknown[]) => Promise<unknown>> = vi
    .fn()
    .mockResolvedValue(undefined);
  vi.mocked(createTypeIndex).mockReturnValue({ register, unregister } as unknown as ReturnType<
    typeof createTypeIndex
  >);
  return {
    storage,
    fetch,
    register,
    unregister,
    repository: createEventsRepository({ fetch, storageRoot: ROOT, owner }),
  };
}

/** The same behaviour is required of both access models. */
export async function open(model: "wac" | "acp", options: Partial<EventsRepositoryOptions> = {}) {
  const pod = harness(OWNER, model);
  const acpDialect: AcpDialect | undefined = model === "acp" ? "css" : undefined;
  if (model === "acp")
    await pod.storage.create(
      ROOT,
      await writeAcp(ownerPolicy(OWNER, true), ROOT, `${ROOT}.acr`, "css"),
      { name: ".acr", contentType: "text/turtle" },
    );
  const repository = createEventsRepository({
    fetch: pod.fetch,
    storageRoot: ROOT,
    owner: OWNER,
    acpDialect,
    ...options,
  });
  const access = createAccessClient({ storage: pod.storage, acpDialect });
  /** Each named agent's modes on a document, the organiser left out. */
  const modes = async (target: string) => {
    const found: Record<string, string[]> = {};
    for (const { agent, modes } of await access.grants(target)) {
      if (agent === OWNER) continue;
      const key = typeof agent === "string" ? agent : (Object.keys(agent)[0] as string);
      found[key] = [...new Set([...(found[key] ?? []), ...modes])].sort();
    }
    return found;
  };
  const list = async () =>
    (await repository.invitees((await repository.list())[0] as never)).map((g) => g.webId);
  return { ...pod, repository, access, modes, list, suffix: model === "acp" ? ".acr" : ".acl" };
}
/** Fail access writes to one document while `on`, counting from its nth write. */
export function refuse(storage: StorageClient, target: string, nth = 1) {
  const write = storage.write.bind(storage);
  const state = { on: true, seen: 0 };
  storage.write = async (at, ...rest) => {
    // writeRdf goes through write too.
    if (at === target && state.on && ++state.seen >= nth) throw new Error("offline");
    return write(at, ...rest);
  };
  return state;
}
