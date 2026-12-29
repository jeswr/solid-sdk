// AUTHORED-BY Claude Fable 5.2
/** Steam export edges: nestings, malformed entries, account fields and the row cap. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, OnlineAccount, VideoGame } from "../core/vocab.js";
import { parseSteamExport, steamFileAdapter } from "./file-adapter.js";

const ROOT = `${TEST_POD_ROOT}integrations/steam/`;
const GAMES = `${ROOT}media/steam-games.ttl`;
const ACCOUNT = `${ROOT}social/steam-account.ttl`;
const json = (value: unknown) =>
  memoryFile("games.json", JSON.stringify(value), "application/json");

describe("steam export parser", () => {
  it("finds games at the root, under games, or under response.games", () => {
    const game = { appid: 1, name: "Synthetic Quest", playtime_forever: 90 };
    const expected = [{ appid: 1, name: "Synthetic Quest", minutes: 90 }];
    expect(parseSteamExport(JSON.stringify([game])).games).toEqual(expected);
    expect(parseSteamExport(JSON.stringify({ games: [game] })).games).toEqual(expected);
    expect(parseSteamExport(JSON.stringify({ response: { games: [game] } })).games).toEqual(
      expected,
    );
    for (const other of [{ response: { games: "none" } }, { response: [] }, { games: 3 }, 7, null])
      expect(parseSteamExport(JSON.stringify(other)).games).toEqual([]);
    expect(parseSteamExport("{not json")).toEqual({ games: [] });
  });

  it("skips entries without a usable name and stops at the limit", () => {
    const list = [null, "game", { name: 7 }, { name: "  " }, { name: " A " }, { name: "B" }];
    expect(parseSteamExport(JSON.stringify(list)).games.map((g) => g.name)).toEqual(["A", "B"]);
    expect(parseSteamExport(JSON.stringify(list), 1).games.map((g) => g.name)).toEqual(["A"]);
    const [typed] = parseSteamExport(
      JSON.stringify([{ name: "A", appid: {}, playtime_forever: "90" }]),
    ).games;
    expect(typed).toEqual({ name: "A", appid: undefined, minutes: undefined });
  });

  it("reads account fields only when they are strings", () => {
    expect(parseSteamExport(JSON.stringify({ steamid: "765", personaname: 5 })).account).toEqual({
      steamid: "765",
      personaname: undefined,
    });
    expect(parseSteamExport(JSON.stringify({ personaname: "Synthetic" })).account).toEqual({
      steamid: undefined,
      personaname: "Synthetic",
    });
    expect(parseSteamExport(JSON.stringify({ steamid: 765, games: [] })).account).toBeUndefined();
  });
});

describe("steam file import", () => {
  it("skips malformed game entries and ignores non-string account fields", async () => {
    const { pod, report } = await fileImport(
      steamFileAdapter,
      json({
        steamid: 765,
        personaname: "Synthetic Player",
        games: [{ name: "" }, 5, { name: "Synthetic Quest", playtime_forever: 0 }],
      }),
    );
    expect(report.written.map((w) => w.url).sort()).toEqual([GAMES, ACCOUNT].sort());
    const [game, ...rest] = things(pod.dataset(GAMES), CLASSES.VideoGame, VideoGame);
    expect(rest).toEqual([]);
    expect(game?.name).toBe("Synthetic Quest");
    expect(game?.identifier).toBeUndefined();
    expect(game?.timeRequired).toBeUndefined();
    const [account] = things(pod.dataset(ACCOUNT), CLASSES.OnlineAccount, OnlineAccount);
    expect(account?.accountName).toBe("Synthetic Player");
    // A numeric steamid is not trusted as an identifier or profile link.
    expect(account?.identifier).toBeUndefined();
    expect(account?.sourceUrl).toBeUndefined();
  });

  it("keeps reading account fields after the row cap but imports no further games", async () => {
    const adapter: FileImportAdapter = {
      ...steamFileAdapter,
      importFile: (file, ctx) => steamFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    const { pod } = await fileImport(
      adapter,
      json({ games: [{ name: "First" }, { name: "Second" }], steamid: "7656119" }),
    );
    expect(things(pod.dataset(GAMES), CLASSES.VideoGame, VideoGame).map((g) => g.name)).toEqual([
      "First",
    ]);
    const [account] = things(pod.dataset(ACCOUNT), CLASSES.OnlineAccount, OnlineAccount);
    expect(account?.identifier).toBe("7656119");
    expect(account?.name).toBe("Steam account");
  });
});
