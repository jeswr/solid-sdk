// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
import { createGuardedFetch } from "@jeswr/guarded-fetch";
import { describe, expect, it } from "vitest";
import { robinRoot, TrustWorld, WEB } from "../src/standins/trust-roots-world.js";
import { guardedDereferencer, repliesAddress } from "../src/trust/roots/fetch.js";
import type { RootQuestion, RootResolution } from "../src/trust/roots/question.js";
import { RootResolver } from "../src/trust/roots/resolver.js";
import { ROOT_PROFILE, type RootProfile } from "../src/trust/roots/settings.js";

const brief = ({ verdict, reason }: RootResolution) => (reason ? `${verdict} ${reason}` : verdict);
const PUBLIC = "93.184.215.14";

type Answer = Response | "never" | undefined;
/**
 * The fictional web behind the real guard: names resolve to `addresses` and only the last step,
 * the connection itself, is replaced.
 */
function overHttps(world: TrustWorld, profile: RootProfile = ROOT_PROFILE) {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const addresses = new Map<string, readonly string[]>();
  const answers = new Map<string, () => Answer>();
  const state = { ms: 0 };
  const transport = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(String(input));
    requests.push({ url: url.href, init });
    const answer = answers.get(url.host)?.();
    if (answer === "never") return new Promise(() => {});
    if (answer) return answer;
    const web = world.web.begin(WEB.sam);
    const { searchParams } = url;
    if (searchParams.has("party")) {
      const [issuer, party] = [searchParams.get("issuer"), searchParams.get("party")];
      return Response.json({ replies: await web.replies(issuer ?? "", party ?? "") });
    }
    const document = await web.document(url.href);
    return document
      ? new Response(document.body, { headers: { "content-type": document.mediaType } })
      : new Response("none", { status: 404 });
  };
  const dereferencer = guardedDereferencer({
    profile,
    clock: () => state.ms,
    connect: (limits) =>
      createGuardedFetch({
        ...limits,
        requireDnsPinning: false,
        fetch: transport,
        dnsLookup: async (host) =>
          (addresses.get(host) ?? [PUBLIC]).map((address) => ({
            address,
            family: address.includes(":") ? 6 : 4,
          })),
      }),
  });
  const resolver = new RootResolver({
    principal: WEB.sam,
    settings: () => world.settings,
    dereferencer,
    now: () => world.at,
    profile,
  });
  const ask = async (question: RootQuestion) => brief(await resolver.resolve(question));
  return { requests, addresses, answers, state, dereferencer, resolver, ask };
}

const robins = async () => {
  const world = await TrustWorld.create();
  world.accept(robinRoot());
  return { world, http: overHttps(world) };
};

describe("what a lookup sends (TA-19)", () => {
  it("asks over HTTPS for the identifier only, without credentials", async () => {
    const world = await TrustWorld.create();
    const http = overHttps(world);
    expect(await http.ask(world.ask("bank"))).toBe("pass");
    expect(http.requests.map(({ url }) => url)).toEqual([
      "https://national-root.example/",
      repliesAddress(WEB.root, WEB.bank),
      repliesAddress(WEB.register, WEB.bank),
    ]);
    for (const { url, init } of http.requests) {
      expect(Object.keys(Object.fromEntries(new Headers(init?.headers)))).toEqual(["accept"]);
      expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
      expect(init?.body ?? undefined).toBeUndefined();
      const { purpose, kid, claimTypes } = world.ask("bank");
      for (const said of [purpose, kid, ...claimTypes])
        expect(decodeURIComponent(url)).not.toContain(said);
    }
  });
});

describe("addresses that may not be fetched (TA-19)", () => {
  it.each([
    "https://127.0.0.1/#me",
    "https://10.0.0.1/#me",
    "https://192.168.1.10/#me",
    "https://169.254.169.254/latest#me",
    "https://100.64.0.1/#me",
    "https://[::1]/#me",
    "https://[fd00::1]/#me",
    "https://[::ffff:10.0.0.1]/#me",
    "https://localhost/#me",
    "https://metadata.google.internal/#me",
    "https://northbank.example:8443/#me",
    "http://northbank.example/#me",
    "did:web:northbank.example",
    "not an address",
  ])("refuses %s with the client that a host gets", async (identifier) => {
    const lookup = guardedDereferencer().begin(identifier);
    await expect(lookup.document(identifier)).rejects.toMatchObject({ why: "down" });
  });

  it("checks the address behind the name, and one private record is enough to refuse", async () => {
    const { world, http } = await robins();
    for (const records of [["10.0.0.7"], [PUBLIC, "127.0.0.1"], ["::1"]]) {
      http.addresses.set("robin.example", records);
      expect(await http.ask(world.ask("robin"))).toBe("indeterminate lookup-failed");
    }
    expect(http.requests).toEqual([]);
  });

  it("looks at the agent's address too, which the message chose", async () => {
    const world = await TrustWorld.create();
    const http = overHttps(world);
    http.addresses.set("agents.northbank.example", ["169.254.169.254"]);
    expect(await http.ask(world.ask("bankAgent"))).toBe("indeterminate lookup-failed");
    expect(http.requests.some(({ url }) => url.includes("agents."))).toBe(false);
  });

  it.each([
    "https://10.0.0.1/",
    "https://elsewhere.example/",
    "https://robin.example/other",
  ])("does not follow a redirect to %s", async (location) => {
    const { world, http } = await robins();
    http.answers.set(
      "robin.example",
      () => new Response(null, { status: 302, headers: { location } }),
    );
    expect(await http.ask(world.ask("robin"))).toBe("indeterminate lookup-failed");
    expect(http.requests.map(({ url }) => url)).toEqual(["https://robin.example/"]);
  });
});

describe("answers that are no answer", () => {
  it.each([
    ["an error", () => new Response("no", { status: 503 }), "indeterminate lookup-failed"],
    [
      "too large",
      () => new Response("x".repeat(ROOT_PROFILE.maxBytes + 1)),
      "indeterminate lookup-failed",
    ],
    ["no document", () => new Response("no", { status: 404 }), "fail evidence-invalid"],
    [
      "no RDF",
      () => new Response("<html>", { headers: { "content-type": "text/html" } }),
      "fail evidence-invalid",
    ],
  ] as const)("a root's document: %s", async (_name, answer, expected) => {
    const { world, http } = await robins();
    http.answers.set("robin.example", answer);
    expect(await http.ask(world.ask("robin"))).toBe(expected);
  });

  it.each([
    ["a missing page", () => new Response("no", { status: 404 }), "indeterminate lookup-failed"],
    ["something else", () => new Response("[]"), "indeterminate lookup-failed"],
    [
      "too many replies",
      () => Response.json({ replies: Array(9).fill("a.b.c") }),
      "indeterminate lookup-failed",
    ],
    ["nothing, said by the register", () => Response.json({ replies: [] }), "fail source-unknown"],
  ] as const)("a register: %s", async (_name, answer, expected) => {
    const world = await TrustWorld.create();
    const http = overHttps(world);
    http.answers.set("lenders.example", answer);
    expect(await http.ask(world.ask("bank"))).toBe(expected);
  });

  it("gives up on a host that never answers, after one fetch or one lookup is too long", async () => {
    for (const short of [{ fetchMs: 20 }, { lookupMs: 20 }]) {
      const world = await TrustWorld.create();
      const http = overHttps(world, { ...ROOT_PROFILE, ...short });
      http.answers.set("lenders.example", () => "never");
      expect(await http.ask(world.ask("bank"))).toBe("indeterminate lookup-failed");
    }
  });
});

describe("how much may be fetched (TA-19)", () => {
  const limited = expect.objectContaining({ why: "limited" });
  const fetchAs = (http: ReturnType<typeof overHttps>, sender: string, host: string) =>
    http.dereferencer.begin(sender).document(`https://${host}.example/`);

  it("counts by declared sender, by host and in all, and forgets after the period", async () => {
    const world = await TrustWorld.create();
    const http = overHttps(world);
    const { fetchesPerSender, fetchesPerHost, fetches, periodMs } = ROOT_PROFILE;
    for (let n = 0; n < fetchesPerSender; n++) await fetchAs(http, "one", `a${n}`);
    await expect(fetchAs(http, "one", "a-new")).rejects.toEqual(limited);
    for (let n = 0; n < fetchesPerHost; n++) await fetchAs(http, `b${n}`, "same");
    await expect(fetchAs(http, "b-new", "same")).rejects.toEqual(limited);
    const left = fetches - fetchesPerSender - fetchesPerHost;
    for (let n = 0; n < left; n++) await fetchAs(http, `c${n}`, `c${n}`);
    await expect(fetchAs(http, "c-new", "c-new")).rejects.toEqual(limited);
    expect(http.requests).toHaveLength(fetches);
    http.state.ms = periodMs;
    await fetchAs(http, "one", "same");
  });

  it("counts an address that was refused, so names cannot be tried without end", async () => {
    const world = await TrustWorld.create();
    const http = overHttps(world);
    http.addresses.set("inside.example", ["10.0.0.1"]);
    for (let n = 0; n < ROOT_PROFILE.fetchesPerHost; n++)
      await expect(fetchAs(http, `s${n}`, "inside")).rejects.toMatchObject({ why: "down" });
    await expect(fetchAs(http, "s-new", "inside")).rejects.toEqual(limited);
  });

  it("reads one document once in a lookup", async () => {
    const { world, http } = await robins();
    expect(await http.ask(world.ask("robin"))).toBe("pass");
    expect(http.requests).toHaveLength(1);
  });

  it("keeps a held key in use during a flood that claims the party's name", async () => {
    const world = await TrustWorld.create();
    const http = overHttps(world);
    expect(await http.ask(world.ask("bank"))).toBe("pass");
    world.pass(ROOT_PROFILE.askAgainSeconds);
    http.state.ms += ROOT_PROFILE.askAgainSeconds * 1000;
    const flood = async () => {
      const kids = ["new", "other", "body", "fourth"] as const;
      return Promise.all(
        [...kids, ...kids].map((name) => http.ask(world.ask("bank", { kid: world.key(name).kid }))),
      );
    };
    expect(await flood()).toContain("indeterminate lookup-failed");
    const held = await http.resolver.resolve(world.ask("bank"));
    expect(brief(held)).toBe("pass");
    expect(held.reused).toMatchObject({ lookup: "limited" });
    // Up to the hour that the profile allows, and no longer.
    world.pass(ROOT_PROFILE.reuseSeconds - ROOT_PROFILE.askAgainSeconds);
    await flood();
    expect(await http.ask(world.ask("bank"))).toBe("indeterminate lookup-failed");
  });
});

it("does not start another fetch after the whole lookup has timed out", async () => {
  const requests: string[] = [];
  const dereferencer = guardedDereferencer({
    profile: { ...ROOT_PROFILE, lookupMs: 10 },
    connect: () => async (address, init) => {
      requests.push(String(address));
      await new Promise<void>((resolve) =>
        init?.signal?.addEventListener("abort", () => resolve()),
      );
      return new Response("late");
    },
  });
  const lookup = dereferencer.begin(WEB.bank);
  await expect(lookup.document(WEB.root)).rejects.toMatchObject({ why: "down" });
  await expect(lookup.replies(WEB.root, WEB.bank)).rejects.toMatchObject({ why: "down" });
  expect(requests).toHaveLength(1);
});

it("does not let an injected profile raise the retrieval limits", () => {
  guardedDereferencer({
    profile: { ...ROOT_PROFILE, fetchMs: 10_000, maxBytes: 1_000_000 },
    connect: (limits) => {
      expect(limits).toEqual({ maxBytes: ROOT_PROFILE.maxBytes, timeoutMs: 5000, maxRedirects: 0 });
      return async () => new Response();
    },
  });
});
