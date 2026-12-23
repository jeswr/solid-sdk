// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/money/demo/sample";
import { MoneyProvider, useMoney } from "../src/apps/money/state/money-context";
import { readMoneySnapshot } from "../src/apps/money/state/read-snapshot";
import { DEMO_ROOT } from "../src/lib/demo-pod/constants";
import { act, h, mount } from "./drive-ui-dom";
import { openSession, repeatedReads, settled } from "./open-session";

const MONEY = `${DEMO_ROOT}money/`;
const today = new Date().toISOString().slice(0, 10);
const status = (code: number) => new Response(null, { status: code });

it("reopens the accounts in few round trips, reading nothing twice", async () => {
  const { visit } = await openSession();
  await ensureSample(visit().session);
  const { session, counted } = visit();
  let money: ReturnType<typeof useMoney> | undefined;
  function Consumer() {
    money = useMoney();
    return null;
  }
  const app = await mount(h(MoneyProvider, { session, children: h(Consumer) }));
  await act(() => settled(counted));
  expect(money).toMatchObject({ status: "ready", problems: [], budgetProblem: undefined });
  expect(money?.accounts).toHaveLength(2);
  expect(money?.budgets.length).toBeGreaterThan(0);
  expect(counted.trips.length).toBeLessThanOrEqual(4);
  expect(repeatedReads(counted.trips)).toEqual([]);
  await app.unmount();
});

it("opens a pod with no Money folder", async () => {
  const { visit } = await openSession({ seeded: false });
  expect(await readMoneySnapshot(visit().session, today)).toMatchObject({
    accounts: [],
    transactions: [],
    categories: [],
    rules: [],
    budgets: [],
    problems: [],
  });
});

it("reports the same failure and the same problems whichever answer comes first", async () => {
  const { visit, hooks } = await openSession();
  const { session } = visit();
  await ensureSample(session);
  const expected = await readMoneySnapshot(session, today);
  let delay = 40;
  const jumbled: typeof session = {
    ...session,
    fetch: async (input, init) => {
      // Each later request is answered sooner.
      delay = Math.max(0, delay - 4);
      await new Promise((resolve) => setTimeout(resolve, delay));
      return session.fetch(input, init);
    },
  };
  expect(await readMoneySnapshot(jumbled, today)).toEqual(expected);

  // A listed document that is missing, a refused one and an unreadable budget folder.
  const failing: Record<string, number> = {
    [`${MONEY}categories.ttl`]: 404,
    [`${MONEY}accounts/savings.ttl`]: 403,
    [`${MONEY}budgets/`]: 500,
  };
  hooks.intercept = (method, url) => {
    const code = method === "GET" ? failing[url] : undefined;
    return code === undefined ? undefined : status(code);
  };
  delay = 40;
  const partial = await readMoneySnapshot(jumbled, today);
  expect(partial.problems.map(({ kind, url }) => [kind, url])).toEqual([
    ["accounts", `${MONEY}accounts/savings.ttl`],
    ["categories", `${MONEY}categories.ttl`],
    ["budgets", `${MONEY}budgets/`],
  ]);
  expect(partial.budgetProblem).toMatchObject({ status: 500 });
  expect(partial.accounts).toHaveLength(1);

  // A folder that cannot be read stops the read: the first in the fixed order is the one shown.
  failing[`${MONEY}transactions/`] = 500;
  failing[`${MONEY}accounts/`] = 403;
  delay = 40;
  await expect(readMoneySnapshot(jumbled, today)).rejects.toMatchObject({ status: 403 });
  failing[MONEY] = 401;
  delay = 40;
  await expect(readMoneySnapshot(jumbled, today)).rejects.toMatchObject({ status: 401 });
});
