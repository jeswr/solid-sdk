// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { MoneyStore } from "../../src/store";
import { readLedger } from "../../src/ui/ledger";
import { moneyDocuments } from "../tests/e2e/seed";

it("discovers the synthetic account and reads its transactions through the host data layer", async () => {
  const podRoot = "https://fixture.example/owner/";
  const { ledger, documents } = await moneyDocuments(podRoot);
  const fetch: typeof globalThis.fetch = async (url) => {
    const body = documents[String(url)];
    return new Response(body, {
      status: body ? 200 : 404,
      headers: { "content-type": "text/turtle" },
    });
  };
  const store = new MoneyStore({ podRoot, fetch });
  expect(await store.discover(MoneyStore.primaryClass)).toEqual([{ instance: ledger }]);
  const rows = await readLedger(ledger, { fetch });
  expect(rows.accounts).toMatchObject([{ id: `${ledger}#current`, label: "Everyday Current" }]);
  expect(rows.transactions).toHaveLength(12);
  expect(rows.transactions).toContainEqual(
    expect.objectContaining({
      postingTime: new Date("2026-01-12T10:00:00Z"),
      amount: 18,
      currency: "GBP",
    }),
  );
});
