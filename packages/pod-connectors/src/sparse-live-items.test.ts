// AUTHORED-BY Claude Fable 5.2
/** Sparse provider items: an item that carries only its required fields is still imported, with
 * documented fallbacks and without invented descriptions, sizes or dates. Synthetic items only. */
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { type MemoryPod, sparseImport, TEST_POD_ROOT } from "./core/testing.js";
import type { FixtureRoute, IntegrationAdapter } from "./core/types.js";
import {
  DigitalDocument,
  MediaItem,
  MusicPlaylist,
  OnlineAccount,
  Organisation,
  SocialMediaPosting,
  WorkPosition,
} from "./core/vocab.js";
import { discordAdapter } from "./discord/adapter.js";
import { DISCORD_FIXTURES } from "./discord/fixtures.js";
import { dropboxAdapter } from "./dropbox/adapter.js";
import { DROPBOX_FIXTURES } from "./dropbox/fixtures.js";
import { facebookAdapter } from "./facebook/adapter.js";
import { FACEBOOK_FIXTURES } from "./facebook/fixtures.js";
import { githubAdapter } from "./github/adapter.js";
import { GITHUB_FIXTURES } from "./github/fixtures.js";
import { googlePhotosAdapter } from "./google-photos/adapter.js";
import { linkedinAdapter } from "./linkedin/adapter.js";
import { notionAdapter } from "./notion/adapter.js";
import { pinterestAdapter } from "./pinterest/adapter.js";
import { PINTEREST_FIXTURES } from "./pinterest/fixtures.js";
import { redditAdapter } from "./reddit/adapter.js";
import { REDDIT_FIXTURES } from "./reddit/fixtures.js";
import { slackAdapter } from "./slack/adapter.js";
import { SLACK_FIXTURES } from "./slack/fixtures.js";
import { stravaAdapter } from "./strava/adapter.js";
import { tiktokAdapter } from "./tiktok/adapter.js";
import { youtubeAdapter } from "./youtube/adapter.js";
import { YOUTUBE_FIXTURES } from "./youtube/fixtures.js";

const root = (adapter: IntegrationAdapter) =>
  `${TEST_POD_ROOT}integrations/${adapter.metadata.id}/`;
/** The adapter's fixture routes with one route's JSON replaced. */
const withRoute = (routes: readonly FixtureRoute[], url: string, json: unknown): FixtureRoute[] =>
  routes.map((route) => (route.url === url ? { ...route, json } : route));
const description = (pod: MemoryPod, doc: string) =>
  [...pod.dataset(doc)].filter((quad) => quad.predicate.value.endsWith("description"));

describe("sparse live items", () => {
  it("Pinterest: a pin with no title, text, link, media or known board", async () => {
    const { pod } = await sparseImport(
      pinterestAdapter,
      withRoute(PINTEREST_FIXTURES, "https://api.pinterest.com/v5/pins", {
        items: [
          { id: "111", created_at: "2026-05-01T10:00:00", board_id: "unknown-board", title: "" },
        ],
      }),
    );
    const mediaDoc = `${root(pinterestAdapter)}media/pins.ttl`;
    const socialDoc = `${root(pinterestAdapter)}social/pins.ttl`;
    const image = new MediaItem(`${mediaDoc}#pin-111`, pod.dataset(mediaDoc), DataFactory);
    expect(image.name).toBe("Pin");
    expect(image.sourceUrl).toBe("https://www.pinterest.com/pin/111/");
    expect(image.contentUrl).toBeUndefined();
    expect(image.width).toBeUndefined();
    expect(image.height).toBeUndefined();
    expect(description(pod, mediaDoc)).toEqual([]);
    const post = new SocialMediaPosting(
      `${socialDoc}#pin-111`,
      pod.dataset(socialDoc),
      DataFactory,
    );
    expect(post.headline).toBeUndefined();
    expect(post.isPartOf).toBe("Pinterest");
    expect(post.sourceUrl).toBe("https://www.pinterest.com/pin/111/");
    expect(description(pod, socialDoc)).toEqual([]);
  });

  it("TikTok: a video named by its description, then by a generic name", async () => {
    const video = (id: string, extra: Record<string, unknown>) => ({
      id,
      create_time: 1_780_000_000,
      duration: 12,
      share_url: `https://www.tiktok.com/@user/video/${id}`,
      cover_image_url: `https://p16.tiktokcdn.com/cover/${id}.jpg`,
      ...extra,
    });
    const { pod } = await sparseImport(tiktokAdapter, [
      {
        method: "POST",
        url: "https://open.tiktokapis.com/v2/video/list/",
        json: {
          data: {
            videos: [
              video("1", { title: "", video_description: "Described only" }),
              video("2", { title: "", video_description: "" }),
            ],
          },
        },
      },
    ]);
    const mediaDoc = `${root(tiktokAdapter)}media/videos.ttl`;
    const socialDoc = `${root(tiktokAdapter)}social/posts.ttl`;
    const clip = (id: string) =>
      new MediaItem(`${mediaDoc}#video-${id}`, pod.dataset(mediaDoc), DataFactory);
    expect(clip("1").name).toBe("Described only");
    expect(clip("1").description).toBe("Described only");
    expect(clip("2").name).toBe("TikTok video");
    expect(clip("2").description).toBeUndefined();
    const post = (id: string) =>
      new SocialMediaPosting(`${socialDoc}#post-${id}`, pod.dataset(socialDoc), DataFactory);
    expect(post("1").headline).toBeUndefined();
    expect(post("1").description).toBe("Described only");
    expect(post("2").headline).toBeUndefined();
    expect(post("2").description).toBeUndefined();
  });

  it("Slack: a channel described by its topic, or not at all, with no creation date", async () => {
    const { pod } = await sparseImport(
      slackAdapter,
      withRoute(SLACK_FIXTURES, "https://slack.com/api/conversations.list", {
        ok: true,
        channels: [
          { id: "C1", name: "topic-only", purpose: { value: "" }, topic: { value: "Standups" } },
          { id: "C2", name: "bare" },
        ],
      }),
    );
    const doc = `${root(slackAdapter)}work/workspace.ttl`;
    const channel = (id: string) =>
      new Organisation(`${doc}#channel-${id}`, pod.dataset(doc), DataFactory);
    expect(channel("C1").name).toBe("#topic-only");
    expect(channel("C1").description).toBe("Standups");
    expect(channel("C2").name).toBe("#bare");
    expect(channel("C2").description).toBeUndefined();
    expect(
      [...pod.dataset(doc)].filter((quad) => quad.predicate.value.endsWith("dateCreated")),
    ).toEqual([]);
  });

  it("YouTube: a video and a playlist without description or publication date", async () => {
    const { pod } = await sparseImport(youtubeAdapter, [
      ...withRoute(
        withRoute(YOUTUBE_FIXTURES, "https://www.googleapis.com/youtube/v3/videos", {
          items: [
            {
              id: "vid1",
              snippet: { title: "Bare video", description: "" },
              contentDetails: { duration: "PT5S" },
            },
          ],
        }),
        "https://www.googleapis.com/youtube/v3/playlists",
        {
          items: [
            {
              id: "pl1",
              snippet: { title: "Bare list", description: "" },
              contentDetails: { itemCount: 0 },
            },
          ],
        },
      ),
    ]);
    const videos = `${root(youtubeAdapter)}media/videos.ttl`;
    const lists = `${root(youtubeAdapter)}media/playlists.ttl`;
    const video = new MediaItem(`${videos}#video-vid1`, pod.dataset(videos), DataFactory);
    expect(video.name).toBe("Bare video");
    expect(video.description).toBeUndefined();
    expect(video.contentUrl).toBeUndefined();
    expect(video.datePublished).toBeUndefined();
    const list = new MusicPlaylist(`${lists}#playlist-pl1`, pod.dataset(lists), DataFactory);
    expect(list.name).toBe("Bare list");
    expect(list.numTracks).toBe(0);
    expect(description(pod, lists)).toEqual([]);
  });

  it("Facebook: a post with neither message nor story keeps no invented text", async () => {
    const { pod } = await sparseImport(
      facebookAdapter,
      withRoute(FACEBOOK_FIXTURES, "https://graph.facebook.com/v20.0/me/posts", {
        data: [
          {
            id: "1_2",
            created_time: "2026-05-15T17:42:00+0000",
            permalink_url: "https://www.facebook.com/1/posts/2",
          },
        ],
      }),
    );
    const doc = `${root(facebookAdapter)}social/posts.ttl`;
    const [subject] = pod.dataset(doc).getSubjects(null, null, null);
    const post = new SocialMediaPosting(subject?.value ?? "", pod.dataset(doc), DataFactory);
    expect(post.identifier).toBe("1_2");
    expect(post.headline).toBeUndefined();
    expect(post.sourceUrl).toBe("https://www.facebook.com/1/posts/2");
    expect(description(pod, doc)).toEqual([]);
  });

  it("Google Photos: an empty library, and an item without readable dimensions or time", async () => {
    const Url = "https://photoslibrary.googleapis.com/v1/mediaItems";
    const doc = `${root(googlePhotosAdapter)}media/photos.ttl`;
    const empty = await sparseImport(googlePhotosAdapter, [{ url: Url, json: {} }]);
    expect(empty.pod.get(doc) ?? "").not.toContain("#media-");
    const { pod } = await sparseImport(googlePhotosAdapter, [
      {
        url: Url,
        json: {
          mediaItems: [
            {
              id: "m1",
              productUrl: "https://photos.google.com/lr/photo/m1",
              baseUrl: "https://lh3.googleusercontent.com/lr/m1",
              mimeType: "image/jpeg",
              filename: "IMG_0001.jpg",
              mediaMetadata: { width: "wide", height: "" },
            },
          ],
        },
      },
    ]);
    const item = new MediaItem(`${doc}#media-m1`, pod.dataset(doc), DataFactory);
    expect(item.name).toBe("IMG_0001.jpg");
    expect(item.width).toBeUndefined();
    expect(item.height).toBeUndefined();
    expect(item.dateCreated).toBeUndefined();
    expect(item.description).toBeUndefined();
  });

  it("Reddit: refuses a profile without a username, before any listing request", async () => {
    await expect(
      sparseImport(
        redditAdapter,
        withRoute(REDDIT_FIXTURES, "https://oauth.reddit.com/api/v1/me", { name: "  " }),
      ),
    ).rejects.toThrow("Reddit did not return your username.");
  });

  it("Reddit: skips a community without a name and falls back to it for a blank title", async () => {
    const { pod, report } = await sparseImport(
      redditAdapter,
      withRoute(REDDIT_FIXTURES, "https://oauth.reddit.com/subreddits/mine/subscriber", {
        data: {
          children: [
            null,
            { data: { title: "Nameless", url: "/r/nameless/" } },
            { data: { display_name: "bare", title: "", public_description: "", url: "/r/bare/" } },
          ],
        },
      }),
    );
    expect(report.skipped).toBe(2);
    const doc = `${root(redditAdapter)}social/communities.ttl`;
    const subjects = pod.dataset(doc).getSubjects(null, null, null);
    expect(subjects.map((subject) => subject.value).filter((iri) => iri.includes("#sub-"))).toEqual(
      [`${doc}#sub-bare`],
    );
    expect(pod.get(doc)).toContain('"bare"');
    expect(description(pod, doc)).toEqual([]);
  });

  it("Discord: an empty profile body yields an account with no invented identity", async () => {
    const { pod } = await sparseImport(
      discordAdapter,
      withRoute(DISCORD_FIXTURES, "https://discord.com/api/v10/users/@me", null),
    );
    const doc = `${root(discordAdapter)}social/profile.ttl`;
    const account = new OnlineAccount(`${doc}#account`, pod.dataset(doc), DataFactory);
    expect(account.accountServiceHomepage).toBe("https://discord.com/");
    expect(account.identifier).toBeUndefined();
    expect(account.accountName).toBeUndefined();
    expect(account.sourceUrl).toBeUndefined();
  });

  it("Strava: skips activities without an id and never takes a cursor from them", async () => {
    const Url = "https://www.strava.com/api/v3/athlete/activities";
    const { pod, report } = await sparseImport(stravaAdapter, [
      {
        url: Url,
        json: [
          null,
          { name: "No id", start_date: "2030-01-01T00:00:00Z" },
          { id: 7, name: "Kept", start_date: "2026-06-01T00:00:00Z" },
        ],
      },
      { url: Url, json: [] },
    ]);
    expect(report.skipped).toBe(2);
    expect(report.cursor).toBe(String(Date.parse("2026-06-01T00:00:00Z") / 1000));
    const doc = `${root(stravaAdapter)}fitness/activities.ttl`;
    expect(pod.get(doc)).toContain("#activity-7");
    expect(pod.get(doc)).not.toContain("No id");
  });

  it("Dropbox: counts unusable entries, ignores unknown kinds and keeps a pathless file", async () => {
    const List = "https://api.dropboxapi.com/2/files/list_folder";
    const { pod, report } = await sparseImport(
      dropboxAdapter,
      DROPBOX_FIXTURES.map((route) =>
        route.url === List
          ? {
              ...route,
              json: {
                entries: [
                  { ".tag": "deleted" },
                  { ".tag": "folder" },
                  { ".tag": "symlink", id: "id:link", path_lower: "/link" },
                  { ".tag": "file", name: "No id.txt", path_lower: "/no id.txt" },
                  { ".tag": "file", id: "id:pathless", name: "Pathless.txt" },
                ],
                cursor: "cursor-1",
                has_more: false,
              },
            }
          : route,
      ),
    );
    expect(report.skipped).toBe(2);
    const doc = `${root(dropboxAdapter)}documents/files.ttl`;
    const subjects = pod
      .dataset(doc)
      .getSubjects(null, null, null)
      .map((subject) => subject.value)
      .filter((iri) => iri.includes("#file-"));
    expect(subjects).toHaveLength(1);
    const file = new DigitalDocument(subjects[0] as string, pod.dataset(doc), DataFactory);
    expect(file.identifier).toBe("id:pathless");
    expect(file.name).toBe("Pathless.txt");
    expect(file.description).toBeUndefined();
    expect(pod.get(doc)).not.toContain("No id.txt");
    expect(pod.get(doc)).not.toContain("id:link");
  });

  it("LinkedIn: a year-only period starts on the first of January", async () => {
    const { pod } = await sparseImport(linkedinAdapter, [
      {
        url: "https://api.linkedin.com/v2/positions",
        json: {
          elements: [
            {
              id: "p1",
              title: "Engineer",
              companyName: "Example Works",
              description: "",
              timePeriod: { startDate: { year: 2019 }, endDate: { year: 2021 } },
            },
          ],
        },
      },
    ]);
    const doc = `${root(linkedinAdapter)}work/positions.ttl`;
    const position = new WorkPosition(`${doc}#position-p1`, pod.dataset(doc), DataFactory);
    expect(position.startDate).toEqual(new Date("2019-01-01T00:00:00Z"));
    expect(position.endDate).toEqual(new Date("2021-01-01T00:00:00Z"));
    expect(description(pod, doc)).toEqual([]);
  });

  it("Notion: a page whose title property is empty or missing is Untitled", async () => {
    const page = (id: string, properties: unknown) => ({ object: "page", id, properties });
    const { pod } = await sparseImport(notionAdapter, [
      {
        method: "POST",
        url: "https://api.notion.com/v1/search",
        json: {
          results: [
            page("a1", { Name: { type: "title", title: [] } }),
            page("a2", { Name: { type: "title", title: null }, Tags: null }),
            page("a3", { Name: { type: "title", title: [null, { plain_text: "Named" }] } }),
          ],
          has_more: false,
        },
      },
    ]);
    const doc = `${root(notionAdapter)}documents/pages.ttl`;
    const names = [...pod.dataset(doc)]
      .filter((quad) => quad.predicate.value.endsWith("/name"))
      .map((quad) => quad.object.value)
      .sort();
    expect(names).toEqual(["Named", "Untitled", "Untitled"]);
  });

  it("GitHub: an empty profile body yields an account with no invented identity", async () => {
    const { pod } = await sparseImport(
      githubAdapter,
      withRoute(GITHUB_FIXTURES, "https://api.github.com/user", null),
    );
    const doc = `${root(githubAdapter)}work/profile.ttl`;
    const account = new OnlineAccount(`${doc}#account`, pod.dataset(doc), DataFactory);
    expect(account.accountServiceHomepage).toBe("https://github.com/");
    expect(account.accountName).toBeUndefined();
    expect(account.sourceUrl).toBeUndefined();
  });
});
