// AUTHORED-BY Claude Opus 5.6
import type { Account } from "@jeswr/agent-model";
import { describe, expect, it } from "vitest";
import { accountView } from "../src/apps/agent/lib/account-view";
import {
  AGENT_COMMANDS,
  RESTART_STEPS,
  SETUP_STEPS,
} from "../src/apps/agent/lib/setup-steps";

const NOW = Date.parse("2026-11-01T12:00:00Z");
const ago = (minutes: number) => ({
  lastIngest: new Date(NOW - minutes * 60_000).toISOString(),
});
const view = (bindingState: Account["bindingState"], descriptor?: { lastIngest: string }) =>
  accountView({ bindingState }, descriptor, NOW);
describe("an account's state in words", () => {
  it("says when a connected account was last checked", () => {
    expect(view("connected", ago(2))).toEqual({
      group: "connected",
      tone: "good",
      state: "Connected, last checked 2 minutes ago",
    });
    expect(view("connected").state).toBe("Connected, not checked yet");
  });
  it("points out an account nobody has looked at for a day", () =>
    expect(view("connected", ago(60 * 24 * 3))).toMatchObject({
      tone: "warn",
      state: "Connected, but last checked 3 days ago",
      next: expect.stringContaining("Check that it is running"),
    }));
  it("keeps a broken account with the connected ones, with a next step", () =>
    expect(view("error", ago(1))).toMatchObject({
      group: "connected",
      tone: "bad",
      next: expect.stringContaining("Connect the account again"),
    }));
  it.each([
    ["setup-required", "Not finished connecting"],
    ["disabled", "Disconnected"],
    ["available", "Not connected"],
  ] as const)("lists %s separately", (state, words) =>
    expect(view(state as Account["bindingState"])).toEqual({
      group: "available",
      tone: "quiet",
      state: words,
    }));
});
it("only ever asks for commands from the one list", () => {
  const commands: string[] = Object.values(AGENT_COMMANDS);
  const used = [...SETUP_STEPS, ...RESTART_STEPS].flatMap(({ command }) => command ?? []);
  expect(used).toEqual(["awp setup", "awp run", "awp run", "awp doctor"]);
  for (const command of used) expect(commands).toContain(command);
});
