// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { useMemberNamesRead } from "../../src/apps/tasks/lib/views/use-member-names";
import { SessionContext } from "../../src/lib/session/shell-pod-session";
import { act, h, mount } from "../drive-ui-dom";

const answers = vi.hoisted(() => new Map<string, () => void>());
vi.mock("@/lib/profile/display-name", () => ({
  shortWebId: (webId: string) => webId,
  resolveDisplayName: (_session: unknown, webId: string) =>
    new Promise<string>((resolve) => answers.set(webId, () => resolve(webId))),
}));

const alice = "https://alice.example/#me";
const bob = "https://bob.example/#me";
let read: boolean;
function Names({ of }: { of: string[] }) {
  read = useMemberNamesRead(of);
  return null;
}
const session = { mode: "solid" };
const names = (of: string[], ready = true) =>
  h(
    SessionContext.Provider,
    { value: (ready ? { status: "ready", session } : { status: "loading" }) as never },
    h(Names, { of }),
  );
beforeEach(() => answers.clear());

it("says that names are read only for the people asked about now", async () => {
  const ui = await mount(names([alice]));
  expect(read).toBe(false);
  await ui.render(names([bob]));
  // The first answer comes after the project, and so its people, changed.
  await act(async () => answers.get(alice)?.());
  expect(read).toBe(false);
  await act(async () => answers.get(bob)?.());
  expect(read).toBe(true);
});
it("holds nothing up without an account to ask with", async () => {
  await mount(names([alice], false));
  expect(read).toBe(true);
  expect(answers.size).toBe(0);
});
