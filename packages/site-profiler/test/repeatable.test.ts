// AUTHORED-BY Claude Opus 5.6
// Two crawls of the same unchanged site give the same site model, so a changed model means a
// changed site. Each run gets a fresh shop on the same address, because a demonstration writes.

import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import type { SiteModel } from "@jeswr/site-model";
import { writeSiteModel } from "@jeswr/site-model";
import { startShop } from "@jeswr/test-shop";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchChromium, profileSite } from "../src/profile.js";
import type { Demonstration, ProfileResult } from "../src/types.js";

let browser: Browser;
let first: ProfileResult;
let second: ProfileResult;

const addToBasket = (url: string): Demonstration => ({
  name: "add-to-basket",
  description: "Search for a product, open it and add it to the basket.",
  async run(page) {
    await page.goto(`${url}/`);
    await page.fill("#q", "trail");
    await Promise.all([page.waitForURL(/\/search\?/), page.press("#q", "Enter")]);
    await Promise.all([
      page.waitForURL(/\/product\/104$/),
      page.click("text=Trail Runner sneakers"),
    ]);
    await page.waitForFunction(() => (document.querySelector("#stock")?.textContent ?? "") !== "");
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith("/api/cart/items") && r.request().method() === "POST",
      ),
      page.click("#add-to-cart"),
    ]);
  },
});

/** Passes requests on with uneven delays, so that parallel answers arrive in another order. */
async function unevenly(port: number, target: number, seed: number) {
  let state = seed;
  const delay = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state % 60;
  };
  const server = createServer((incoming, answer) => {
    setTimeout(() => {
      const { method, url: path, headers } = incoming;
      const onward = request({ port: target, host: "127.0.0.1", method, path, headers }, (r) => {
        answer.writeHead(r.statusCode ?? 502, r.rawHeaders);
        r.pipe(answer);
      });
      onward.on("error", () => answer.destroy());
      incoming.pipe(onward);
    }, delay());
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

/** Profiles a fresh shop. Its address stays the same if `address` is the one of an earlier run. */
async function profileOnce(address: number, seed: number) {
  const shop = await startShop();
  const front = await unevenly(address, Number(new URL(shop.url).port), seed);
  const url = `http://127.0.0.1:${front.port}`;
  try {
    const result = await profileSite({
      startUrl: url,
      login: { username: "alex@example.test", password: "correct-horse" },
      demonstrations: [addToBasket(url)],
      browser,
      now: () => new Date("2026-12-30T10:00:00Z"),
    });
    return { result, address: front.port };
  } finally {
    await front.close();
    await shop.close();
  }
}

/** The run ids name the recorded runs, so they are the one thing that differs by design. */
const withoutRunIds = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value).replace(/urn:uuid:[0-9a-f-]{36}/g, "urn:uuid:run")) as T;

beforeAll(async () => {
  browser = await launchChromium();
  const run = await profileOnce(0, 1);
  first = run.result;
  second = (await profileOnce(run.address, 7)).result;
}, 240_000);

afterAll(async () => {
  await browser?.close();
});

describe("profiling an unchanged site twice", () => {
  it("learns something in both runs", () => {
    expect(first.model.operations.length).toBeGreaterThan(5);
    expect(first.model.flows).toHaveLength(1);
  });

  it("gives each run its own id", () => {
    const runs = (model: SiteModel) =>
      new Set(model.operations.flatMap((operation) => operation.provenance.derivedFrom));
    expect([...runs(first.model)].some((id) => runs(second.model).has(id))).toBe(false);
  });

  it("gives the same model, also in its order", () => {
    expect(withoutRunIds(second.model)).toEqual(withoutRunIds(first.model));
  });

  it("gives the same RDF", async () => {
    const [a, b] = await Promise.all([
      writeSiteModel(withoutRunIds(first.model)),
      writeSiteModel(withoutRunIds(second.model)),
    ]);
    expect(b).toBe(a);
  });

  it("gives the same response policies and warnings", () => {
    expect(withoutRunIds(second.writeResponses)).toEqual(withoutRunIds(first.writeResponses));
    expect(withoutRunIds(second.warnings)).toEqual(withoutRunIds(first.warnings));
  });
});
