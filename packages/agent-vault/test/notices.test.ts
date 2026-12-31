// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import type { SignInNotice } from "../src/browser.js";
import { NativeVault } from "../src/native-host.js";
import { SessionStore } from "../src/sessions.js";
import { account, COOKIE, cookie, NOW, SITE, setup } from "./helpers.js";

async function vault() {
  const state = setup();
  await account(state.profiles);
  const ended = vi.fn();
  let now = NOW;
  let id = 0;
  const host = new NativeVault({ ...state, now: () => now, ended });
  const ask = (request: object) => host.handle({ id: ++id, ...request });
  const begin = async () => {
    const begun = await ask({
      type: "beginLogin",
      site: SITE,
      persona: "alex",
      profile: "personal",
    });
    if (!begun.ok || begun.result.type !== "beginLogin") throw new Error("Expected a token");
    return begun.result.token;
  };
  const capture = (token: string) =>
    ask({
      type: "capture",
      token,
      message: { site: SITE, capturedAt: now, cookies: [cookie()] },
    });
  const share = async () => {
    now += 1000;
    expect(await capture(await begin())).toMatchObject({ ok: true });
  };
  const notices = async (): Promise<SignInNotice[]> => {
    const answer = await ask({ type: "notices" });
    if (!answer.ok || answer.result.type !== "notices") throw new Error("Expected notices");
    return answer.result.notices;
  };
  const decide = (notice: SignInNotice | undefined, approve: boolean, changes: object = {}) =>
    ask({
      type: "decide",
      site: notice?.site,
      persona: notice?.persona,
      entry: notice?.entry,
      approve,
      ...changes,
    });
  return { ...state, ask, begin, capture, share, notices, decide, ended };
}

describe("notices of new sign-ins", () => {
  it("keeps a run bound to its shared sign-in across vault instances and updates", async () => {
    const v = await vault();
    const agent = new SessionStore(v.records, { now: () => NOW });
    await v.share();
    const first = await agent.get(SITE, "alex");
    expect(await first?.isCurrent?.()).toBe(true);
    await v.share();
    const [current, older] = await v.notices();
    expect(await first?.isCurrent?.()).toBe(false);
    const second = await agent.get(SITE, "alex");
    if (!second) throw new Error("Expected the current session");
    expect(Object.keys(second)).not.toContain("isCurrent");
    expect(await agent.update(SITE, "alex", second)).toMatchObject({ accepted: true });
    await v.decide(older, false);
    expect(await second.isCurrent?.()).toBe(true);
    await v.decide(current, false);
    expect(await second.isCurrent?.()).toBe(false);
    await v.share();
    expect(await second.isCurrent?.()).toBe(false);
    const last = await agent.get(SITE, "alex");
    await v.decide((await v.notices())[0], true);
    expect(await last?.isCurrent?.()).toBe(true);
  });

  it("lists them newest first, without session material", async () => {
    const v = await vault();
    expect(await v.notices()).toEqual([]);
    await v.share();
    await v.share();
    const notices = await v.notices();
    expect(notices.map((n) => [n.site, n.persona, n.capturedAt, n.current])).toEqual([
      [SITE, "alex", NOW + 2000, true],
      [SITE, "alex", NOW + 1000, false],
    ]);
    expect(JSON.stringify(notices)).not.toContain(COOKIE);
  });

  it("returns readable notices and flags a partial list until every account is readable", async () => {
    const v = await vault();
    await account(v.profiles, "a");
    await v.share();
    const expected = await v.notices();
    expect(expected).toHaveLength(1);
    const read = v.sessions.listPendingBrowserSignIns.bind(v.sessions);
    const spy = vi
      .spyOn(v.sessions, "listPendingBrowserSignIns")
      .mockImplementation(async (site, persona) => {
        if (persona === "a") throw new Error("fixture-detail");
        return read(site, persona);
      });
    const partial = await v.ask({ type: "notices" });
    expect(partial).toMatchObject({
      ok: true,
      result: { type: "notices", incomplete: true, notices: expected },
    });
    expect(JSON.stringify(partial)).not.toContain("fixture-detail");
    spy.mockRestore();
    const complete = await v.ask({ type: "notices" });
    expect(complete).toMatchObject({
      ok: true,
      result: { type: "notices", notices: expected },
    });
    expect(complete).not.toHaveProperty("result.incomplete");
  });

  it("pages through equal capture times with a stable entry boundary", async () => {
    const v = await vault();
    const add = (id: string) =>
      v.profiles.putAccount({ id, label: id, site: SITE, profile: "personal" });
    for (const id of ["b", "c", "d", "e"]) await add(id);
    const ids = v.profiles.accounts().map((a) => a.id);
    let removed: string | undefined;
    vi.spyOn(v.sessions, "listPendingBrowserSignIns").mockImplementation(async (site, persona) =>
      Array.from({ length: 20 }, (_, i) => ({
        id: `00000000-0000-4000-8000-${String(i * 10 + ids.indexOf(persona)).padStart(12, "0")}`,
        label: "New sign-in from browser" as const,
        origin: "browser-capture" as const,
        status: "pending" as const,
        capturedAt: i < 2 ? NOW - 1000 : NOW,
        current: i === 19,
        site,
        account: persona,
      })).filter((n) => n.id !== removed),
    );
    const page = async (after?: object) => {
      const answer = await v.ask({ type: "notices", ...(after && { after }) });
      if (!answer.ok || answer.result.type !== "notices") throw new Error("Expected notices");
      return answer.result;
    };
    const exact = await page();
    expect(exact.notices).toHaveLength(100);
    expect(exact).not.toHaveProperty("more");
    await add("f");
    ids.push("f");
    const first = await page();
    expect(first.notices).toHaveLength(100);
    expect(first.more).toBe(true);
    const boundary = first.notices[99];
    if (!boundary) throw new Error("Expected a page boundary");
    const { capturedAt, entry } = boundary;
    expect(capturedAt).toBe(NOW);
    expect((await page({ capturedAt, entry })).notices).toHaveLength(20);
    removed = entry;
    const rest = await page({ capturedAt, entry });
    expect(rest.notices).toHaveLength(20);
    expect(rest.notices.map((n) => n.capturedAt)).toEqual([
      ...Array(8).fill(NOW),
      ...Array(12).fill(NOW - 1000),
    ]);
    expect(rest).not.toHaveProperty("more");
    expect(new Set([...first.notices, ...rest.notices].map((n) => n.entry)).size).toBe(120);
    expect(await v.ask({ type: "notices", after: { capturedAt } })).toMatchObject({ ok: false });
  });

  it("approving removes the notice and leaves a run that uses the session alone", async () => {
    const v = await vault();
    await v.share();
    const held = await v.sessions.get(SITE, "alex");
    expect(await v.decide((await v.notices())[0], true)).toMatchObject({
      ok: true,
      result: { type: "decide", ended: false },
    });
    expect(await v.notices()).toEqual([]);
    if (!held) throw new Error("Expected a session");
    expect(await v.sessions.update(SITE, "alex", held)).toMatchObject({ accepted: true });
    expect(v.ended).not.toHaveBeenCalled();
  });

  it("refusing the sign-in in use deletes the session, and no run can write it back", async () => {
    const v = await vault();
    await v.share();
    const held = await v.sessions.get(SITE, "alex");
    const before = await v.sessions.state(SITE, "alex");
    expect(await v.decide((await v.notices())[0], false)).toMatchObject({
      ok: true,
      result: { type: "decide", ended: true },
    });
    expect(v.ended).toHaveBeenCalledExactlyOnceWith(SITE, "alex");
    expect(await v.notices()).toEqual([]);
    expect(await v.sessions.get(SITE, "alex")).toBeUndefined();
    if (!held || !before) throw new Error("Expected a session");
    expect(await v.sessions.update(SITE, "alex", held)).toEqual({ accepted: false });
    await before.use((state) => v.sessions.commit(state, () => false));
    const after = await v.sessions.state(SITE, "alex");
    expect(await after?.use((r) => [r.stale, r.bundle.cookies])).toEqual([true, []]);
  });

  it("refusing a sign-in that was replaced keeps the newer session", async () => {
    const v = await vault();
    await v.share();
    await v.share();
    const [newer, older] = await v.notices();
    expect(await v.decide(older, false)).toMatchObject({ result: { ended: false } });
    expect(await v.sessions.get(SITE, "alex")).toBeDefined();
    expect(await v.notices()).toEqual([newer]);
  });

  it("refusing an older sign-in after the newer one was approved keeps the session", async () => {
    const v = await vault();
    await v.share();
    await v.share();
    await v.decide((await v.notices())[0], true);
    const [older] = await v.notices();
    expect(older?.current).toBe(false);
    expect(await v.decide(older, false)).toMatchObject({ result: { ended: false } });
    expect(await v.sessions.get(SITE, "alex")).toBeDefined();
  });

  it("refusing doesn't end a sign-in of another kind that came later", async () => {
    const v = await vault();
    await v.share();
    await v.sessions.store({
      site: SITE,
      account: "alex",
      bundle: { cookies: [cookie()] },
      capturedAt: NOW + 5000,
      stale: false,
    });
    const [notice] = await v.notices();
    expect(notice?.current).toBe(false);
    expect(await v.decide(notice, false)).toMatchObject({ result: { ended: false } });
    expect(await v.sessions.get(SITE, "alex")).toBeDefined();
  });

  it("keeps the approved one of two sign-ins that were shared at the same time", async () => {
    for (const named of [true, false]) {
      const v = await vault();
      await v.share();
      expect(await v.capture(await v.begin())).toMatchObject({ ok: true });
      if (!named) {
        // A record from before the session named its notice.
        const state = await v.sessions.state(SITE, "alex");
        await state?.use(({ browserSignIn: _, ...older }) => v.sessions.store(older));
      }
      const current = (await v.notices()).filter((n) => n.current);
      expect(current).toHaveLength(1);
      expect(await v.decide(current[0], true)).toMatchObject({ ok: true });
      const restarted = new SessionStore(v.records, { now: () => NOW });
      const [older] = await restarted.listPendingBrowserSignIns(SITE, "alex");
      expect(older?.current).toBe(false);
      expect(await restarted.decideBrowserSignIn(SITE, "alex", older?.id ?? "", false)).toBe(false);
      expect(await restarted.get(SITE, "alex")).toBeDefined();
    }
  });

  it("a probe that ends after a decision doesn't bring the notice back", async () => {
    const v = await vault();
    await v.share();
    await v.share();
    const snapshot = await v.sessions.state(SITE, "alex");
    const [newer, older] = await v.notices();
    await v.decide(newer, true);
    await snapshot?.use((state) =>
      v.sessions.commit(
        { ...state, bundle: { cookies: [{ ...cookie(), value: "renewed" }] } },
        () => false,
      ),
    );
    expect((await v.sessions.get(SITE, "alex"))?.cookies[0]?.value).toBe("renewed");
    expect(await v.notices()).toEqual([older]);
    expect(await v.decide(older, false)).toMatchObject({ result: { ended: false } });
    expect(await v.sessions.get(SITE, "alex")).toBeDefined();
  });

  it("refuses a decision about an unknown notice, persona or site", async () => {
    const v = await vault();
    await v.share();
    const [notice] = await v.notices();
    for (const changes of [
      { entry: "00000000-0000-4000-8000-000000000001" },
      { persona: "other" },
      { site: "https://other.test" },
    ])
      expect(await v.decide(notice, false, changes)).toMatchObject({ ok: false, error: "denied" });
    expect(await v.decide(notice, true, { approve: "yes" })).toMatchObject({ error: "invalid" });
    expect(await v.notices()).toEqual([notice]);
    await v.decide(notice, true);
    expect(await v.decide(notice, false)).toMatchObject({ ok: false, error: "denied" });
    expect(await v.sessions.get(SITE, "alex")).toBeDefined();
  });
});
