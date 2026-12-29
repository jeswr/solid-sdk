// AUTHORED-BY Claude Opus 5.6
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import {
  REDDIT_SAVED_COMMENTS,
  REDDIT_SAVED_POSTS,
  REDDIT_SUBSCRIBED,
  zipOf,
} from "../../test/export-samples.js";
import { runFileImport } from "../core/file-import.js";
import {
  createStorageMemoryPod,
  demoImport,
  fileImport,
  streamedBytesFile,
  TEST_POD_ROOT,
  testPodWriter,
} from "../core/testing.js";
import { Group, SocialMediaPosting } from "../core/vocab.js";
import { redditAdapter } from "./adapter.js";
import { redditFileAdapter, savedLink } from "./file-adapter.js";

const SAVED = `${TEST_POD_ROOT}integrations/reddit/social/saved-posts.ttl`;
const GROUPS = `${TEST_POD_ROOT}integrations/reddit/social/communities.ttl`;
const file = (content: string | Uint8Array, name = "saved_posts.csv") =>
  streamedBytesFile(name, content, 4096);
const SECRET = "192.0.2.77";

describe("the Reddit data export", () => {
  it("reads what was saved and joined, and nothing else in the archive", async () => {
    const { pod, report } = await fileImport(
      redditFileAdapter,
      file(
        zipOf({
          "saved_posts.csv": REDDIT_SAVED_POSTS,
          "saved_comments.csv": REDDIT_SAVED_COMMENTS,
          "subscribed_subreddits.csv": REDDIT_SUBSCRIBED,
          "ip_logs.csv": `date,ip\n2026-01-01,${SECRET}\n`,
          "messages.csv": `id,permalink,from,body\nx,https://www.reddit.com/r/a/comments/1/b/,x,${SECRET}\n`,
          "post_votes.csv":
            "id,permalink,direction\nzzz,https://www.reddit.com/r/a/comments/zzz/b/,up\n",
        }),
      ),
    );
    expect(report.categories).toEqual(["social"]);
    const saved = pod.dataset(SAVED);
    const post = new SocialMediaPosting(`${SAVED}#post-1abcde`, saved, DataFactory);
    expect(post).toMatchObject({
      headline: "What grows in deep shade",
      identifier: "t3_1abcde",
      isPartOf: "r/gardening",
      sourceUrl: "https://www.reddit.com/r/gardening/comments/1abcde/",
    });
    const comment = new SocialMediaPosting(`${SAVED}#comment-kx1yz2`, saved, DataFactory);
    expect(comment.headline).toBe("Comment on “What grows in deep shade”");
    expect(comment.identifier).toBe("t1_kx1yz2");
    expect(new Group(`${GROUPS}#sub-gardening`, pod.dataset(GROUPS), DataFactory).name).toBe(
      "gardening",
    );
    const stored = [...saved, ...pod.dataset(GROUPS)].map((quad) => quad.object.value).join(" ");
    expect(stored).not.toContain(SECRET);
    expect(stored).not.toContain("zzz");
  });

  it("keeps titles and dates from an earlier live import, and every post it stored", async () => {
    const { pod } = await demoImport(redditAdapter);
    const subjects = (doc: string) => [
      ...new Set([...pod.dataset(doc)].map((q) => q.subject.value)),
    ];
    const id = subjects(SAVED).find((s) => s.includes("#post-")) as string;
    const group = subjects(GROUPS).find((s) => s.includes("#sub-")) as string;
    const before = new SocialMediaPosting(id, pod.dataset(SAVED), DataFactory);
    const { headline, datePublished } = before;
    const { name, description } = new Group(group, pod.dataset(GROUPS), DataFactory);
    const count = subjects(SAVED).length;
    for (const [fileName, content] of [
      [
        "saved_posts.csv",
        `id,permalink\nx,/r/synthetic/comments/${id.split("#post-")[1]}/another_title/\n${REDDIT_SAVED_POSTS.split("\n")[1]}\n`,
      ],
      ["subscribed_subreddits.csv", `subreddit\n${group.split("#sub-")[1]}\n`],
    ] as const)
      await runFileImport({
        adapter: redditFileAdapter,
        file: file(content, fileName),
        podWriter: testPodWriter(pod, "reddit"),
      });
    const after = new SocialMediaPosting(id, pod.dataset(SAVED), DataFactory);
    expect(after.headline).toBe(headline);
    expect(after.datePublished).toEqual(datePublished);
    expect(subjects(SAVED).length).toBeGreaterThan(count);
    const kept = new Group(group, pod.dataset(GROUPS), DataFactory);
    expect(kept.name).toBe(name);
    expect(kept.description).toBe(description);
  });

  it("refuses links that are not Reddit posts, and names that are not communities", async () => {
    for (const bad of [
      "",
      "javascript:alert(1)",
      "https://www.reddit.com.evil.example/r/a/comments/1/b/",
      "https://evil.example/r/a/comments/1/b/",
      "https://user:pass@www.reddit.com/r/a/comments/1/b/",
      "http://www.reddit.com/r/a/comments/1/b/",
      "https://www.reddit.com/r/a/comments/<x>/b/",
      "https://www.reddit.com/r/a/comments/1/b/?x=1",
      "https://www.reddit.com/r/a/",
    ])
      expect(savedLink(bad), bad).toBeUndefined();
    const { report } = await fileImport(
      redditFileAdapter,
      file('subreddit\n/r/ferns\nnot a name\n""\n../up\n', "subscribed_subreddits.csv"),
    );
    expect(report.skipped).toBe(2);
    const mixed = await fileImport(
      redditFileAdapter,
      file(`${REDDIT_SAVED_POSTS}x,https://evil.example/\n`),
    );
    expect(mixed.report.skipped).toBe(1);
  });

  it("titles a link from its words, and copes with links that have none", () => {
    expect(savedLink("/r/a/comments/1b")).toMatchObject({ title: "Post in a", kind: "post" });
    expect(savedLink("/u/someone/comments/1b/caf%C3%A9_au_lait/")).toMatchObject({
      title: "Café au lait",
      community: "u/someone",
      url: "https://www.reddit.com/u/someone/comments/1b/",
    });
    expect(savedLink("/user/someone/comments/1b/50%_off/")).toMatchObject({
      title: "50% off",
      community: "u/someone",
    });
  });

  it("explains a file that lists something else", async () => {
    await expect(
      fileImport(redditFileAdapter, file("id,permalink\n1,x\n", "hidden_posts.csv")),
    ).rejects.toThrow("not what you saved");
    await expect(fileImport(redditFileAdapter, file(zipOf({ "a.csv": "x" })))).rejects.toThrow(
      "no saved Reddit posts",
    );
    await expect(fileImport(redditFileAdapter, file("other\nx\n"))).rejects.toThrow(
      "No importable records",
    );
  });

  it("stops at the row limit and says so once", async () => {
    const pod = await createStorageMemoryPod();
    const report = await runFileImport({
      adapter: {
        ...redditFileAdapter,
        importFile: (input, ctx) => redditFileAdapter.importFile(input, { ...ctx, maxRows: 1 }),
      },
      file: file(
        zipOf({
          "saved_posts.csv": `${REDDIT_SAVED_POSTS}2bcdef,/r/a/comments/2bcdef/b/\n`,
          "saved_comments.csv": REDDIT_SAVED_COMMENTS,
        }),
      ),
      podWriter: testPodWriter(pod, "reddit"),
    });
    expect(report.warnings).toEqual(["Only the first 1 records were added."]);
  });
});
