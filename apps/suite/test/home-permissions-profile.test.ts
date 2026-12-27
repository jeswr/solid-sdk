// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// "Make private" in Permissions also took the public Read off the account's own profile. Apps and
// servers read it without signing in, so its owner could be locked out of everything.
import { parseRdf } from "@jeswr/fetch-rdf";
import { readWac } from "@jeswr/pod-access";
import { NS } from "@jeswr/suite-vocab";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyScopedSharing, loadScopedSharing } from "../src/apps/drive/lib/sharing/adapter";
import { DriveSharingAdapter } from "../src/apps/drive/lib/sharing/share-adapter";
import { subjectOf } from "../src/apps/home/lib/model/rdf";
import {
  AclConflictError,
  type AgentRow,
  applyRevoke,
  isProfileLine,
  keepProfileReadable,
  loadPermissions,
  makeProfileReadable,
  PROFILE_STAYS_PUBLIC,
  ProfileNotKeptError,
  planRevoke,
  profileLines,
  profileReadable,
} from "../src/apps/home/lib/permissions";
import { leftOverPlaces } from "../src/apps/home/lib/permissions/left-over";
import { revokeCopy } from "../src/apps/home/lib/permissions/view";
import { clearInside } from "../src/shell/share/inside-access";

const ROOT = "https://pod.test/alice/";
const FOLDER = `${ROOT}profile/`;
const CARD = `${FOLDER}card`;
const ME = `${CARD}#me`;
const BOB = "https://bob.test/profile#me";
const NOTE = `${ROOT}notes/a.ttl`;
const PREFIX =
  "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix pa: <https://jeswr.org/ns/pod-access#>. @prefix ldp: <http://www.w3.org/ns/ldp#>.";
const EVERYONE = "acl:agentClass foaf:Agent";
const rule = (who: string, on: string, modes: string, more = "") =>
  `[] a acl:Authorization; ${who}; ${on}; acl:mode ${modes}${more ? `; ${more}` : ""}.`;
const own = (url: string) => `acl:accessTo <${url}>`;
const all = (url: string) => `acl:accessTo <${url}>; acl:default <${url}>`;
const owner = (on: string) => rule(`acl:agent <${ME}>`, on, "acl:Read, acl:Write, acl:Control");
const acl = (...rules: string[]) => `${PREFIX}\n${rules.join("\n")}`;

/** A server with WAC: what it holds, and what it lets a stranger read after every write. */
function server(rules: Record<string, string>) {
  const container = (url: string, ...items: string[]) =>
    `${PREFIX} <${url}> a ldp:Container${items.map((item) => `; ldp:contains <${item}>`).join("")}.`;
  const docs = new Map<string, string>([
    [ROOT, container(ROOT, FOLDER, `${ROOT}notes/`)],
    [FOLDER, container(FOLDER, CARD)],
    [`${ROOT}notes/`, container(`${ROOT}notes/`, NOTE)],
    [CARD, `<${ME}> <http://xmlns.com/foaf/0.1/name> "Alice".`],
    [NOTE, `<${NOTE}> <http://purl.org/dc/terms/title> "Note".`],
    [`${ROOT}.acl`, acl(owner(all(ROOT)))],
    ...Object.entries(rules),
  ]);
  const versions = new Map<string, number>();
  const etag = (url: string) => `"${versions.get(url) ?? 0}"`;
  const writes: string[] = [];
  /** Whether the profile was open to strangers after each write. */
  const open: boolean[] = [];
  const answers = { refuse: 0, status: 412, link: true, weak: false };
  const everyone = async (url: string): Promise<readonly string[]> => {
    for (let at = url; ; at = new URL(at.endsWith("/") ? ".." : ".", at).href) {
      const text = docs.get(`${at}.acl`);
      if (!text) continue;
      const dataset = await parseRdf(text, "text/turtle", { baseIRI: `${at}.acl` });
      const { grants } = readWac(dataset, at, `${at}.acl`, "css");
      return grants
        .filter(({ appliesTo }) => appliesTo !== (at === url ? "members" : "resource"))
        .filter(({ who }) => who.some((c) => c.length === 1 && c[0]?.kind === "public"))
        .flatMap(({ modes }) => [...modes]);
    }
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers({ "content-type": "text/turtle" });
    if (answers.link && !url.endsWith(".acl")) headers.set("link", `<${url}.acl>; rel="acl"`);
    if (method === "PUT") {
      const sent = new Headers(init?.headers);
      if (answers.refuse-- > 0) return new Response(null, { status: answers.status });
      const held = docs.has(url);
      if (sent.get("if-none-match") === "*" ? held : sent.get("if-match") !== etag(url))
        return new Response(null, { status: 412 });
      docs.set(url, String(init?.body));
      versions.set(url, (versions.get(url) ?? 0) + 1);
      writes.push(url);
      open.push((await everyone(CARD)).includes("read"));
      return new Response(null, { status: 205 });
    }
    const body = docs.get(url);
    if (body === undefined) return new Response("", { status: 404, headers });
    headers.set("etag", `${answers.weak ? "W/" : ""}${etag(url)}`);
    return Object.defineProperty(
      new Response(method === "HEAD" ? null : body, { headers }),
      "url",
      { value: url },
    );
  });
  const options = { fetch, storage: ROOT, webId: ME };
  const session = { fetch, storageUrl: ROOT, webId: ME, mode: "solid" as const };
  const load = () => loadPermissions({ ...options, maxDepth: 8 });
  return { docs, writes, open, answers, everyone, options, session, load };
}
const publicRow = (rows: readonly AgentRow[]) =>
  rows.find((row) => row.kind === "public") as AgentRow;
const shared = { [`${NOTE}.acl`]: acl(owner(own(NOTE)), rule(EVERYONE, own(NOTE), "acl:Read")) };
const cardRules = (...rules: string[]) => ({ [`${CARD}.acl`]: acl(owner(own(CARD)), ...rules) });
const makePrivate = async (pod: ReturnType<typeof server>) =>
  applyRevoke(planRevoke(await pod.load(), "make-private", ROOT, ME), pod.options);

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("taking away all public access leaves the profile readable", () => {
  const withoutStorage = () =>
    server({
      [`${ROOT}.acl`]: acl(owner(all(ROOT)), rule(EVERYONE, own(ROOT), "acl:Read")),
      ...cardRules(rule(EVERYONE, own(CARD), "acl:Read")),
    });
  const removeListing = async (
    pod: ReturnType<typeof server>,
    claimsRoot = true,
    ignoreWrite = false,
    protectSignIn = true,
  ) => {
    const plan = planRevoke(await pod.load(), "make-private", ROOT, ME);
    return applyRevoke(plan, {
      ...pod.options,
      protectSignIn,
      fetch: async (input, init) => {
        if (ignoreWrite && String(input) === CARD && init?.method === "PUT")
          return new Response(null, { status: 205 });
        const response = await pod.options.fetch(input, init);
        if (String(input) === ROOT && claimsRoot)
          response.headers.append("link", `<${NS.PIM}Storage>; rel="type"`);
        return response;
      },
    });
  };
  it("keeps the storage discoverable before closing the listing on a server without a profile link", async () => {
    const pod = withoutStorage();
    const { undo } = await removeListing(pod);
    expect(pod.writes).toEqual([CARD, `${ROOT}.acl`]);
    const dataset = await parseRdf(pod.docs.get(CARD) as string, "text/turtle", { baseIRI: CARD });
    const actor = subjectOf(dataset, ME);
    expect(actor.iris(`${NS.PIM}storage`)).toEqual([ROOT]);
    expect(actor.texts(`${NS.FOAF}name`)).toEqual(["Alice"]);
    expect(await pod.everyone(ROOT)).toEqual([]);
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    await applyRevoke(undo, pod.options);
    await removeListing(pod);
    expect(pod.writes.filter((url) => url === CARD)).toHaveLength(1);
  });
  it.each([
    "unknown",
    "weak",
    "conflict",
    "unconfirmed",
    "not-agreed",
  ])("stops before closing the listing if sign-in might break (%s)", async (reason) => {
    const pod = withoutStorage();
    if (reason === "weak") pod.answers.weak = true;
    if (reason === "conflict") pod.answers.refuse = 1;
    await expect(
      removeListing(pod, reason !== "unknown", reason === "unconfirmed", reason !== "not-agreed"),
    ).rejects.toBeInstanceOf(ProfileNotKeptError);
    expect(pod.writes).toEqual([]);
    expect(await pod.everyone(ROOT)).toEqual(["read"]);
  });
  it("shows the signed-in account's profile as Identity even without an explicit person type", async () => {
    const pod = server({ ...shared, ...cardRules(rule(EVERYONE, own(CARD), "acl:Read")) });
    const row = publicRow((await pod.load()).rows);
    expect(profileLines(row, ME).map((line) => line.dataType?.label)).toEqual(["Identity"]);
    expect(row.lines).toHaveLength(2);
  });
  it.each([
    "*",
    '"other", "older"',
  ])("never writes a WAC rule against an ambiguous version %s", async (tag) => {
    const pod = server({ ...shared, ...cardRules(rule(EVERYONE, own(CARD), "acl:Read")) });
    const plan = planRevoke(await pod.load(), "make-private", ROOT, ME);
    const writes: string[] = [];
    await expect(
      applyRevoke(plan, {
        ...pod.options,
        fetch: async (input, init) => {
          if (init?.method === "PUT") writes.push(String(input));
          const response = await pod.options.fetch(input, init);
          response.headers.set("etag", tag);
          return response;
        },
      }),
    ).rejects.toBeInstanceOf(AclConflictError);
    expect(writes).toEqual([]);
  });
  it("never writes a rule that only lets people read it", async () => {
    const pod = server({ ...shared, ...cardRules(rule(EVERYONE, own(CARD), "acl:Read")) });
    const { undo } = await makePrivate(pod);
    expect(pod.writes).toEqual([`${NOTE}.acl`]);
    expect(await pod.everyone(NOTE)).toEqual([]);
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    const row = publicRow((await pod.load()).rows);
    expect(profileLines(row, ME)).toEqual(row.lines);
    await applyRevoke(undo, pod.options);
    expect(await pod.everyone(NOTE)).toEqual(["read"]);
  });
  it("takes away anything more that everyone can do with it", async () => {
    const pod = server(
      cardRules(rule(`${EVERYONE}, acl:AuthenticatedAgent`, own(CARD), "acl:Read, acl:Write")),
    );
    const before = publicRow((await pod.load()).rows);
    expect(profileLines(before, ME)).toEqual([]);
    const { undo } = await makePrivate(pod);
    expect(pod.writes).toEqual([`${CARD}.acl`]);
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    expect((await pod.load()).rows.map(({ kind }) => kind)).toEqual(["public"]);
    await applyRevoke(undo, pod.options);
    expect(await pod.everyone(CARD)).toEqual(expect.arrayContaining(["read", "write"]));
  });
  it.each([
    ["its folder", FOLDER],
    ["the whole pod", ROOT],
  ])("gives it a rule of its own before %s is closed", async (_name, folder) => {
    const pod = server({
      ...shared,
      [`${folder}.acl`]: acl(
        owner(all(folder)),
        rule(EVERYONE, all(folder), "acl:Read, acl:Append"),
        rule("acl:agentClass acl:AuthenticatedAgent", all(folder), "acl:Read, acl:Write"),
        rule(`acl:agent <${BOB}>`, all(folder), "acl:Read", 'foaf:note [ foaf:name "why" ]'),
        rule(`acl:agent <${BOB}>`, own(folder), "acl:Append"),
      ),
    });
    await makePrivate(pod);
    // The profile first, and open after every single write.
    expect(pod.writes[0]).toBe(`${CARD}.acl`);
    expect(pod.writes).toContain(`${folder}.acl`);
    expect(new Set(pod.open)).toEqual(new Set([true]));
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    expect(await pod.everyone(folder)).toEqual([]);
    const { rows } = await pod.load();
    // Others keep what the folder gives them, and signed-in people keep nothing.
    expect(rows.map(({ kind }) => kind).sort()).toEqual(["person", "public"]);
    const bobs = rows.find(({ id }) => id === BOB)?.lines.flatMap(({ resources }) => resources);
    expect(bobs?.find(({ url }) => url === CARD)?.modes).toEqual(["read"]);
    // It is no left-over of the folder's sharing, which one click would take away.
    expect(leftOverPlaces(publicRow(rows).lines).size).toBe(0);
  });
  it("keeps it when one folder line is removed by itself, whatever the rule's name", async () => {
    const pod = server({
      [`${FOLDER}.acl`]: acl(
        owner(all(FOLDER)),
        `<#all> a acl:Authorization; ${EVERYONE}; ${all(FOLDER)}; acl:mode acl:Read.`,
      ),
    });
    const line = publicRow((await pod.load()).rows).lines.find(({ resources }) =>
      resources.some(({ scope }) => scope === "members"),
    );
    if (!line) throw new Error("Missing line");
    expect(isProfileLine(line, ME)).toBe(false);
    await applyRevoke(planRevoke(line, "line", ROOT, ME), pod.options);
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    expect(await pod.everyone(`${FOLDER}other`)).toEqual([]);
  });
  it("makes a copy of the folder's rule the profile's own", async () => {
    const copy = rule(EVERYONE, own(CARD), "acl:Read", `pa:materializedFrom <${FOLDER}.acl>`);
    const pod = server({ [`${FOLDER}.acl`]: acl(owner(all(FOLDER))), ...cardRules(copy) });
    expect(leftOverPlaces(publicRow((await pod.load()).rows).lines).size).toBe(0);
    await clearInside([FOLDER], { type: "public" }, pod.session);
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    expect(new Set(pod.open)).toEqual(new Set([true]));
    // Doing it again changes nothing.
    const writes = pod.writes.length;
    await keepProfileReadable(pod.session);
    expect(pod.writes).toHaveLength(writes);
  });
  it("closes it by its own line alone", async () => {
    const pod = server({ ...shared, ...cardRules(rule(EVERYONE, own(CARD), "acl:Read")) });
    const line = publicRow((await pod.load()).rows).lines.find((line) => isProfileLine(line, ME));
    if (!line) throw new Error("Missing line");
    await applyRevoke(planRevoke(line, "line", ROOT, ME), pod.options);
    expect(await pod.everyone(CARD)).toEqual([]);
    expect(await pod.everyone(NOTE)).toEqual(["read"]);
  });
  it("doesn't open a profile that is closed already", async () => {
    const open = acl(owner(all(FOLDER)), rule(EVERYONE, all(FOLDER), "acl:Read"));
    const pod = server({ [`${FOLDER}.acl`]: open, ...cardRules() });
    await makePrivate(pod);
    expect(pod.writes).toEqual([`${FOLDER}.acl`]);
    const closed = server({ [`${FOLDER}.acl`]: acl(owner(all(FOLDER))) });
    await keepProfileReadable(closed.session);
    // Nor where no rules are found, or the profile is kept somewhere else.
    const bare = server({});
    bare.docs.delete(`${ROOT}.acl`);
    await keepProfileReadable(bare.session);
    await keepProfileReadable({ ...closed.session, webId: "https://id.test/alice#me" });
    expect([...closed.writes, ...bare.writes]).toEqual([]);
  });
});

describe("when the profile can't be kept", () => {
  const open = {
    [`${FOLDER}.acl`]: acl(owner(all(FOLDER)), rule(EVERYONE, all(FOLDER), "acl:Read")),
  };
  it("keeps the parent WAC grant when a successful profile write had no effect", async () => {
    const pod = server(open);
    const plan = planRevoke(await pod.load(), "make-private", ROOT, ME);
    await expect(
      applyRevoke(plan, {
        ...pod.options,
        fetch: async (input, init) =>
          String(input) === `${CARD}.acl` && init?.method === "PUT"
            ? new Response(null, { status: 205 })
            : pod.options.fetch(input, init),
      }),
    ).rejects.toBeInstanceOf(ProfileNotKeptError);
    expect(pod.writes).toEqual([]);
    expect(await pod.everyone(CARD)).toContain("read");
  });
  it("tries again when the rules changed, and then changes nothing at all", async () => {
    const pod = server(open);
    const plan = planRevoke(await pod.load(), "make-private", ROOT, ME);
    pod.answers.refuse = 3;
    await expect(applyRevoke(plan, pod.options)).rejects.toBeInstanceOf(ProfileNotKeptError);
    expect(pod.writes).toEqual([]);
    pod.answers.refuse = 1;
    await applyRevoke(plan, pod.options);
    expect(new Set(pod.open)).toEqual(new Set([true]));
  });
  it.each(["link", "weak", "refused", "acp"] as const)("stops on %s", async (what) => {
    const pod = server(open);
    if (what === "link") pod.answers.link = false;
    if (what === "weak") pod.answers.weak = true;
    if (what === "refused") Object.assign(pod.answers, { refuse: 1, status: 403 });
    if (what === "acp") pod.docs.set(`${FOLDER}.acl`, `${PREFIX} <> a acp:AccessControlResource.`);
    await expect(keepProfileReadable(pod.session)).rejects.toThrow("Nothing was changed");
    if (what === "acp") {
      pod.docs.set(`${CARD}.acl`, `${PREFIX} <> a acp:AccessControlResource.`);
      await expect(keepProfileReadable(pod.session)).rejects.toThrow("Nothing was changed");
    }
    expect(pod.writes).toEqual([]);
  });
});

it("is kept by the share dialog of a folder that holds it", async () => {
  const pod = server({
    [`${FOLDER}.acl`]: acl(owner(all(FOLDER)), rule(EVERYONE, all(FOLDER), "acl:Read")),
  });
  const adapter = new DriveSharingAdapter(pod.session);
  await adapter.load(FOLDER, new AbortController().signal);
  await adapter.setGeneral(FOLDER, { mode: "restricted" });
  expect(pod.writes[0]).toBe(`${CARD}.acl`);
  expect(new Set(pod.open)).toEqual(new Set([true]));
  expect(await pod.everyone(FOLDER)).toEqual([]);
  const refused = server({
    [`${FOLDER}.acl`]: acl(owner(all(FOLDER)), rule(EVERYONE, all(FOLDER), "acl:Read")),
  });
  const other = new DriveSharingAdapter(refused.session);
  await other.load(FOLDER, new AbortController().signal);
  Object.assign(refused.answers, { refuse: 1, status: 403 });
  await expect(other.setGeneral(FOLDER, { mode: "restricted" })).rejects.toThrow(
    "your profile couldn't be kept public",
  );
  expect(refused.writes).toEqual([]);
});

it("is kept when only what the folder holds is closed", async () => {
  const pod = server({
    [`${FOLDER}.acl`]: acl(owner(all(FOLDER)), rule(EVERYONE, all(FOLDER), "acl:Read")),
  });
  const scoped = await loadScopedSharing(pod.session, FOLDER);
  await applyScopedSharing(pod.session, scoped, {
    folder: scoped.folder,
    contents: { ...scoped.contents, link: "none", public: "none" },
  });
  expect(pod.writes[0]).toBe(`${CARD}.acl`);
  expect(new Set(pod.open)).toEqual(new Set([true]));
  expect(await pod.everyone(NOTE)).toEqual([]);
});

describe("a profile that was closed", () => {
  const answer = (status: number) => vi.fn(async () => new Response(null, { status }));
  it("is told from one that couldn't be asked for", async () => {
    const at = { webId: ME, storageUrl: ROOT };
    expect(await profileReadable(at)).toBe(false);
    expect(await profileReadable(at, answer(403))).toBe(false);
    const ok = answer(200);
    expect(await profileReadable(at, ok)).toBe(true);
    expect(ok).toHaveBeenCalledWith(
      CARD,
      expect.objectContaining({ credentials: "omit", redirect: "error" }),
    );
    const redirected = Object.defineProperty(new Response(""), "redirected", { value: true });
    expect(await profileReadable(at, async () => redirected)).toBeUndefined();
    const escaped = { ...at, webId: `${ROOT}../other/profile/card#me` };
    expect(await profileReadable(escaped, ok)).toBeUndefined();
    expect(ok).toHaveBeenCalledTimes(1);
    for (const status of [404, 500])
      expect(await profileReadable(at, answer(status))).toBe(undefined);
    const offline = vi.fn(async () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await profileReadable(at, offline)).toBe(undefined);
    expect(await profileReadable({ ...at, webId: "https://id.test/#me" }, ok)).toBe(undefined);
  });
  it("is opened for reading only", async () => {
    const pod = server(cardRules());
    await makeProfileReadable(pod.session);
    expect(await pod.everyone(CARD)).toEqual(["read"]);
    const inherits = server({});
    await makeProfileReadable(inherits.session);
    expect(await inherits.everyone(CARD)).toEqual(["read"]);
    expect(await inherits.everyone(FOLDER)).toEqual([]);
    const refused = server(cardRules());
    Object.assign(refused.answers, { refuse: 1, status: 403 });
    await expect(makeProfileReadable(refused.session)).rejects.toThrow();
  });
});

describe("on a pod with ACP", () => {
  const control = (who: string, modes: string) =>
    `[ acp:apply [ acp:allow ${modes}; acp:anyOf [ acp:agent ${who} ] ] ]`;
  const mine = control(`<${ME}>`, "acl:Read, acl:Write, acl:Control");
  const reads = control("acp:PublicAgent", "acl:Read");
  const acr = (url: string, own: string[], members: string[] = []) =>
    `${PREFIX} <${url}.acr> a acp:AccessControlResource; acp:resource <${url}>${own.map((c) => `; acp:accessControl ${c}`).join("")}${members.map((c) => `; acp:memberAccessControl ${c}`).join("")}.`;
  function pod(card?: string) {
    const docs = new Map([
      [CARD, "<#me> a <#Person>."],
      [`${ROOT}.acr`, acr(ROOT, [mine], [mine])],
      [`${FOLDER}.acr`, acr(FOLDER, [mine, reads], [mine, reads])],
      ...(card ? ([[`${CARD}.acr`, card]] as const) : []),
    ]);
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = String(input);
      const headers = new Headers({ "content-type": "text/turtle", etag: '"1"' });
      if (!url.endsWith(".acr")) headers.set("link", `<${url}.acr>; rel="acl"`);
      if (init?.method === "PUT") {
        const sent = new Headers(init.headers);
        expect(sent.get(docs.has(url) ? "if-match" : "if-none-match")).toBeTruthy();
        docs.set(url, String(init.body));
        return new Response(null, { status: 205 });
      }
      const body = docs.get(url) ?? (url.endsWith("/") ? "" : undefined);
      return Object.defineProperty(
        new Response(init?.method === "HEAD" ? null : (body ?? ""), {
          status: body === undefined ? 404 : 200,
          headers,
        }),
        "url",
        { value: url },
      );
    });
    const puts = () => fetch.mock.calls.filter(([, init]) => init?.method === "PUT").length;
    return { docs, puts, session: { fetch, storageUrl: ROOT, webId: ME } };
  }
  const strangers = (status: number) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => new Response(null, { status: url === CARD ? status : 401 })),
    );
  it("will not add a profile rule without one exact version, under either access model", async () => {
    strangers(200);
    const wac = server(cardRules(rule(EVERYONE, own(CARD), "acl:Read, acl:Write")));
    const acp = pod(acr(CARD, [mine]));
    for (const session of [wac.session, acp.session]) {
      await expect(
        keepProfileReadable({
          ...session,
          fetch: async (input, init) => {
            const response = await session.fetch(input, init);
            response.headers.set("etag", "*");
            return response;
          },
        }),
      ).rejects.toBeInstanceOf(ProfileNotKeptError);
    }
    expect(wac.writes).toEqual([]);
    expect(acp.puts()).toBe(0);
  });
  it("stops when the new ACP profile read is missing after a successful write", async () => {
    strangers(200);
    const { session } = pod(acr(CARD, [mine]));
    await expect(
      keepProfileReadable({
        ...session,
        fetch: async (input, init) =>
          init?.method === "PUT" ? new Response(null, { status: 205 }) : session.fetch(input, init),
      }),
    ).rejects.toBeInstanceOf(ProfileNotKeptError);
  });
  it("never creates the profile's public rule at a sibling's address", async () => {
    strangers(200);
    for (const session of [
      pod().session,
      server({
        [`${FOLDER}.acl`]: acl(owner(all(FOLDER)), rule(EVERYONE, all(FOLDER), "acl:Read")),
      }).session,
    ]) {
      const writes: string[] = [];
      await expect(
        keepProfileReadable({
          ...session,
          fetch: async (input, init) => {
            if (init?.method === "PUT") writes.push(String(input));
            const response = await session.fetch(input, init);
            if (String(input) === CARD)
              response.headers.set(
                "link",
                `<${NOTE}${response.headers.get("link")?.includes(".acr") ? ".acr" : ".acl"}>; rel=acl`,
              );
            return response;
          },
        }),
      ).rejects.toBeInstanceOf(ProfileNotKeptError);
      expect(writes).toEqual([]);
    }
  });
  it("gives it a rule of its own beside those it has", async () => {
    strangers(200);
    const bob = control(`<${BOB}>`, "acl:Read");
    for (const { docs, puts, session } of [pod(), pod(acr(CARD, [bob]))]) {
      const had = docs.has(`${CARD}.acr`);
      await keepProfileReadable(session);
      expect(puts()).toBe(1);
      const after = docs.get(`${CARD}.acr`) as string;
      expect(after).toContain("PublicAgent");
      expect(after.includes(BOB)).toBe(had);
      expect(after).not.toMatch(/acl#(?:Write|Append|Control)/);
      await keepProfileReadable(session);
      expect(puts()).toBe(1);
    }
  });
  it("leaves a closed one closed, and stops when it can't tell", async () => {
    const closed = pod();
    await keepProfileReadable(closed.session);
    strangers(503);
    await expect(keepProfileReadable(closed.session)).rejects.toBeInstanceOf(ProfileNotKeptError);
    expect(closed.puts()).toBe(0);
  });
  it("opens it again", async () => {
    const { docs, session } = pod(acr(CARD, [mine]));
    docs.set(`${FOLDER}.acr`, acr(FOLDER, [mine], [mine]));
    await makeProfileReadable(session);
    expect(docs.get(`${CARD}.acr`)).toContain("PublicAgent");
  });
});

it("says that the profile stays", () => {
  const row: AgentRow = { key: "public", id: "public", kind: "public", lines: [] };
  const { description } = revokeCopy(row, ROOT, undefined, true);
  expect(description).toContain("all other public and signed-in access");
  expect(description).toContain(PROFILE_STAYS_PUBLIC);
  expect(revokeCopy(row, ROOT).description).not.toContain("profile");
});
