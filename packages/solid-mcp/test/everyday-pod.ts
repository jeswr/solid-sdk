// AUTHORED-BY Claude Opus 5.6
/** A private WAC memory pod behind a real MCP client, and builders for the Suite's documents. */
import { ownerOnlyWacAcl } from "@jeswr/pkg-memory";
import { createMemoryPodPort } from "@jeswr/pkg-memory/testing";
import { buildBookmark } from "@jeswr/solid-bookmark";
import { buildDocument } from "@jeswr/solid-docs";
import { buildCalendar, buildEvent, type CalendarEvent } from "@jeswr/solid-scheduling/events";
import { buildTask, buildTracker, type TaskData } from "@jeswr/solid-task-model";
import { buildPeopleIndex, buildPerson, type ContactData } from "@jeswr/solid-task-model/contacts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DataFactory as df, type Store, Writer } from "n3";
import type { PodPort } from "../src/pod-port.js";
import { createSolidMcpServer } from "../src/server.js";

export const ROOT = "https://pod.example/alice/";
export const OWNER = `${ROOT}profile/card#me`;
const ACL = "http://www.w3.org/ns/auth/acl#";
export const url = (path: string) => new URL(path, ROOT).href;

export function turtle(store: Iterable<import("@rdfjs/types").Quad>): string {
  let text = "";
  const writer = new Writer({ format: "text/turtle" });
  for (const quad of store)
    writer.addQuad(quad.subject as never, quad.predicate as never, quad.object as never);
  writer.end((_error, result) => {
    text = result;
  });
  return text;
}

export interface EverydayPod {
  port: PodPort;
  put(path: string, body: string | Store, contentType?: string): Promise<void>;
  text(path: string): Promise<string>;
  paths(): string[];
  /** Give someone else access: a WebID, or "public", by the folder's default rules. */
  share(path: string, who: string): Promise<void>;
  /** Give the public access to the item itself only, as a pod's front page often has. */
  frontPage(): Promise<void>;
}

export async function everydayPod(overrides: Partial<PodPort> = {}): Promise<EverydayPod> {
  const memory = createMemoryPodPort({ root: ROOT, webId: OWNER });
  const paths = new Set<string>();
  const base: PodPort = {
    ...memory,
    async write(target, body, contentType, cond) {
      const result = await memory.write(target, body, contentType, cond);
      paths.add(target);
      return result;
    },
    async delete(target, cond) {
      await memory.delete(target, cond);
      paths.delete(target);
    },
    async head(target) {
      const acl = `${target}.acl`;
      return { acl, auxiliaryResources: [acl], exists: paths.has(target) };
    },
  };
  const put = async (path: string, body: string | Store, contentType = "text/turtle") => {
    await base.write(
      url(path),
      new TextEncoder().encode(typeof body === "string" ? body : turtle(body)),
      contentType,
      {},
    );
  };
  const aclFor = (path: string) =>
    ownerOnlyWacAcl(url(path), OWNER, `${url(path)}.acl`, path === "" || path.endsWith("/"));
  await put(".acl", aclFor(""));
  await put(
    "profile/card",
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. <${OWNER}> <http://www.w3.org/ns/pim/space#preferencesFile> <${url("settings/prefs.ttl")}>; solid:publicTypeIndex <${url("settings/publicTypeIndex.ttl")}>.`,
  );
  await put(
    "settings/prefs.ttl",
    `<${OWNER}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${url("settings/privateTypeIndex.ttl")}>.`,
  );
  const rule = (store: Store, name: string, who: string, scopes: readonly string[]) => {
    const subject = df.namedNode(`${url("")}#${name}`);
    store.addQuad(
      subject,
      df.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
      df.namedNode(`${ACL}Authorization`),
    );
    store.addQuad(subject, df.namedNode(`${ACL}mode`), df.namedNode(`${ACL}Read`));
    if (who === "public")
      store.addQuad(
        subject,
        df.namedNode(`${ACL}agentClass`),
        df.namedNode("http://xmlns.com/foaf/0.1/Agent"),
      );
    else store.addQuad(subject, df.namedNode(`${ACL}agent`), df.namedNode(who));
    return (path: string) => {
      for (const scope of scopes)
        store.addQuad(subject, df.namedNode(ACL + scope), df.namedNode(url(path)));
      return store;
    };
  };
  return {
    port: { ...base, ...overrides },
    put,
    text: async (path) => new TextDecoder().decode((await memory.read(url(path))).body),
    paths: () => [...paths].map((path) => path.slice(ROOT.length)).sort(),
    share: (path, who) =>
      put(`${path}.acl`, rule(aclFor(path) as Store, "other", who, ["accessTo", "default"])(path)),
    frontPage: () => put(".acl", rule(aclFor("") as Store, "front", "public", ["accessTo"])("")),
  };
}

export async function register(
  pod: EverydayPod,
  entries: readonly { forClass: string; instance?: string; container?: string }[],
  index = "settings/privateTypeIndex.ttl",
): Promise<void> {
  await pod.put(
    index,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>. <> a solid:TypeIndex.\n${entries
      .map(
        (entry, at) =>
          `<#r${at}> a solid:TypeRegistration; solid:forClass <${entry.forClass}>${entry.instance ? `; solid:instance <${entry.instance}>` : ""}${entry.container ? `; solid:instanceContainer <${entry.container}>` : ""}.`,
      )
      .join("\n")}`,
  );
}

export interface Caller {
  client: Client;
  // biome-ignore lint/suspicious/noExplicitAny: each test asserts the shape it expects.
  call(name: string, input?: Record<string, unknown>): Promise<any>;
  refuse(name: string, input?: Record<string, unknown>): Promise<string>;
}

/** Everything goes through the protocol, so schemas and structured output are checked too. */
export async function connect(
  port: PodPort,
  options: { readOnly?: boolean; timeZone?: string } = {},
): Promise<Caller> {
  const server = createSolidMcpServer({ pod: port, readOnly: false, ...options });
  const client = new Client({ name: "test", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(left), server.connect(right)]);
  // Listing first makes the client check every structured result against the output schema.
  await client.listTools();
  const run = (name: string, input: Record<string, unknown>) =>
    client.callTool({ name, arguments: input }) as Promise<{
      isError?: boolean;
      structuredContent?: unknown;
      content: { text: string }[];
    }>;
  return {
    client,
    async call(name, input = {}) {
      const result = await run(name, input);
      if (result.isError) throw new Error(result.content[0]?.text);
      const text = JSON.parse(result.content[0]?.text as string);
      if (JSON.stringify(text) !== JSON.stringify(result.structuredContent))
        throw new Error("text and structured content differ");
      return text;
    },
    async refuse(name, input = {}) {
      const result = await run(name, input);
      if (!result.isError) throw new Error(`${name} was expected to refuse`);
      return result.content[0]?.text as string;
    },
  };
}

export const seed = {
  calendar: (pod: EverydayPod, slug: string, title: string) =>
    pod.put(`calendar/${slug}.ttl`, buildCalendar(url(`calendar/${slug}.ttl`), { title })),
  event: (pod: EverydayPod, slug: string, id: string, event: CalendarEvent) =>
    pod.put(`calendar/${slug}/${id}.ttl`, buildEvent(url(`calendar/${slug}/${id}.ttl`), event)),
  list: (pod: EverydayPod, slug: string, title: string) =>
    pod.put(
      `tasks/projects/${slug}.ttl`,
      buildTracker(url(`tasks/projects/${slug}.ttl`), {
        title,
        stateStore: url(`tasks/projects/${slug}/`),
      }),
    ),
  task: (
    pod: EverydayPod,
    slug: string,
    id: string,
    task: Omit<TaskData, "state"> & Partial<TaskData>,
  ) =>
    pod.put(
      `tasks/projects/${slug}/${id}.ttl`,
      buildTask(url(`tasks/projects/${slug}/${id}.ttl`), {
        state: "open",
        project: url(`tasks/projects/${slug}.ttl#this`),
        ...task,
      }),
    ),
  book: async (pod: EverydayPod, people: Record<string, ContactData>) => {
    const { buildAddressBook } = await import("@jeswr/solid-task-model/contacts");
    const book = url("contacts/book.ttl");
    await pod.put("contacts/book.ttl", buildAddressBook(book, { title: "Contacts" }));
    await pod.put(
      "contacts/people.ttl",
      buildPeopleIndex(
        `${book}#this`,
        Object.entries(people).map(([id, person]) => ({
          person: url(`contacts/people/${id}.ttl#this`),
          name: person.name,
        })),
      ),
    );
    for (const [id, person] of Object.entries(people))
      await pod.put(
        `contacts/people/${id}.ttl`,
        buildPerson(url(`contacts/people/${id}.ttl`), { ...person, inAddressBook: `${book}#this` }),
      );
  },
  note: (
    pod: EverydayPod,
    path: string,
    title: string,
    body: string,
    modified = "2026-12-01T10:00:00Z",
  ) => pod.put(path, buildDocument(url(path), { title, body, now: new Date(modified) })),
  bookmark: (pod: EverydayPod, id: string, data: Parameters<typeof buildBookmark>[1]) =>
    pod.put(`bookmarks/${id}.ttl`, buildBookmark(url(`bookmarks/${id}.ttl`), data)),
};
