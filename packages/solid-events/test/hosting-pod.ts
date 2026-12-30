// AUTHORED-BY GPT-6.3 Astra
/** Conditional storage and the same narrow access interface as the pod adapter.
 * Deliberately keep file data, roles and ETags independent for race tests. */
import { createRequire } from "node:module";
import { buildListingDataset } from "@jeswr/ldp-container";
import type { DataFactory } from "@rdfjs/types";
import type {
  GuestRole,
  HostedFile,
  HostingAccess,
  HostingPaths,
  HostingWrite,
} from "../src/hosting-access.js";
import { entities } from "../src/model.js";

const n3 = createRequire(import.meta.resolve("@jeswr/model-runtime"))("n3") as typeof import("n3");
export const factory: DataFactory = n3.DataFactory;
export const owner = "https://host.example/profile#me",
  root = "https://host.example/",
  helper = "https://riley.example/#me",
  second = "https://julian.example/#me",
  guest = "https://guest.example/#me";
const instances = new Map<typeof fetch, HostingAccess>();
export function createHostingAccess({ fetch }: { fetch: typeof globalThis.fetch }, url: string) {
  const access = instances.get(fetch);
  if (!access || access.paths.eventUrl !== url) throw Error("Other event");
  return access;
}
export function hostingPaths(storageRoot: string, eventId: string): HostingPaths {
  const base = `${storageRoot}hosted/events/`,
    folder = `${base + eventId}/`,
    hosting = `${folder}hosting/`;
  return {
    base,
    folder,
    hosting,
    eventUrl: `${folder}index.ttl`,
    log: `${hosting}owner.ttl`,
    invitees: `${folder}invitees/`,
    replies: `${folder}rsvps/`,
    assignment(id) {
      const folder = `${hosting + id}/`;
      return { folder, brief: `${folder}brief.ttl`, request: `${folder}request.ttl` };
    },
  };
}
export function hostedTarget(url: string) {
  const match =
    /^(https:\/\/[^/]+\/)hosted\/events\/([a-z0-9-]+)\/(?:index.ttl|hosting\/([a-z0-9-]+)\/brief.ttl)$/.exec(
      url,
    );
  if (!match?.[1] || !match[2]) return;
  return {
    storageRoot: match[1],
    eventId: match[2],
    eventUrl: hostingPaths(match[1], match[2]).eventUrl,
    assignmentId: match[3],
  };
}

export function makePod() {
  const id = crypto.randomUUID(),
    paths = hostingPaths(root, id),
    files = new Map<string, { text: string; etag: string }>(),
    assignments = new Map<string, string>(),
    guests = new Map<string, GuestRole>(),
    changes: HostingWrite[] = [],
    reads: string[] = [],
    registrations: string[] = [],
    retired = new Set<string>(),
    abandoned: HostingWrite[] = [];
  let version = 0;
  function tag() {
    return `"tag-${++version}"`;
  }
  const hooks: {
    before?: (w: HostingWrite) => Promise<void> | void;
    after?: (w: HostingWrite) => Promise<void> | void;
    read?: (url: string) => void;
    denied?: string;
    policy?: (file: HostedFile) => void;
    session?: () => void;
  } = {};
  function put(url: string, text = "") {
    files.set(url, { text, etag: tag() });
  }
  const policies = new Map<string, string>();
  function file(url: string): HostedFile {
    const stored = files.get(url);
    if (!stored) throw Object.assign(Error(`Missing ${url}`), { status: 404 });
    if (!policies.has(url)) policies.set(url, tag());
    const result: HostedFile = {
      url,
      etag: stored.etag,
      control: `${url}.acl`,
      policyEtag: policies.get(url) ?? "",
      model: "wac",
    };
    hooks.policy?.(result);
    return result;
  }
  function children(url: string) {
    return [...files.keys()].filter(
      (k) =>
        k.startsWith(url) && k !== url && !k.slice(url.length).replace(/\/$/, "").includes("/"),
    );
  }
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(paths.base)) throw Error("Outside hosted storage");
    const headers = new Headers(init?.headers),
      method = init?.method;
    if (method === "PUT" || method === "DELETE") {
      const w = { url, target: url, method, ifMatch: headers.get("if-match") } as HostingWrite;
      await hooks.before?.(w);
      const expected = files.get(url)?.etag;
      if (expected ? w.ifMatch !== expected : headers.get("if-none-match") !== "*")
        return new Response(null, { status: 412 });
      if (method === "PUT") put(url, String(init?.body));
      else files.delete(url);
      changes.push(w);
      await hooks.after?.(w);
      return new Response(null, { status: 204 });
    }
    reads.push(url);
    hooks.read?.(url);
    if (url === hooks.denied) return new Response(null, { status: 403 });
    const stored = files.get(url);
    if (!stored) return new Response(null, { status: 404 });
    const body = url.endsWith("/")
      ? await entities.Event.storeToTurtle(
          new n3.Store(
            buildListingDataset(
              url,
              children(url).map((url) => ({
                url,
                title: "member",
                modified: null,
                contentType: null,
                types: [],
                size: null,
              })),
            ),
          ),
        )
      : stored.text;
    return new Response(method === "HEAD" ? null : body, {
      headers: { etag: stored.etag, "content-type": "text/turtle" },
    });
  };
  const access: HostingAccess = {
    paths,
    async prepareEvent(guard) {
      for (const url of [
        paths.base,
        paths.folder,
        paths.hosting,
        paths.replies,
        paths.invitees,
        paths.eventUrl,
        paths.log,
      ]) {
        if (!files.has(url)) {
          await guard({ method: "PUT", target: url, url, ifMatch: null });
          put(url);
        }
      }
      return { invitation: file(paths.eventUrl), log: file(paths.log) };
    },
    async preparePrivate(url, guard) {
      if (files.has(url)) throw Error("Private file exists");
      const w: HostingWrite = { method: "PUT", target: url, url, ifMatch: null };
      await guard(w);
      await hooks.before?.(w);
      put(url);
      changes.push(w);
      await hooks.after?.(w);
      return file(url);
    },
    async checkPrivate(url) {
      if (url === hooks.denied) throw Error("No access");
      return file(url).etag;
    },
    async register(guard) {
      await guard({
        method: "PUT",
        target: `${root}settings/private`,
        url: `${root}settings/private`,
        ifMatch: tag(),
      });
      if (!registrations.includes(paths.eventUrl)) registrations.push(paths.eventUrl);
    },
    async guestRights() {
      return {
        invitation: file(paths.eventUrl),
        replies: file(paths.replies),
        guests: [...guests].map(([webId, role]) => ({ webId, role })),
      };
    },
    async setGuestRights(webId, role, expected, guard, pending) {
      if (JSON.stringify(expected) !== JSON.stringify(await access.guestRights()))
        throw Error("Stale rights");
      abandoned.push(...(pending ?? []));
      const update = async (f: HostedFile, next: GuestRole | null, grant?: GuestRole) => {
        const w: HostingWrite = {
          method: "PUT",
          target: f.url,
          url: f.control,
          ifMatch: f.policyEtag,
          grant,
        };
        await guard(w);
        await hooks.before?.(w);
        if (f.policyEtag !== file(f.url).policyEtag) throw Error("Stale policy");
        if (next) guests.set(webId, next);
        else guests.delete(webId);
        policies.set(f.url, tag());
        changes.push(w);
        await hooks.after?.(w);
      };
      if (!guests.has(webId) && role) await update(expected.invitation, "viewer", "viewer");
      if (role === "commenter" && guests.get(webId) !== "commenter")
        await update(expected.replies, "commenter", "commenter");
      if (role !== "commenter" && guests.get(webId) === "commenter")
        await update(expected.replies, "viewer");
      if (!role && guests.has(webId)) await update(expected.invitation, null);
      return access.guestRights();
    },
    async prepareAssignment(id, guard) {
      const { folder, brief, request } = paths.assignment(id);
      for (const url of [folder, brief, request]) await access.preparePrivate(url, guard);
      return { brief: file(brief), request: file(request) };
    },
    async grantAssignment(id, webId, expected, guard) {
      for (const [f, grant] of [
        [expected.request, "editor"],
        [expected.brief, "viewer"],
      ] as const) {
        const w: HostingWrite = {
          method: "PUT",
          target: f.url,
          url: f.control,
          ifMatch: f.policyEtag,
          grant,
        };
        await guard(w);
        await hooks.before?.(w);
        if (retired.has(id) || file(f.url).policyEtag !== w.ifMatch) throw Error("Closed");
        policies.set(f.url, tag());
        assignments.set(id, webId);
        changes.push(w);
        await hooks.after?.(w);
      }
      return access.assignmentRights(id, webId);
    },
    async assignmentRights(id, webId) {
      if (retired.has(id) || assignments.get(id) !== webId) throw Error("Unexpected access");
      const { brief, request } = paths.assignment(id);
      return { brief: file(brief), request: file(request) };
    },
    async retireAssignment(id, guard, pending) {
      const { brief, request } = paths.assignment(id);
      abandoned.push(...(pending ?? []));
      for (const url of [brief, request]) {
        if (!files.has(url)) continue;
        const w: HostingWrite = {
          method: "PUT",
          target: url,
          url: `${url}.acl`,
          ifMatch: file(url).policyEtag,
        };
        await guard(w);
        await hooks.before?.(w);
        policies.set(url, tag());
        assignments.delete(id);
        put(url);
        changes.push(w);
        await hooks.after?.(w);
      }
      retired.add(id);
    },
    async checkRetired(id) {
      if (!retired.has(id) || assignments.has(id)) throw Error("Still open");
    },
    async deleteHostedEvent(plan, guard) {
      if (guests.size || assignments.size || file(paths.log).etag !== plan.logEtag)
        throw Error("Unsafe deletion");
      for (const url of [
        ...plan.replyUrls,
        ...plan.inviteeUrls,
        ...plan.historyUrls,
        paths.eventUrl,
        paths.log,
      ]) {
        if (!files.has(url)) continue;
        const w: HostingWrite = { method: "DELETE", target: url, url, ifMatch: file(url).etag };
        await guard(w);
        await hooks.before?.(w);
        files.delete(url);
        changes.push(w);
        await hooks.after?.(w);
      }
      registrations.length = 0;
      for (const url of files.keys()) if (url.startsWith(paths.folder)) files.delete(url);
    },
  };
  instances.set(fetch, access);
  const options = {
    owner,
    storageRoot: root,
    factory,
    fetch,
    sessionGuard: () => hooks.session?.(),
    now: () => new Date("2026-12-20T19:23:10.000Z"),
  };
  return {
    id,
    paths,
    files,
    put,
    access,
    children,
    guests,
    assignments,
    retired,
    changes,
    reads,
    hooks,
    registrations,
    options,
    abandoned,
  };
}
