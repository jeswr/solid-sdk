// AUTHORED-BY Claude Opus 5.6
// Real PodSpaces rules, read as a source and planned for a Web Access Control pod.
import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it, vi } from "vitest";
import {
  acrUrl,
  COLLEAGUE,
  essDocuments,
  FILE,
  FRIEND,
  OWNER,
  ROOT,
  typed,
} from "../test/ess-documents.js";
import { manager, memoryAccess, resource } from "../test/roles-helpers.js";
import { shownDialect } from "./access-detect.js";
import { assertNotWider, scopePolicy } from "./policy.js";
import { ACL } from "./rdf.js";
import { readGrants, setGrants } from "./roles/index.js";
import { readAcp } from "./systems/acp.js";
import { translatePolicy } from "./translation.js";
import type { EffectivePolicy, Mode } from "./types.js";

const parse = (turtle: string, resource: string) =>
  parseRdf(turtle, "text/turtle", { baseIRI: acrUrl(resource) });

async function read(turtle: string, resource = FILE) {
  const inactive = vi.fn();
  const policy = readAcp(
    await parse(turtle, resource),
    resource,
    acrUrl(resource),
    "ess",
    false,
    inactive,
  );
  return { policy, inactive };
}
/** Who holds which modes in the new pod, and what the person is asked or told on the way. */
function toWac(policy: EffectivePolicy, scope: "resource" | "members" = "resource") {
  const source = scopePolicy(policy, scope);
  const context = {
    resourceUrl: FILE,
    sourceOwner: OWNER,
    targetOwner: "https://owner.solidcommunity.net/profile/card#me",
    groups: new Map<string, string[]>(),
  };
  const { policy: planned, report } = translatePolicy(source, "wac", context);
  assertNotWider(source, planned, context);
  const holders: Record<string, Mode[]> = {};
  for (const { who, modes } of planned.grants)
    for (const [subject, ...others] of who) {
      expect(others).toEqual([]);
      const name = subject?.kind === "agent" ? subject.webId : (subject?.kind as string);
      holders[name] = [...new Set([...(holders[name] ?? []), ...modes])].sort();
    }
  return {
    holders,
    questions: report.filter((item) => item.severity === "needs-decision").map((i) => i.kind),
  };
}

describe("rules written by Inrupt's client", () => {
  it.each([
    ["friendReads", { [FRIEND]: ["read"] }],
    ["twoPeople", { [FRIEND]: ["append", "read", "write"], [COLLEAGUE]: ["read"] }],
    ["friendRemoved", {}],
    ["publicReads", { public: ["read"] }],
    ["friendManages", { [FRIEND]: ["control"] }],
    ["friendSeesRules", {}],
    ["podWithoutClient", { [OWNER]: ["append", "control", "read", "write"] }],
  ] as const)("%s arrives whole and asks nothing", async (name, expected) => {
    // Inrupt's client leaves the ACR's own statements out; the server may well add them.
    for (const text of [essDocuments[name], essDocuments[name] + typed(FILE)]) {
      const { policy, inactive } = await read(text);
      const { holders, questions } = toWac(policy);
      const normal = Object.fromEntries(
        Object.entries(holders).map(([who, modes]) => [
          who,
          [...new Set([...modes, ...(modes.includes("write") ? ["append"] : [])])].sort(),
        ]),
      );
      expect(normal).toEqual(expected);
      expect(questions).toEqual([]);
      expect(inactive).not.toHaveBeenCalled();
    }
  });

  it("a condition on the owner's own access asks nothing, on the pod or inside it", async () => {
    const inOneApp = essDocuments.pod.replace("acp:PublicClient", "<https://app.example/id>");
    for (const text of [essDocuments.pod, inOneApp]) {
      const { policy, inactive } = await read(text, ROOT);
      expect(inactive).not.toHaveBeenCalled();
      for (const scope of ["resource", "members"] as const) {
        const { holders, questions } = toWac(policy, scope);
        expect(questions).toEqual([]);
        // The planner adds the owner's full access itself, whatever is left here.
        expect(Object.keys(holders)).toEqual(text === inOneApp ? [] : [OWNER]);
      }
    }
  });

  it("an access grant is marked as one, so that it can be told once for the whole pod", async () => {
    const { policy, inactive } = await read(essDocuments.accessGrant);
    expect(toWac(policy).holders).toEqual({});
    expect(inactive.mock.calls).toEqual([
      [`${acrUrl(FILE)}#defaultVcPolicy`, expect.any(String), true],
    ]);
    // Limited to one person it is still one; another credential or condition is an ordinary loss.
    const personal = essDocuments.accessGrant.replace(
      "acp:vc <",
      `acp:agent <${FRIEND}>; acp:vc <`,
    );
    expect((await read(personal)).inactive.mock.calls[0]?.[2]).toBe(true);
    for (const other of [
      essDocuments.accessGrant.replace("vc#SolidAccessGrant", "vc#Membership"),
      essDocuments.accessGrant.replace(
        "acp:anyOf <",
        `acp:anyOf [ acp:agent <${FRIEND}>; acp:issuer <https://login.example/> ], <`,
      ),
    ]) {
      const lost = await read(other);
      expect(lost.inactive.mock.calls[0]?.[2]).toBeFalsy();
    }
  });

  it("a friend in one app only, or everyone but one, is asked about and never widened", async () => {
    const one = await read(essDocuments.friendInOneApp, ROOT);
    expect(toWac(one.policy)).toEqual({ holders: {}, questions: [] });
    expect(toWac(one.policy, "members")).toEqual({
      holders: {},
      questions: ["condition-unsupported"],
    });
    const most = await read(essDocuments.allButOne);
    expect(toWac(most.policy)).toEqual({ holders: {}, questions: ["exclusion-unsupported"] });
  });

  it("several matchers in anyOf each count, and one that names nobody adds nobody", async () => {
    const text = essDocuments.friendReads.replace(
      "acp:anyOf <#",
      `acp:anyOf <#empty>, [ acp:agent <${COLLEAGUE}> ], <#`,
    );
    expect(toWac((await read(text)).policy)).toEqual({
      holders: { [FRIEND]: ["read"], [COLLEAGUE]: ["read"] },
      questions: [],
    });
  });

  it("policies that nothing links to have no effect", async () => {
    const left = `${essDocuments.friendReads}
      <#old> a acp:Policy; acp:allow acl:Write; acp:anyOf <#oldMatcher>.
      <#oldMatcher> acp:agent <${COLLEAGUE}>.`;
    expect(toWac((await read(left)).policy).holders).toEqual({ [FRIEND]: ["read"] });
  });

  it("rules kept in another document are refused, not taken for none", async () => {
    for (const text of [
      essDocuments.elsewhere,
      essDocuments.friendReads.replace("acp:anyOf <#", `acp:anyOf <${ROOT}matchers#team>, <#`),
      `${essDocuments.friendReads} <> acp:accessControl <${ROOT}controls#team>.`,
    ])
      await expect(read(text)).rejects.toThrow("another document");
  });

  it("an empty document grants nothing", async () => {
    expect((await read("")).policy).toEqual({ grants: [], denials: [] });
  });

  it("the older name for a folder's member management only takes away", async () => {
    const rule = (field: string) => `@prefix acp: <http://www.w3.org/ns/solid/acp#>.
      @prefix acl: <${ACL}>. ${typed(ROOT)}<> acp:accessMembers <#m>.
      <#m> acp:${field} acl:Read, acl:Write; acp:allOf [ acp:agent <${FRIEND}> ].`;
    const granted = await read(rule("allow"), ROOT);
    expect(granted.policy.grants).toEqual([]);
    expect(granted.inactive.mock.calls).toEqual([
      [`${acrUrl(ROOT)}#m`, expect.stringContaining("accessMembers")],
    ]);
    const denied = await read(rule("deny"), ROOT);
    expect(denied.inactive).not.toHaveBeenCalled();
    expect(denied.policy.denials).toMatchObject([
      { modes: new Set(["control"]), appliesTo: "members" },
    ]);
    expect(shownDialect(await parse(rule("allow"), ROOT))).toBe("ess");
  });
});

describe("a denial on PodSpaces is never lost", () => {
  const acp = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <${ACL}>.\n`;
  const everyone = "[ acp:agent acp:PublicAgent ]";
  const nobody = `<> acp:accessControl [ acp:apply [ acp:deny acl:Read; acp:anyOf ${everyone} ] ].`;
  const open = `acp:accessControl [ acp:apply [ acp:allow acl:Read; acp:anyOf ${everyone} ] ].`;

  it("on the ACR itself, whatever other node looks like one", async () => {
    // Without the grant, the denial alone is read.
    const other = `${nobody} <#other> a acp:AccessControlResource.`;
    expect((await read(acp + other)).policy.denials).toHaveLength(1);
    for (const root of ["a acp:AccessControlResource", `acp:resource <${FILE}>`])
      await expect(read(`${acp}${nobody} <#other> ${root}; ${open}`)).rejects.toThrow();
    // Nor may such a node open anything beside an ACR that is only typed.
    await expect(
      read(`${acp}<> a acp:AccessControlResource. <#other> a acp:AccessControlResource; ${open}`),
    ).rejects.toThrow("another ACP resource");
  });

  it("on a node that attaches rules but is not known as an ACR", async () => {
    await expect(
      read(`${essDocuments.publicReads} ${nobody.replace("<>", `<${FILE}>`)}`),
    ).rejects.toThrow("Unplaced");
  });

  it("in another document, of which this one repeats a part", async () => {
    const far = `${ROOT}policies/pol.ttl`;
    for (const text of [
      `<> acp:accessControl [ acp:apply <${far}#deny> ]. <${far}#deny> a acp:Policy.`,
      `<> acp:accessControl [ acp:apply [ acp:allow acl:Read; acp:anyOf ${everyone}; acp:noneOf <${far}#one> ] ].
       <${far}#one> a acp:Matcher.`,
      `<> acp:accessControl <${far}#control>. <${far}#control> acp:apply <#p>.`,
    ]) {
      await expect(read(acp + text)).rejects.toThrow("another document");
      // Nothing establishes how a server that is not known reads them either.
      const data = await parse(acp + typed(FILE) + text, FILE);
      expect(() => readAcp(data, FILE, acrUrl(FILE))).toThrow();
      // Community Solid Server reads this document only.
      expect(() => readAcp(data, FILE, acrUrl(FILE), "css")).not.toThrow();
    }
  });

  it("with a mode or a value that is not known", async () => {
    const deny = (statements: string) =>
      read(`${acp}<> acp:accessControl [ acp:apply [ ${statements} ] ].`);
    await expect(deny(`acp:deny <urn:all>; acp:anyOf ${everyone}`)).rejects.toThrow("Unknown");
    await expect(deny(`acp:deny "Read"; acp:anyOf ${everyone}`)).rejects.toThrow();
    await expect(deny(`acp:deny acl:Read; acp:anyOf "everyone"`)).rejects.toThrow();
    await expect(deny(`acp:deny acl:Read; acp:anyOf [ acp:agent "x" ]`)).rejects.toThrow();
    await expect(deny(`acp:deny acl:Read; acp:anyOf [ acp:group <urn:g> ]`)).rejects.toThrow();
  });
});

it("the role layer refuses rules that Inrupt's client keeps on an access control", async () => {
  const mem = memoryAccess("acp");
  mem.attach(resource, essDocuments.friendManages + typed(resource));
  const options = { ...mem.options, implementation: "ess" as const, webId: OWNER };
  await expect(readGrants(resource, options)).rejects.toThrow("richer model");
  expect((await setGrants([resource], [manager], options)).failed).toHaveLength(1);
  expect(mem.writes()).toEqual([]);
});

it("only management rules show whose document it is", async () => {
  const shown = async (turtle: string) => shownDialect(await parse(turtle, FILE));
  expect(await shown(essDocuments.pod)).toBe("ess");
  expect(await shown(essDocuments.friendManages)).toBe("ess");
  // An ordinary share looks the same on both servers, so it shows neither.
  expect(await shown(essDocuments.friendReads)).toBeUndefined();
  const css = essDocuments.friendReads.replace("acp:allow acl:Read", "acp:allow acl:Control");
  expect(await shown(css)).toBe("css");
  expect(await shown(`${css} <> acp:access <#x>.`)).toBeUndefined();
});
