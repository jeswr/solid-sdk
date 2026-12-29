// AUTHORED-BY Claude Opus 5.5
// Memory LWS storage with advertised access grant and request services, for role-layer tests.
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { vi } from "vitest";
import type { LwsSetGrantsOptions } from "../src/roles/index.js";

const ROOT = "https://storage.example/root/";
const ID = "https://storage.example/";
const BOB = "https://id.example/bob";
const CONTEXT = "https://www.w3.org/ns/lws/v1";
const LWS = "https://www.w3.org/ns/lws#";
const MEDIA = "application/lws+json";

export async function lwsSetup() {
  const memory = createMemoryStorage({ protocol: "lws", root: ROOT, pageSize: 2 });
  const grants = (await memory.create(ROOT, null, { kind: "container" })).url;
  const requests = (await memory.create(ROOT, null, { kind: "container" })).url;
  const target = (await memory.create(ROOT, "note", { contentType: "text/plain" })).url;
  const other = (await memory.create(ROOT, "other", { contentType: "text/plain" })).url;
  const comments = (await memory.create(ROOT, null, { kind: "container" })).url;
  memory.features.accessControl = {
    state: "available",
    evidence: "fixture",
    detail: { model: "odrl-grants" },
  };
  for (const [key, endpoint] of [
    ["accessGrants", grants],
    ["accessRequests", requests],
  ] as const)
    memory.features[key] = {
      state: "available",
      evidence: "fixture",
      detail: { endpoint, profiles: [`${LWS}AccessProfile`] },
    };
  const storage = {
    ...memory,
    create: vi.fn(memory.create),
    read: vi.fn(memory.read),
    delete: vi.fn(memory.delete),
    listAll: vi.fn(memory.listAll),
  };
  const policy = (
    agent: string = BOB,
    value: string[] = [target],
    action: string[] = ["read"],
    constraint?: unknown[],
  ) => ({
    type: ["AccessPolicy"],
    action,
    assignee: agent,
    target: { type: "StorageResource", value },
    ...(constraint && { constraint }),
  });
  const doc = (access: unknown[] = [policy()], type = "AccessGrant") => ({
    "@context": [CONTEXT],
    type: [type],
    storage: ID,
    access,
  });
  const seed = async (body: unknown = doc(), container = grants) =>
    (await memory.create(container, JSON.stringify(body), { contentType: MEDIA })).url;
  const bodies = async (container = grants) => {
    const out: { id: string; body: Record<string, unknown> }[] = [];
    for await (const entry of memory.listAll(container))
      out.push({ id: entry.url, body: JSON.parse(await (await memory.read(entry.url)).text()) });
    return out;
  };
  const options = {
    storage,
    storageId: ID,
  } as LwsSetGrantsOptions & { storage: typeof storage };
  return {
    memory,
    storage,
    options,
    target,
    other,
    comments,
    grants,
    requests,
    policy,
    doc,
    seed,
    bodies,
  };
}
