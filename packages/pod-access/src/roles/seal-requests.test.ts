// AUTHORED-BY Claude Opus 5.6
// Sealing a folder reads everything it judged once more before it writes. Those second reads used
// to wait for each other, which made an app's first ever visit take several seconds.
import { describe, expect, it, vi } from "vitest";
import { setGrants } from "./client.js";

const root = "https://pod.example/";
const folder = `${root}health/`;
const child = `${folder}records/`;
const owner = "https://alice.example/profile#me";
const rule = (target: string, agent = owner) =>
  `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
[] a acl:Authorization; acl:accessTo <${target}>; acl:default <${target}>; acl:agent <${agent}>;
  acl:mode acl:Read, acl:Write, acl:Control.`;

/** A WAC pod that answers in rounds: every request of a round is asked before any is answered. */
function pod(documents: Record<string, string>) {
  const rounds: string[][] = [];
  const cancelled: string[] = [];
  let round: string[] | undefined;
  let before = (_asked: string[]) => {};
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    if (!round) {
      const opened: string[] = [];
      round = opened;
      rounds.push(opened);
      setTimeout(() => {
        round = undefined;
        before(opened);
      }, 0);
    }
    round.push(`${method} ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
    if (url.endsWith("/"))
      return new Response(null, { headers: { link: `<${url}.acl>; rel="acl"`, etag: '"c"' } });
    if (method === "PUT") {
      if (documents[url] !== undefined) return new Response(null, { status: 412 });
      documents[url] = String(init.body);
      return new Response(null, { status: 201 });
    }
    const body = documents[url];
    if (body === undefined) return new Response(null, { status: 404 });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(body));
        controller.close();
      },
    });
    const response = new Response(stream, {
      headers: { "content-type": "text/turtle", etag: `"${body.length}"` },
    });
    const { body: source } = response;
    if (source) {
      const cancel = source.cancel.bind(source);
      source.cancel = (reason) => {
        cancelled.push(url);
        return cancel(reason);
      };
    }
    return response;
  });
  return {
    fetch,
    rounds,
    cancelled,
    documents,
    /** Runs after a round's requests are sent and before they are answered. */
    onRound(run: (asked: string[]) => void) {
      before = run;
    },
  };
}
const give = (server: ReturnType<typeof pod>, url = child, ownOnly = false) =>
  setGrants(
    [url],
    [
      { agent: { type: "webid", id: owner }, role: "manager", inherited: false, source: url },
      ...(ownOnly
        ? []
        : [
            {
              agent: { type: "webid" as const, id: "https://bob.example/#me" },
              role: "viewer" as const,
              inherited: false,
              source: url,
            },
          ]),
    ],
    { fetch: server.fetch, root, webId: owner, kind: "folder", ownOnly },
  );
/** Whatever governs it now, only what is given here applies from then on. */
const seal = (server: ReturnType<typeof pod>, url = child) => give(server, url, true);
const own = (url: string) => `GET ${url}.acl`;
const heads = [`HEAD ${child}`, `HEAD ${folder}`];

describe("sealing a folder that was just created", () => {
  it("takes no second reading: nothing above can make a rule that stands alone wrong", async () => {
    const server = pod({ [`${folder}.acl`]: rule(folder) });
    expect((await seal(server)).applied).toEqual([child]);
    expect(server.rounds).toEqual([heads, [own(child)], [own(folder)], [`PUT ${child}.acl`]]);
    expect(server.documents[`${child}.acl`]).toContain(owner);
  });

  it("refuses when someone else sealed it meanwhile", async () => {
    const server = pod({ [`${folder}.acl`]: rule(folder) });
    const theirs = rule(child, `${owner}-other`);
    server.onRound((asked) => {
      if (asked.includes(`PUT ${child}.acl`)) server.documents[`${child}.acl`] = theirs;
    });
    expect((await seal(server)).failed).toHaveLength(1);
    expect(server.documents[`${child}.acl`]).toBe(theirs);
  });
});

describe("giving a folder rules of its own", () => {
  it("asks for the second reading of everything it judged at once", async () => {
    const server = pod({ [`${folder}.acl`]: rule(folder) });
    expect((await give(server)).applied).toEqual([child]);
    expect(server.rounds).toEqual([
      [`HEAD ${child}`],
      [own(child)],
      [`HEAD ${folder}`],
      [own(folder)],
      // The whole second reading, before anything is written.
      [`HEAD ${child}`, own(child), `HEAD ${folder}`, own(folder)],
      [`PUT ${child}.acl`],
    ]);
    expect(server.documents[`${child}.acl`]).toContain(owner);
  });

  it("refuses when what governs the folder changed between the readings", async () => {
    const server = pod({ [`${folder}.acl`]: rule(folder) });
    server.onRound((asked) => {
      if (asked.length === 4) server.documents[`${folder}.acl`] = rule(folder, `${owner}-other`);
    });
    const result = await give(server);
    expect(result.failed).toMatchObject([{ url: child, error: { code: "conflict" } }]);
    expect(server.documents[`${child}.acl`]).toBeUndefined();
  });

  it("refuses when someone else sealed it meanwhile, and lets go of the answers it skips", async () => {
    const server = pod({ [`${folder}.acl`]: rule(folder) });
    const theirs = rule(child, `${owner}-other`);
    server.onRound((asked) => {
      if (asked.length === 4) server.documents[`${child}.acl`] = theirs;
    });
    const result = await give(server);
    expect(result.failed).toMatchObject([{ url: child, error: { code: "conflict" } }]);
    expect(server.documents[`${child}.acl`]).toBe(theirs);
    await vi.waitFor(() => expect(server.cancelled).toEqual([`${folder}.acl`]));
  });

  it("reports a second reading that fails, and one it never needed does not matter", async () => {
    const server = pod({ [`${folder}.acl`]: rule(folder) });
    const { fetch } = server;
    let reads = 0;
    const failing = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === `${folder}.acl` && ++reads === 2) throw new TypeError("offline");
      return fetch(input, init);
    });
    const result = await give({ ...server, fetch: failing as typeof fetch });
    expect(result.failed).toMatchObject([{ error: { message: "offline" } }]);
    expect(server.documents[`${child}.acl`]).toBeUndefined();
    // Sealed by someone else meanwhile: that is the answer, whatever the folder above did.
    reads = 0;
    server.onRound((asked) => {
      if (asked.length >= 3) server.documents[`${child}.acl`] = rule(child, `${owner}-other`);
    });
    const taken = await give({ ...server, fetch: failing as typeof fetch });
    expect(taken.failed).toMatchObject([{ error: { code: "conflict" } }]);
  });

  it("asks nothing of an address outside the pod or not in canonical form", async () => {
    for (const url of ["https://elsewhere.example/x/", `${child}?a=/`]) {
      const server = pod({});
      expect((await seal(server, url)).failed).toMatchObject([{ error: { code: "scope" } }]);
      expect(server.fetch).not.toHaveBeenCalled();
    }
  });

  it("the storage root has no folder above it to ask", async () => {
    const server = pod({ [`${root}.acl`]: rule(root) });
    await seal(server, root);
    expect(server.rounds[0]).toEqual([`HEAD ${root}`]);
  });
});
