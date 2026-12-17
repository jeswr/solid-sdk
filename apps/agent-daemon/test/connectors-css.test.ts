// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { buildBridgeAclTurtle, buildOwnerOnlyAclTurtle } from "@jeswr/agentic-legacy-bridge";
import { PrivateDestinationError } from "@jeswr/pod-connectors";
import { expect, it, vi } from "vitest";
import { startD2Css } from "../demos/test/css.js";
import { createConnectorsJob } from "../src/connectors.js";

it("recovers the live connector job only after the owner rechecks a repaired WAC policy", async () => {
  const { root, anonymous, close } = await startD2Css();
  try {
    const owner = "https://owner.example/profile#me";
    const reader = "https://reader.example/profile#me";
    const io: typeof anonymous = (input, init) => {
      const headers = new Headers(init?.headers);
      headers.set("authorization", `WebID ${owner}`);
      return anonymous(input, { ...init, headers });
    };
    const put = async (url: string, body: string, type = "application/json") => {
      const response = await io(url, { method: "PUT", body, headers: { "content-type": type } });
      expect(response.ok).toBe(true);
    };
    const integrations = `${root}integrations/`;
    const settings = `${integrations}connections.json`;
    const container = `${integrations}spotify/`;
    const state = `${container}state.json`;
    const row = { connectorId: "spotify", account: "fixture", enabled: true };
    await put(settings, JSON.stringify([row]));
    await put(
      state,
      JSON.stringify({
        connectedAt: "2026-01-01T00:00:00Z",
        lastOutcome: "success",
        counts: { documents: 0, items: 0, skipped: 0 },
      }),
    );
    const policy = async (url: string, shared: boolean) =>
      put(
        `${url}.acl`,
        shared
          ? (
              await buildBridgeAclTurtle({
                container: url,
                ownerWebId: owner,
                interpreterWebId: reader,
              })
            ).inbox
          : await buildOwnerOnlyAclTurtle(url, owner),
        "text/turtle",
      );
    const readAsOther = async (url: string) =>
      (await anonymous(url, { headers: { authorization: `WebID ${reader}` } })).status;
    await policy(integrations, true);
    expect(await readAsOther(settings)).toBe(200);

    let now = Date.parse("2026-11-01T12:00:00Z");
    const requests: string[] = [];
    let changeAfterWrite = false;
    const accessToken = vi.fn(async () => "synthetic");
    const runner = vi.fn(async () => ({
      adapterId: "spotify",
      mode: "live" as const,
      written: [],
      categories: [],
      indexUrl: `${root}index`,
      counts: { created: 0, updated: 0, unchanged: 1, skipped: 0 },
    }));
    const job = createConnectorsJob({
      podRoot: root,
      webId: owner,
      profileDocumentUrl: `${root}profile/card`,
      now: () => now,
      tokenSource: { accessToken },
      runner,
      podFetch: async (input, init) => {
        const method = init?.method ?? "GET";
        requests.push(`${method} ${String(input)}`);
        const response = await io(input, init);
        if (changeAfterWrite && method === "PUT" && String(input) === state && response.ok) {
          changeAfterWrite = false;
          await policy(container, true);
        }
        return response;
      },
    });
    const mutations = () => requests.filter((r) => !/^(GET|HEAD|OPTIONS) /.test(r));
    await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(await job.recheckPrivateDestination("settings")).toBe(false);
    await policy(integrations, false);
    expect(await readAsOther(settings)).toBe(403);
    expect([401, 403]).toContain((await anonymous(settings)).status);
    await expect(job.tick()).rejects.toBeInstanceOf(PrivateDestinationError);
    expect(mutations()).toEqual([]);
    expect(await job.recheckPrivateDestination("settings")).toBe(true);
    expect(mutations()).toEqual([]);

    // Refuse state independently from settings. Neither the claim nor the token may start.
    await policy(container, true);
    expect(await readAsOther(state)).toBe(200);
    await job.tick();
    expect(mutations()).toEqual([`PUT ${settings}.acl`]);
    expect(await job.recheckPrivateDestination(row)).toBe(false);
    await policy(container, false);
    expect(await readAsOther(state)).toBe(403);
    now += 86_400_000;
    await job.tick();
    expect(mutations()).toEqual([`PUT ${settings}.acl`]);
    expect(accessToken).not.toHaveBeenCalled();
    expect(await job.recheckPrivateDestination(row)).toBe(true);
    // Change the policy between PUT and confirmation. A replacement is preserved.
    requests.length = 0;
    changeAfterWrite = true;
    now += 86_400_000;
    await job.tick();
    expect(mutations()).toEqual([`PUT ${state}.acl`, `PUT ${state}`]);
    expect(requests.slice(requests.indexOf(`PUT ${state}`) + 1)).toContain(`HEAD ${state}`);
    expect(accessToken).not.toHaveBeenCalled();
    expect(await job.recheckPrivateDestination(row)).toBe(false);
    await policy(container, false);
    expect(await job.recheckPrivateDestination(row)).toBe(true);
    requests.length = 0;
    now += 86_400_000;
    await job.tick();
    expect(mutations()).toContain(`PUT ${state}`);
    expect(runner).toHaveBeenCalledOnce();
    expect(mutations()).toEqual([`PUT ${state}.acl`, `PUT ${state}`, `PUT ${state}`]);
    expect(
      requests.slice(requests.lastIndexOf(`PUT ${state}`) + 1).filter((r) => r === `HEAD ${state}`)
        .length,
    ).toBeGreaterThanOrEqual(3);
    expect([401, 403]).toContain((await anonymous(state)).status);
    expect(await readAsOther(state)).toBe(403);
    expect(await (await io(state)).json()).toMatchObject({
      accounts: { fixture: { lastOutcome: "success" } },
    });
  } finally {
    await close();
  }
}, 60_000);
