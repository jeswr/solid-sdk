// AUTHORED-BY Codex GPT-6

import { describe, expect, it } from "vitest";
import {
  executeMigration,
  finalizePlan,
  MigrationAborted,
  planMigration,
} from "../../src/engine/index.js";
import { reasons } from "../../src/engine/places.js";
import { ownerPolicy } from "../../src/engine/policy.js";
import { acl, grant, pods, policy, resolve, stranger } from "./helpers.js";

describe("migration with an independently enforcing LDP server", () => {
  for (const from of ["wac", "acp"] as const)
    for (const to of ["wac", "acp"] as const)
      it(`${from} to ${to}: every intermediate write is no wider`, async () => {
        const { source, target } = await pods(from, to);
        source.store(`${source.root}folder/`, "", "text/turtle");
        source.store(`${source.root}folder/public.txt`, "hello public");
        source.store(
          `${source.root}folder/private.bin`,
          new Uint8Array([0, 255, 13, 10]),
          "application/octet-stream",
        );
        source.setAcl(
          `${source.root}folder/public.txt`,
          await acl(source, `${source.root}folder/public.txt`, policy(grant())),
        );
        source.setAcl(
          `${source.root}folder/private.bin`,
          await acl(source, `${source.root}folder/private.bin`),
        );
        const sourceSide = source.side();
        const targetSide = target.side();
        const progress: string[] = [];
        const plan = await planMigration({
          source: sourceSide,
          target: targetSide,
          onProgress: (p) => progress.push(p.phase),
        });
        expect(plan.stats).toMatchObject({ containers: 2, resources: 2, bytes: 16 });
        expect(target.requests.every((r) => r.method === "HEAD" || r.method === "GET")).toBe(true);
        expect(() => finalizePlan(plan, {})).toThrow(TypeError);
        expect(() => finalizePlan(plan, { arbitrary: "abort" })).toThrow(MigrationAborted);
        const executable = finalizePlan(plan, resolve(plan));
        let snapshots = 0;
        target.afterWrite = async () => {
          snapshots++;
          for (const url of target.data.keys()) {
            if (url === target.root) continue;
            const original = source.root + url.slice(target.root.length);
            for (const identity of [{}, { agent: stranger }]) {
              const before = await source.permissions(original, identity);
              const after = await target.permissions(url, identity);
              for (const mode of after)
                expect(before.has(mode), `${url} ${mode} after write ${snapshots}`).toBe(true);
            }
            expect(await target.permissions(url, { agent: target.owner })).toEqual(
              new Set(["read", "append", "write", "control"]),
            );
          }
        };
        const result = await executeMigration(executable, {
          source: sourceSide,
          target: targetSide,
          onProgress: (p) => progress.push(p.phase),
        });
        expect(result.failed).toEqual([]);
        expect(result.verified).toBe(true);
        expect(result.copied).toHaveLength(2);
        expect(snapshots).toBeGreaterThan(8);
        expect(
          new TextDecoder().decode(target.data.get(`${target.root}folder/public.txt`)?.bytes),
        ).toBe("hello public");
        expect((await target.request(`${target.root}folder/private.bin`, {}, {})).status).toBe(401);
        expect((await target.request(`${target.root}folder/public.txt`, {}, {})).status).toBe(200);
        const writes = target.requests.filter((r) => r.method === "PUT");
        expect(writes[0]?.url).toBe(`${target.root}folder/`);
        const finalAcls = writes
          .filter((r) => r.url.endsWith(to === "wac" ? ".acl" : ".acr"))
          .slice(-3);
        expect(finalAcls.at(-1)?.url).toBe(target.acl(`${target.root}folder/`));
        expect(progress).toEqual(
          expect.arrayContaining([
            "crawl",
            "read-access",
            "plan",
            "lock",
            "copy",
            "grant",
            "verify",
          ]),
        );
        await expect(
          executeMigration(executable, { source: sourceSide, target: targetSide }),
        ).rejects.toThrow("finalized");
      });

  it("cancels after an in-flight write and locks placeholders before stopping", async () => {
    const { source, target } = await pods();
    source.store(`${source.root}private`, "secret");
    const sourceSide = source.side();
    const targetSide = target.side();
    const plan = await planMigration({ source: sourceSide, target: targetSide });
    const abort = new AbortController();
    target.afterWrite = (url) => {
      if (url === `${target.root}private`) abort.abort();
    };
    const result = await executeMigration(finalizePlan(plan, resolve(plan)), {
      source: sourceSide,
      target: targetSide,
      signal: abort.signal,
    });
    expect(result.cancelled).toBe(true);
    expect(result.verified).toBe(false);
    expect(result.failed).toEqual([]);
    expect((await target.permissions(`${target.root}private`)).size).toBe(0);
    expect(result.aclWritten).toContain(target.acl(`${target.root}private`));
    expect(result.skipped).toHaveLength(2); // protected root and the uncopied file
  });

  it("keeps target profile and existing content until explicitly resolved", async () => {
    const { source, target } = await pods("acp", "wac");
    source.store(`${source.root}profile/`, "", "text/turtle");
    source.store(`${source.root}profile/card`, "incoming profile");
    source.store(`${source.root}existing`, "new");
    target.store(`${target.root}profile/`, "", "text/turtle");
    target.store(`${target.root}profile/card`, "target profile");
    target.store(`${target.root}existing`, "old");
    const sourceSide = source.side();
    const targetSide = target.side();
    const plan = await planMigration({ source: sourceSide, target: targetSide });
    expect(plan.report.filter((i) => i.kind === "protected-target")).toHaveLength(2);
    const result = await executeMigration(
      finalizePlan(plan, resolve(plan, { "target-exists": "skip" })),
      { source: sourceSide, target: targetSide },
    );
    expect(result.verified).toBe(true);
    expect(new TextDecoder().decode(target.data.get(`${target.root}profile/card`)?.bytes)).toBe(
      "target profile",
    );
    expect(new TextDecoder().decode(target.data.get(`${target.root}existing`)?.bytes)).toBe("old");
    const next = await planMigration({ source: sourceSide, target: targetSide });
    const choices = {
      ...resolve(next),
      [next.report.find((i) => i.resourceUrl.endsWith("existing") && i.kind === "target-exists")
        ?.id as string]: "overwrite" as const,
    };
    const updated = await executeMigration(finalizePlan(next, choices), {
      source: sourceSide,
      target: targetSide,
    });
    expect(updated.failed).toEqual([]);
    expect(new TextDecoder().decode(target.data.get(`${target.root}existing`)?.bytes)).toBe("new");
  });

  describe("a folder the destination already has", () => {
    async function existing(system: "wac" | "acp") {
      const { source, target } = await pods("wac", system);
      for (const pod of [source, target]) pod.store(`${pod.root}notes/`, "", "text/turtle");
      source.store(`${source.root}notes/a`, "first");
      source.store(`${source.root}notes/deep/`, "", "text/turtle");
      source.store(`${source.root}notes/deep/b`, "second");
      const own = ownerPolicy(target.owner, true);
      target.setAcl(`${target.root}notes/`, await acl(target, `${target.root}notes/`, own));
      return { source, target, sides: { source: source.side(), target: target.side() } };
    }

    it.each([
      "wac",
      "acp",
    ] as const)("keeps it untouched and copies into it (%s)", async (system) => {
      const { target, sides } = await existing(system);
      const before = structuredClone(target.access.get(target.acl(`${target.root}notes/`)));
      const plan = await planMigration(sides);
      const item = plan.report.find((entry) => entry.kind === "target-exists");
      expect(item?.options.map((option) => option.id)).toEqual(["per-resource", "skip", "abort"]);
      const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
      expect(result.failed).toEqual([]);
      expect(result.verified).toBe(true);
      expect(result.copied.sort()).toEqual([`${target.root}notes/a`, `${target.root}notes/deep/b`]);
      expect(result.skipped).toContainEqual({
        url: item?.resourceUrl,
        reason: reasons.already,
      });
      expect(target.access.get(target.acl(`${target.root}notes/`))).toEqual(before);
      expect(result.aclWritten).not.toContain(target.acl(`${target.root}notes/`));
      expect((await target.permissions(`${target.root}notes/a`)).size).toBe(0);
    });

    it("leaves out everything inside only when asked to", async () => {
      const { sides } = await existing("wac");
      const plan = await planMigration(sides);
      const result = await executeMigration(
        finalizePlan(plan, resolve(plan, { "target-exists": "skip" })),
        sides,
      );
      expect(result.copied).toEqual([]);
    });

    it("copies private files into a folder others can read, showing only their names", async () => {
      const { source, target, sides } = await existing("wac");
      const folder = `${target.root}notes/`;
      const open = policy(grant(undefined, { appliesTo: "both" }));
      target.setAcl(folder, await acl(target, folder, open));
      target.afterWrite = async (url) => {
        // Whatever a stranger can open at this moment is empty.
        if (url.startsWith(folder) && (await target.permissions(url)).size)
          expect(target.data.get(url)?.bytes ?? new Uint8Array()).toHaveLength(0);
      };
      const plan = await planMigration(sides);
      const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
      expect(result.failed).toEqual([]);
      expect(result.verified).toBe(true);
      const files = [...source.data.keys()].filter((url) => !url.endsWith("/"));
      expect(result.copied).toHaveLength(files.length);
      for (const url of result.copied) expect((await target.permissions(url)).size).toBe(0);
    });

    it("refuses when the folder is opened up between the review and the run", async () => {
      const { target, sides } = await existing("wac");
      const folder = `${target.root}notes/`;
      const plan = await planMigration(sides);
      const executable = finalizePlan(plan, resolve(plan));
      target.setAcl(
        folder,
        await acl(target, folder, policy(grant(undefined, { appliesTo: "both" }))),
      );
      const result = await executeMigration(executable, sides);
      expect(result.verified).toBe(false);
      expect(result.copied).toEqual([]);
      expect(target.requests.some((request) => request.method === "PUT")).toBe(false);
    });

    describe.each([
      "wac",
      "acp",
    ] as const)("open to people the source folder is not (%s)", (system) => {
      const reader = grant([[{ kind: "agent", webId: stranger }]]);
      it("asks before file names become visible, and suggests copying", async () => {
        const { target, sides } = await existing(system);
        const folder = `${target.root}notes/`;
        target.setAcl(folder, await acl(target, folder, policy(reader)));
        const plan = await planMigration(sides);
        const item = plan.report.find((entry) => entry.kind === "target-exists");
        expect(item).toMatchObject({ recommended: "per-resource", widerFolder: true });
        const choices = resolve(plan, { "target-exists": "per-resource" });
        const result = await executeMigration(finalizePlan(plan, choices), sides);
        expect(result.verified).toBe(true);
        expect((await target.permissions(`${folder}a`, { agent: stranger })).size).toBe(0);
      });

      it("refuses when it is opened up between the review and the run", async () => {
        const { target, sides } = await existing(system);
        const folder = `${target.root}notes/`;
        const plan = await planMigration(sides);
        const executable = finalizePlan(plan, resolve(plan));
        target.setAcl(folder, await acl(target, folder, policy(reader)));
        const result = await executeMigration(executable, sides);
        expect(result.failed[0]?.error).toContain("permissions changed after review");
        expect(target.requests.some((request) => request.method === "PUT")).toBe(false);
      });

      it("refuses when the source folder is closed between the review and the run", async () => {
        const { source, target, sides } = await existing(system);
        const from = `${source.root}notes/`;
        const to = `${target.root}notes/`;
        source.setAcl(from, await acl(source, from, policy(reader)));
        target.setAcl(to, await acl(target, to, policy(reader)));
        const plan = await planMigration(sides);
        expect(plan.report.some((entry) => entry.widerFolder)).toBe(false);
        const executable = finalizePlan(plan, resolve(plan));
        source.setAcl(from, await acl(source, from));
        const result = await executeMigration(executable, sides);
        expect(result.failed[0]?.error).toContain("widens");
        expect(target.requests.some((request) => request.method === "PUT")).toBe(false);
      });
    });

    it.each([
      "start",
      "grant",
    ] as const)("compares what the folder passes on with today's source (%s)", async (moment) => {
      const { source, target, sides } = await existing("acp");
      const file = `${source.root}notes/a`;
      const folder = `${target.root}notes/`;
      const reader = grant([[{ kind: "agent", webId: stranger }]], { appliesTo: "both" });
      source.setAcl(
        `${source.root}notes/`,
        await acl(source, `${source.root}notes/`, policy(reader)),
      );
      target.setAcl(folder, await acl(target, folder, policy(reader)));
      const plan = await planMigration(sides);
      const executable = finalizePlan(plan, resolve(plan));
      const close = async () => source.setAcl(file, await acl(source, file));
      if (moment === "start") await close();
      const closed = await acl(source, file);
      const result = await executeMigration(executable, {
        ...sides,
        onProgress: ({ phase }) => {
          if (moment === "grant" && phase === "copy") source.setAcl(file, closed);
        },
      });
      expect(result.verified).toBe(false);
      expect(result.failed[0]?.error).toContain("widens");
    });

    describe("around files whose own source permissions can't be read", () => {
      async function guarded() {
        const { source, target, sides } = await existing("wac");
        const open = policy(grant(undefined, { appliesTo: "both" }));
        const reader = policy(grant());
        for (const pod of [source, target])
          pod.setAcl(`${pod.root}notes/`, await acl(pod, `${pod.root}notes/`, reader));
        source.denied.set(`GET ${source.acl(`${source.root}notes/a`)}`, 403);
        source.denied.set(`GET ${source.acl(`${source.root}notes/deep/`)}`, 403);
        source.setAcl(source.root, await acl(source, source.root, open));
        source.store(`${source.root}c`, "third");
        const plan = await planMigration(sides);
        expect(plan.report.some((entry) => entry.widerFolder)).toBe(false);
        return { source, target, sides, executable: finalizePlan(plan, resolve(plan)) };
      }

      it("copies them into a folder that is as open as before", async () => {
        const { sides, executable } = await guarded();
        const result = await executeMigration(executable, sides);
        expect(result.failed).toEqual([]);
        expect(result.verified).toBe(true);
      });

      it("still notices that the source folder was closed", async () => {
        const { source, target, sides, executable } = await guarded();
        const folder = `${source.root}notes/`;
        source.setAcl(folder, await acl(source, folder));
        const result = await executeMigration(executable, sides);
        expect(result.failed[0]?.error).toContain("widens");
        expect(target.requests.some((request) => request.method === "PUT")).toBe(false);
      });
    });

    it("does not suggest filling an empty file that is open to more people", async () => {
      const { target, sides } = await existing("wac");
      const file = `${target.root}notes/a`;
      target.store(file, "");
      target.setAcl(file, await acl(target, file, policy(grant())));
      const plan = await planMigration(sides);
      expect(plan.report.find((entry) => entry.resourceUrl.endsWith("notes/a"))).toMatchObject({
        recommended: "per-resource",
      });
      expect(() => finalizePlan(plan, resolve(plan))).not.toThrow();
    });

    it("asks nothing about the permissions of a folder it will not write", async () => {
      const { source, sides } = await existing("acp");
      const folder = `${source.root}notes/`;
      source.setAcl(
        folder,
        await acl(source, folder, policy(grant(undefined, { appliesTo: "both" }))),
      );
      const plan = await planMigration(sides);
      const about = plan.report.filter((entry) => entry.resourceUrl === folder);
      expect(about.map((entry) => entry.kind)).toEqual(["target-exists"]);
    });

    it("finishes a file that an interrupted run left empty", async () => {
      const { target, sides } = await existing("wac");
      const abort = new AbortController();
      target.afterWrite = (url) => {
        if (url === `${target.root}notes/a`) abort.abort();
      };
      const first = await planMigration(sides);
      const stopped = await executeMigration(finalizePlan(first, resolve(first)), {
        ...sides,
        signal: abort.signal,
      });
      expect(stopped.cancelled).toBe(true);
      const plan = await planMigration(sides);
      expect(plan.report.find((entry) => entry.resourceUrl.endsWith("notes/a"))).toMatchObject({
        kind: "target-exists",
        recommended: "overwrite",
      });
      const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
      expect(result.verified).toBe(true);
      expect(new TextDecoder().decode(target.data.get(`${target.root}notes/a`)?.bytes)).toBe(
        "first",
      );
    });

    it("copies a whole pod into an empty folder made for it", async () => {
      const { source, target } = await pods("wac", "wac");
      source.store(`${source.root}a`, "first");
      target.store(`${target.root}new/`, "", "text/turtle");
      const sides = { source: source.side(), target: target.side() };
      const plan = await planMigration({ ...sides, targetContainer: `${target.root}new/` });
      const result = await executeMigration(finalizePlan(plan, resolve(plan)), sides);
      expect(result.copied).toEqual([`${target.root}new/a`]);
    });
  });

  it("refuses unsafe inherited target access before any write", async () => {
    const { source, target } = await pods();
    source.store(`${source.root}private`, "secret");
    target.setAcl(
      target.root,
      await acl(target, target.root, policy(grant(undefined, { appliesTo: "both" }))),
    );
    const plan = await planMigration({ source: source.side(), target: target.side() });
    expect(() => finalizePlan(plan, resolve(plan))).toThrow("widens");
    expect(target.requests.some((r) => r.method === "PUT")).toBe(false);
  });
});

it("preserves additive ACP member controls and denies for existing and future children", async () => {
  const { source, target } = await pods("acp", "acp");
  const folder = `${source.root}folder/`;
  source.store(folder, "", "text/turtle");
  source.store(`${folder}file`, "content");
  const memberPolicy = policy(grant(undefined, { appliesTo: "both" }));
  memberPolicy.denials.push(
    grant([[{ kind: "agent", webId: stranger }]], { appliesTo: "members" }),
  );
  source.setAcl(folder, await acl(source, folder, memberPolicy));
  const options = { source: source.side(), target: target.side() };
  const plan = await planMigration(options);
  target.afterWrite = async () => {
    for (const url of target.data.keys())
      if (url !== target.root)
        for (const identity of [{}, { agent: stranger }]) {
          const original = source.root + url.slice(target.root.length);
          const allowed = await source.permissions(original, identity);
          for (const mode of await target.permissions(url, identity))
            expect(allowed.has(mode)).toBe(true);
        }
  };
  const result = await executeMigration(finalizePlan(plan, resolve(plan)), options);
  expect(result.failed).toEqual([]);
  expect(await target.permissions(`${target.root}folder/file`, { agent: stranger })).toEqual(
    new Set(),
  );
  expect(await target.permissions(`${target.root}folder/future`)).toEqual(new Set(["read"]));
});
