// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { samePolicy } from "../src/apps/drive/lib/client/access";
import { coalesceReads } from "../src/lib/session/coalesce-reads";
import { viewedTransport, wacView } from "../src/lib/wac-view";

const POD = "https://pod.example/alice/";
const OWNER = "https://pod.example/alice/profile/card#me";

afterEach(() => vi.unstubAllGlobals());

describe("one view per transport and pod", () => {
  it("is made once, gives itself back, and leads to its transport", () => {
    const transport = vi.fn<typeof fetch>();
    const view = wacView(transport, POD);
    expect(wacView(transport, POD)).toBe(view);
    expect(wacView(view, POD)).toBe(view);
    expect(wacView(transport, "https://pod.example/bob/")).not.toBe(view);
    expect(wacView(vi.fn<typeof fetch>(), POD)).not.toBe(view);
    expect(wacView(transport, "https://pod.example/alice")).toBe(transport);
    expect(viewedTransport(view)).toBe(transport);
    expect(viewedTransport(transport)).toBe(transport);
  });

  it("asks what the public can do without the account", async () => {
    const acr = (own: string, members: string) => `
      @prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
      <> a acp:AccessControlResource; ${own}
        acp:memberAccessControl [ acp:apply [ acp:allow ${members}; acp:anyOf [ acp:agent <${OWNER}> ] ] ].`;
    const transport = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      const headers = {
        "content-type": url.endsWith(".acr") ? "text/turtle" : "text/plain",
        etag: '"1"',
        ...(url.endsWith(".acr") ? {} : { link: `<${url}.acr>; rel="acl"` }),
      };
      if (url === `${POD}note.txt.acr`) return new Response(null, { status: 404, headers });
      const body = url.endsWith(".acr")
        ? acr(`acp:resource <${POD}>;`, "acl:Read, acl:Write, acl:Control")
        : "text";
      return Object.defineProperty(new Response(body, { headers }), "url", { value: url });
    });
    const anonymous = vi.fn<typeof fetch>(async () => new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", anonymous);
    const view = wacView(transport, POD);
    const file = await view(`${POD}note.txt`, { method: "HEAD" });
    const link = file.headers.get("link") ?? "";
    expect(link).toContain(`${POD}note.txt.acl`);
    const parent = await view(`${POD}.acl`);
    expect(await parent.text()).toContain(OWNER);
    expect(anonymous).toHaveBeenCalled();

    // Any app's own write, past the view, makes the next look ask about the folders again.
    const asked = () => transport.mock.calls.filter(([url]) => String(url) === `${POD}.acr`).length;
    const look = () => view(`${POD}note.txt.acl`);
    await look();
    const before = asked();
    await look();
    expect(asked()).toBe(before);
    let end = () => {};
    const otherApp = coalesceReads(
      () =>
        new Promise((resolve) => {
          end = () => resolve(new Response(null, { status: 205 }));
        }),
    );
    const writing = otherApp(`${POD}.acr`, { method: "PUT", body: "" });
    // What is read while it is sent says nothing about access after it.
    await look();
    expect(asked()).toBe(before);
    end();
    await writing;
    await look();
    expect(asked()).toBe(before + 1);
    await view(`${POD}note.txt.acl`, { cache: "no-store", method: "HEAD" });
    expect(asked()).toBe(before + 2);
    await view(new Request(`${POD}note.txt.acl`, { cache: "no-store" }));
    expect(asked()).toBe(before + 3);
  });
});

describe("whether two WAC documents say the same", () => {
  const document = async (rules: string) =>
    new Store([
      ...(await parseRdf(
        `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix ex: <https://e.example/>. ${rules}`,
        "text/turtle",
        { baseIRI: `${POD}x.acl` },
      )),
    ]);
  const rule = (body: string) => `[] a acl:Authorization; ${body} .`;
  const both = rule("acl:agent ex:a, ex:b; acl:accessTo <x>; acl:default <x>; acl:mode acl:Read");

  it.each([
    [
      "rules split by person and scope",
      both,
      ["a", "b"]
        .flatMap((who) =>
          ["accessTo", "default"].map((scope) =>
            rule(`acl:agent ex:${who}; acl:${scope} <x>; acl:mode acl:Read`),
          ),
        )
        .join(""),
      true,
    ],
    [
      "Append stated beside Write, which includes it",
      rule("acl:agent ex:a; acl:accessTo <x>; acl:mode acl:Write"),
      rule("acl:agent ex:a; acl:accessTo <x>; acl:mode acl:Append, acl:Write"),
      true,
    ],
    ["one person missing", both, both.replace(", ex:b", ""), false],
    ["one person more", both.replace(", ex:b", ""), both, false],
    ["one person swapped", both, both.replace("ex:b", "ex:c"), false],
    ["another mode", both, both.replace("acl:Read", "acl:Append"), false],
    ["a scope missing", both, both.replace("acl:default <x>;", ""), false],
    ["everyone instead of a person", both, both.replace("acl:agent ", "acl:agentClass "), false],
    [
      "a site condition dropped",
      both.replace("acl:mode", "acl:origin ex:o; acl:mode"),
      both,
      false,
    ],
    ["something it does not know", both, `${both} <x> ex:says "more".`, false],
    ["an expected statement it does not know", `${both} <x> ex:says "more".`, both, false],
  ])("%s", async (_name, expected, actual, same) => {
    expect(samePolicy(await document(expected), await document(actual))).toBe(same);
  });
});
