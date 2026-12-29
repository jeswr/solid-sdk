// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2 (play ids use the normalised track id)
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import type { RunLimits } from "../core/budget.js";
import { IntegrationSyncError } from "../core/errors.js";
import { arr, optionalDate, optionalNumber, optionalText, SkipCounter } from "../core/safe.js";
import type {
  ImportContext,
  ImportOutcome,
  IntegrationAdapter,
  NormalisedDoc,
} from "../core/types.js";
import { CLASSES, MusicPlaylist, MusicRecording } from "../core/vocab.js";
import { API, pages, spotifyJson } from "./api.js";
import { SPOTIFY_FIXTURES, type SpotifyPlaylist, type SpotifyTrack } from "./fixtures.js";
import { createSpotifySourceAuth } from "./source-auth.js";
import { MEDIA, MediaThing, SCHEMA, TIME } from "./vocab.js";
import { vocabMap } from "./vocab-map.js";

export { createSpotifySourceAuth } from "./source-auth.js";

const SCOPES = [
  "user-top-read",
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-library-read",
  "user-follow-read",
  "user-read-recently-played",
] as const;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const PLAYLIST_SCOPES = ["playlist-read-private", "playlist-read-collaborative"] as const;
interface Artist {
  id: string;
  name?: string;
  external_urls?: { spotify?: string };
}
interface TrackItem {
  track?: SpotifyTrack | null;
  item?: SpotifyTrack | null;
  played_at?: string;
}

/** Each import has an independent shared source budget; hosts may supply custom limits. */
export function createSpotifyAdapter(limits?: RunLimits): IntegrationAdapter {
  return {
    limits: limits && { ...limits },
    vocabMap,
    metadata: {
      id: "spotify",
      name: "Spotify",
      tier: "A",
      authKind: "oauth-pkce",
      scopes: SCOPES,
      categories: ["media"],
      whatYouGet:
        "Saved tracks, playlists and items, followed artists, top music and listening history.",
      requirements: [
        "Register a Spotify public PKCE client and redirect URI; inject its client id from the host.",
      ],
    },
    oauth: {
      clientId: undefined,
      authorizationEndpoint: "https://accounts.spotify.com/authorize",
      tokenEndpoint: "https://accounts.spotify.com/api/token",
      scopes: SCOPES,
      tokenExchange: "public",
    },
    apiOrigins: ["https://api.spotify.com"],
    fixtures: () => SPOTIFY_FIXTURES,
    createSourceAuth(config, token, sourceFetch) {
      return createSpotifySourceAuth({
        clientId: config.clientId ?? "",
        token,
        fetch: sourceFetch,
      });
    },
    async import(ctx: ImportContext): Promise<ImportOutcome> {
      const budget = ctx.budget;
      const documents: NormalisedDoc[] = [];
      const skipped = new SkipCounter();
      const checkpoint = parseCursor(ctx.cursor);
      // Finish bounded source fetching before replacing any existing collection.
      const stage = (
        slug: string,
        dataset: Store,
        forClass: string,
        merge = false,
        carriedForward?: readonly string[],
      ) => {
        documents.push({
          slug,
          dataset,
          category: "media",
          forClass,
          writeMode: merge ? "merge" : "replace",
          ...(carriedForward?.length ? { carriedForward } : {}),
          // Spotify recalculates the top lists; a song leaving one is not lost.
          ...(slug.startsWith("music/top-") ? { recomputed: true } : {}),
        });
      };
      const track = (value: SpotifyTrack | null | undefined, slug: string, ds: Store) => {
        const id = optionalText(value?.id);
        if (
          !value ||
          !id ||
          (value.type && !["track", "episode"].includes(value.type)) ||
          value.is_local
        ) {
          skipped.skip();
          return undefined;
        }
        const kind = value.type === "episode" ? "episode" : "track";
        const iri = `${ctx.resolve(slug)}#${kind}-${encodeURIComponent(id)}`;
        const rec = new MusicRecording(iri, ds, DataFactory);
        if (kind === "episode") {
          rec.types.add(`${SCHEMA}PodcastEpisode`);
          rec.types.add(`${MEDIA}PodcastEpisode`);
        } else rec.mark();
        rec.name = optionalText(value.name);
        rec.identifier = id;
        rec.byArtist =
          arr(value.artists)
            .map((a) => optionalText(a?.name))
            .filter((name): name is string => name !== undefined)
            .join(", ") || undefined;
        rec.inAlbum = optionalText(value.album?.name);
        const ms = optionalNumber(value.duration_ms);
        rec.duration = ms !== undefined && ms >= 0 ? isoDuration(ms) : undefined;
        rec.sourceUrl =
          optionalText(value.external_urls?.spotify) ??
          `https://open.spotify.com/${kind}/${encodeURIComponent(id)}`;
        const media = new MediaThing(iri, ds, DataFactory);
        if (kind === "track") media.types.add(`${MEDIA}Track`);
        media.types.add(`${MEDIA}CreativeWork`);
        media.title = rec.name ?? id;
        return { iri, id, kind };
      };
      const tracks = async (slug: string, path: string, wrapped = false) => {
        const ds = new Store();
        for await (const page of pages<SpotifyTrack & TrackItem>(ctx, `${API}${path}`))
          for (const item of arr(page.items)) track(wrapped ? item?.track : item, slug, ds);
        stage(slug, ds, CLASSES.MusicRecording);
      };
      const artists = async (slug: string, path: string, followed = false) => {
        const ds = new Store();
        for await (const page of pages<Artist>(ctx, `${API}${path}`, (json) =>
          followed ? json.artists : json,
        )) {
          for (const value of arr(page.items)) {
            const id = optionalText(value?.id);
            if (!value || !id) {
              skipped.skip();
              continue;
            }
            const artist = new MediaThing(
              `${ctx.resolve(slug)}#artist-${encodeURIComponent(id)}`,
              ds,
              DataFactory,
            );
            artist.types.add(`${MEDIA}Artist`);
            artist.types.add(`${SCHEMA}MusicGroup`);
            artist.name = optionalText(value.name);
            artist.artistName = artist.name;
            artist.identifier = id;
            artist.sourceUrl =
              optionalText(value.external_urls?.spotify) ??
              `https://open.spotify.com/artist/${encodeURIComponent(id)}`;
          }
        }
        stage(slug, ds, `${MEDIA}Artist`);
      };

      ctx.progress({ label: "Fetching saved tracks and top music…", done: 0, total: 4 });
      await tracks("music/saved-tracks.ttl", "/me/tracks?limit=50", true);
      for (const range of ["short_term", "medium_term", "long_term"]) {
        await tracks(
          range === "medium_term" ? "music/top-tracks.ttl" : `music/top-tracks-${range}.ttl`,
          `/me/top/tracks?limit=50&time_range=${range}`,
        );
        await artists(
          `music/top-artists-${range}.ttl`,
          `/me/top/artists?limit=50&time_range=${range}`,
        );
      }
      ctx.progress({ label: "Fetching followed artists…", done: 1, total: 4 });
      await artists("music/followed-artists.ttl", "/me/following?type=artist&limit=50", true);

      ctx.progress({ label: "Fetching playlists and items…", done: 2, total: 4 });
      const user = await spotifyJson<{ id?: string }>(ctx.api, `${API}/me`, budget, ctx.signal);
      budget.items(1);
      const userId = optionalText(user?.id);
      const slug = "music/playlists.ttl";
      const ds = new Store();
      // A partial grant omits playlists of the withheld kind before creating subjects or
      // requesting contents. Spotify itself leaves withheld kinds out of /me/playlists, so a
      // missing playlist is not evidence of deletion: while any playlist scope is withheld,
      // every earlier playlist this run does not describe is carried forward.
      const granted = (value: SpotifyPlaylist) =>
        ctx.scopes === undefined ||
        ctx.scopes.includes(
          value.collaborative === true ? "playlist-read-collaborative" : "playlist-read-private",
        );
      const partialPlaylists =
        ctx.scopes !== undefined && PLAYLIST_SCOPES.some((scope) => !ctx.scopes?.includes(scope));
      for await (const page of pages<SpotifyPlaylist>(ctx, `${API}/me/playlists?limit=50`)) {
        for (const value of arr(page.items)) {
          const id = optionalText(value?.id);
          if (!value || !id) {
            skipped.skip();
            continue;
          }
          const playlistIri = `${ctx.resolve(slug)}#playlist-${encodeURIComponent(id)}`;
          if (!granted(value)) continue;
          const playlist = new MusicPlaylist(playlistIri, ds, DataFactory).mark();
          playlist.name = optionalText(value.name);
          playlist.identifier = id;
          playlist.description = optionalText(value.description);
          playlist.numTracks = optionalNumber(value.items?.total ?? value.tracks?.total) ?? 0;
          playlist.sourceUrl =
            optionalText(value.external_urls?.spotify) ??
            `https://open.spotify.com/playlist/${encodeURIComponent(id)}`;
          const media = new MediaThing(playlistIri, ds, DataFactory);
          media.title = playlist.name;
          if (
            value.collaborative !== true &&
            (!userId || optionalText(value.owner?.id) !== userId)
          ) {
            skipped.skip();
            continue;
          }
          // Publish contents only after all pages succeed; access can be lost mid-pagination.
          const contents = new Store();
          const collection = new MediaThing(playlistIri, contents, DataFactory);
          // Keep repeated tracks and their order as named ListItems; snapshots remove deleted entries.
          let position = 0;
          try {
            for await (const items of pages<TrackItem>(
              ctx,
              `${API}/playlists/${encodeURIComponent(id)}/items?limit=50&additional_types=track,episode`,
            )) {
              for (const item of arr(items.items)) {
                position++;
                const work = track(item?.item ?? item?.track, slug, contents);
                if (!work) continue;
                const iri = `${ctx.resolve(slug)}#playlist-${encodeURIComponent(id)}-item-${position}`;
                const entry = new MediaThing(iri, contents, DataFactory);
                entry.types.add(`${SCHEMA}ListItem`);
                entry.item = work.iri;
                entry.position = position;
                collection.entries.add(iri);
              }
            }
          } catch (error) {
            if (
              !(error instanceof IntegrationSyncError) ||
              (error.status !== 403 && error.status !== 404)
            )
              throw error;
            skipped.skip();
            continue;
          }
          ds.addQuads([...contents]);
        }
      }
      let carried: string[] = [];
      if (partialPlaylists) {
        const previous = await ctx.read(slug);
        if (previous) {
          const local = `${ctx.resolve(slug)}#`;
          carried = carryForward(
            previous,
            ds,
            storedPlaylists(previous, `${local}playlist-`),
            local,
          );
        }
      }
      // Kept playlists are not imported by this run, so they do not count as added items.
      stage(slug, ds, CLASSES.MusicPlaylist, false, carried);

      ctx.progress({ label: "Fetching recently played…", done: 3, total: 4 });
      const historySlug = "music/recently-played.ttl";
      const history = new Store();
      let newest = checkpoint?.direction === "after" ? checkpoint.time : undefined;
      const query = checkpoint ? `&${checkpoint.direction}=${checkpoint.time}` : "";
      for await (const page of pages<TrackItem>(
        ctx,
        `${API}/me/player/recently-played?limit=50${query}`,
      )) {
        for (const item of arr(page.items)) {
          const date = optionalDate(item?.played_at);
          if (!date) {
            skipped.skip();
            continue;
          }
          if (checkpoint?.direction === "after" && date.getTime() <= checkpoint.time) continue;
          const work = track(item?.track, historySlug, history);
          if (!work) continue;
          // The play is named by the id its track is named by: trimmed, like the track IRI.
          const trackId = encodeURIComponent(work.id);
          const id = `${trackId}-${date.getTime()}`;
          const event = new MediaThing(
            `${ctx.resolve(historySlug)}#play-${id}`,
            history,
            DataFactory,
          );
          event.types.add(`${MEDIA}PlaybackEvent`);
          event.types.add(`${SCHEMA}ListenAction`);
          event.identifier = id;
          event.sourceUrl = `https://open.spotify.com/${work.kind}/${trackId}`;
          event.playedWork = work.iri;
          event.playedVia = "https://open.spotify.com/";
          const instantIri = `${ctx.resolve(historySlug)}#time-${date.getTime()}`;
          event.atTime = instantIri;
          const instant = new MediaThing(instantIri, history, DataFactory);
          instant.types.add(`${TIME}Instant`);
          instant.instant = date;
          newest = Math.max(newest ?? 0, date.getTime());
        }
      }
      stage(historySlug, history, `${MEDIA}PlaybackEvent`, true);
      for (const doc of documents) await ctx.write(doc);
      ctx.progress({ label: "Done", done: 4, total: 4 });
      return {
        skipped: skipped.value,
        cursor: newest === undefined ? ctx.cursor : `after:${newest}`,
      };
    },
  };
}

export const spotifyAdapter = createSpotifyAdapter();

/** Every playlist root the previous snapshot stored (not its list items or tracks). */
function storedPlaylists(previous: DatasetCore, prefix: string): Set<string> {
  const roots = new Set<string>();
  for (const quad of previous.match(
    null,
    DataFactory.namedNode(RDF_TYPE),
    DataFactory.namedNode(CLASSES.MusicPlaylist),
    null,
  ))
    if (quad.subject.termType === "NamedNode" && quad.subject.value.startsWith(prefix))
      roots.add(quad.subject.value);
  return roots;
}

/**
 * Copy the stored descriptions of `roots` and of the document-local nodes they link to (list
 * items, tracks). A subject this run already describes keeps its new description. Returns the
 * subjects copied.
 */
function carryForward(
  previous: DatasetCore,
  target: Store,
  roots: Set<string>,
  local: string,
): string[] {
  const pending = [...roots];
  const seen = new Set(pending);
  const copied: string[] = [];
  for (let subject = pending.pop(); subject !== undefined; subject = pending.pop()) {
    const node = DataFactory.namedNode(subject);
    if (target.countQuads(node, null, null, null) > 0) continue;
    copied.push(subject);
    for (const quad of previous.match(node, null, null, null)) {
      target.add(quad);
      const object = quad.object;
      if (
        object.termType === "NamedNode" &&
        object.value.startsWith(local) &&
        !seen.has(object.value)
      ) {
        seen.add(object.value);
        pending.push(object.value);
      }
    }
  }
  return copied;
}

function parseCursor(
  cursor: string | undefined,
): { direction: "before" | "after"; time: number } | undefined {
  if (cursor === undefined) return undefined;
  const match = /^(before|after):(\d+)$/.exec(cursor);
  const time = Number(match?.[2]);
  if (!match || !Number.isSafeInteger(time) || time < 0)
    throw new IntegrationSyncError("spotify", "Invalid Spotify recently-played cursor.");
  return { direction: match[1] as "before" | "after", time };
}

/** Spotify track length is metadata, never inferred as actual time listened. */
function isoDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `PT${h > 0 ? `${h}H` : ""}${m > 0 ? `${m}M` : ""}${seconds % 60}S`;
}
