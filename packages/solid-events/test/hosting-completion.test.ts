// AUTHORED-BY GPT-6.3 Astra
import { expect, it } from "vitest";
import { createHostingRepository } from "../src/hosting.js";
import { factory } from "./decision-pod.js";
import { event } from "./fixtures.js";
import { hostingPod, id, rights } from "./hosting-pod.js";

async function paused(model: "wac" | "acp", step: "log" | "hosting" | "folder") {
  const pod = await hostingPod(model);
  const { paths, hooks } = pod;
  let offline = false;
  const options = {
    ...pod.config,
    factory,
    sessionGuard() {
      if (offline) throw Error("offline");
    },
  };
  const repo = createHostingRepository(options);
  const draft = await repo.create(event, id);
  hooks.after = (call) => {
    if (call.method === "DELETE" && call.url === paths[step]) {
      offline = true;
      throw Error("connection lost");
    }
  };
  await expect(repo.delete(draft)).rejects.toThrow();
  expect(offline).toBe(true);
  offline = false;
  delete hooks.after;
  pod.reset();
  return { pod, repo: createHostingRepository(options) };
}

for (const model of ["wac", "acp"] as const) {
  it.each([
    "log",
    "hosting",
    "folder",
  ] as const)(`Deletion interrupted · ${model} · reopens after losing the last %s response with no cached log`, async (step) => {
    const { repo, pod } = await paused(model, step);
    const { paths, writes, files } = pod;
    expect(files.has(paths.log)).toBe(false);
    expect(files.has(paths.eventUrl)).toBe(false);
    const found = await repo.list();
    expect(found.events).toEqual([]);
    expect(found.unavailable).toEqual([]);
    expect(writes).toHaveLength(0);
    if (step !== "folder") {
      expect(found.emptyFolders).toEqual([paths.eventUrl]);
      await repo.finishDeletion(paths.eventUrl);
      expect(writes.map((w) => w.url)).toEqual(
        step === "log" ? [paths.hosting, paths.folder] : [paths.folder],
      );
      for (const w of writes) {
        expect(w.method).toBe("DELETE");
        expect(w.headers.get("if-match")).toMatch(/^"v\d+"$/);
      }
    }
    expect(files.has(paths.folder)).toBe(false);
    expect(await repo.list()).toEqual({ events: [], unavailable: [] });
    // Another tab may already have finished while this one still offers a retry.
    pod.reset();
    await repo.finishDeletion(paths.eventUrl);
    expect(writes).toHaveLength(0);
  });
  it(`Deletion interrupted · ${model} · a new file or changed permission vetoes empty-folder cleanup`, async () => {
    const { repo, pod } = await paused(model, "log");
    const { paths, writes, files, put, remove, policy } = pod;
    expect((await repo.list()).emptyFolders).toEqual([paths.eventUrl]);
    for (const path of [
      paths.eventUrl,
      paths.log,
      paths.folder + "my-file.txt",
      paths.hosting + "notes.txt",
    ]) {
      const tag = put(path, "Please keep this");
      await expect(repo.finishDeletion(paths.eventUrl)).rejects.toThrow();
      expect(files.get(path)?.etag).toBe(tag);
      expect(writes).toHaveLength(0);
      expect((await repo.list()).unavailable).toEqual([paths.eventUrl]);
      remove(path);
    }
    await policy(paths.hosting, rights("public", ["read"]));
    await expect(repo.finishDeletion(paths.eventUrl)).rejects.toThrow();
    expect(writes).toHaveLength(0);
    expect(files.has(paths.hosting)).toBe(true);
  });
}
