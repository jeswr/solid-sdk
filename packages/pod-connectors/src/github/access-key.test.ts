// AUTHORED-BY Claude Opus 5.6
/** GitHub answers 404 both for a deleted repository and for one a pasted key may not see. */
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  createStorageMemoryPod,
  demoImport,
  type MemoryPod,
  sparseImport,
  TEST_POD_ROOT,
  testPodWriter,
} from "../core/testing.js";
import { CLASSES, OnlineAccount, SoftwareSourceCode } from "../core/vocab.js";
import { createGithubAdapter } from "./adapter.js";
import { type GitHubRepo, type GitHubUser, REPOS, USER } from "./fixtures.js";

const API = "https://api.github.com";
const ROOT = `${TEST_POD_ROOT}integrations/github/work/`;
const REPOSITORIES = `${ROOT}repositories.ttl`;
const [shared, hidden] = REPOS as [GitHubRepo, GitHubRepo];

function sync(
  pod: MemoryPod,
  user: GitHubUser,
  repos: GitHubRepo[],
  adapter = createGithubAdapter(undefined, { accessKey: true }),
) {
  return sparseImport(
    adapter,
    [
      { url: `${API}/user`, json: user },
      { url: `${API}/user/repos`, json: repos },
      { url: `${API}/repositories/${hidden.id}`, status: 404, json: { message: "Not Found" } },
    ],
    { pod },
  );
}
const names = (pod: MemoryPod) => {
  const dataset = pod.dataset(REPOSITORIES);
  return REPOS.map(
    ({ id }) =>
      new SoftwareSourceCode(`${REPOSITORIES}#repo-${id}`, dataset, DataFactory).name ?? "",
  ).filter(Boolean);
};

describe("GitHub with an access key", () => {
  it("keeps repositories a narrower key cannot see, and updates the ones it can", async () => {
    const pod = await createStorageMemoryPod();
    await sync(pod, USER, [shared, hidden]);
    const { report } = await sync(pod, USER, [{ ...shared, full_name: "alice-dev/renamed" }]);
    expect(names(pod)).toEqual(["alice-dev/renamed", hidden.full_name]);
    // Kept, not imported by this run.
    expect(report.state?.counts.items).toBe(2);
  });

  it("still drops a repository GitHub confirms is gone when signed in", async () => {
    const pod = await createStorageMemoryPod();
    await sync(pod, USER, [shared, hidden]);
    await sync(pod, USER, [shared], createGithubAdapter());
    expect(names(pod)).toEqual([shared.full_name]);
  });

  it.each<[string, GitHubUser, string]>([
    ["names the account", { login: "sam", created_at: "2020-01-01T00:00:00Z" }, "account sam"],
    ["has no creation date", { login: "sam" }, "account sam"],
    ["has no name", {}, "another GitHub account"],
  ])("refuses another person's key before writing (%s)", async (_name, user, says) => {
    const pod = await createStorageMemoryPod();
    await sync(pod, USER, [shared, hidden]);
    const before = pod.putCount;
    await expect(sync(pod, user, [])).rejects.toThrow(says);
    // Only the record that a run was tried.
    expect(pod.putCount).toBe(before + 1);
    expect(names(pod)).toHaveLength(2);
    expect(
      new OnlineAccount(
        `${ROOT}profile.ttl#account`,
        pod.dataset(`${ROOT}profile.ttl`),
        DataFactory,
      ).accountName,
    ).toBe(USER.login);
  });

  it.each<[string, GitHubUser]>([
    ["renamed", { ...USER, login: "alice-new" }],
    ["written in capitals", { ...USER, login: "ALICE-DEV", created_at: null }],
  ])("accepts the same account %s", async (_name, user) => {
    const pod = await createStorageMemoryPod();
    await sync(pod, USER, [shared]);
    await sync(pod, user, [shared]);
    expect(names(pod)).toHaveLength(1);
  });

  it("does not take a sample, or a profile without a name, for the person's account", async () => {
    const { pod } = await demoImport(createGithubAdapter());
    await sync(pod, { login: "sam" }, []);
    const nameless = await createStorageMemoryPod();
    const dataset = new Store();
    new OnlineAccount(`${ROOT}profile.ttl#account`, dataset, DataFactory).mark();
    await testPodWriter(nameless, "github").write({
      ...{ slug: "work/profile.ttl", category: "work", forClass: CLASSES.OnlineAccount, dataset },
    });
    await sync(nameless, { login: "sam" }, [shared]);
    expect(names(nameless)).toHaveLength(1);
  });
});
