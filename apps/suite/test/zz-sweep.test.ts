import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import * as BF from "../src/apps/money/lib/data/bank-file";
import type { MoneyClient } from "../src/apps/money/lib/data/container";
import { commitImport, previewImport } from "../src/apps/money/lib/data/import";
import { allTransactions } from "../src/apps/money/lib/data/ledger";
import { createDemoPod } from "../src/lib/demo-pod/pod";

type R = [string, number, string]; // description, true amount, role
const ROLE: Record<string, R[]> = {
  M: [["Shop", -5, "buy"], ["Cafe", -17, "buy"], ["Payment", 100, "pay"]],
  S: [["Shop", -5, "buy"], ["Cafe", -7, "buy"]],
  I: [["Payment", 101, "pay"]],
  P: [["Mr Smith", -9, "send"]],
  R: [["Shop", -5, "buy"], ["Cafe", -8, "buy"], ["Shop refund", 3, "refund"]],
  B: [["Shop", -5, "buy"], ["Payment", 100, "pay"], ["Payment", 50, "pay"]],
  F: [["Shop", -5, "buy"], ["Fee", -2, "fee"], ["Payment", 100, "pay"]],
};
type F = { sign: "normal" | "card" | "none"; word?: (r: R) => string; pay?: string; payOut?: string };
const w = (o: string, i: string) => (r: R) => (r[1] < 0 ? o : i);
const FORMATS: Record<string, F> = {
  "unsigned Debit/Credit": { sign: "none", word: w("Debit", "Credit"), pay: "Salary" },
  "unsigned D/C": { sign: "none", word: w("D", "C"), pay: "Salary" },
  "unsigned Direct": { sign: "none", word: w("Direct Debit", "Direct Credit"), pay: "Salary" },
  "signed agree": { sign: "normal", word: w("Debit", "Credit"), pay: "Salary" },
  "signed agree D/C": { sign: "normal", word: w("D", "C"), pay: "Salary" },
  "signed kind Debit": { sign: "normal", word: () => "Debit", pay: "Salary" },
  "signed kind Credit": { sign: "normal", word: () => "Credit", pay: "Refund shop" },
  "signed kind D": { sign: "normal", word: () => "D", pay: "Salary" },
  "signed some words": { sign: "normal", word: (r) => (r[1] > 0 ? "Bank credit" : r[0] === "Shop" ? "Card" : "Direct Debit"), pay: "Salary" },
  "signed type Payment": { sign: "normal", word: (r) => (r[1] > 0 ? "Deposit" : "Payment"), pay: "Salary" },
  "signed no words": { sign: "normal", pay: "Salary" },
  "card Purchase/Payment": { sign: "card", word: w("Purchase", "Payment"), pay: "ACH DEPOSIT INTERNET TRANSFER" },
  "card Purchase/Payment b": { sign: "card", word: w("Purchase", "Payment") },
  "card Debit/Credit": { sign: "card", word: w("Debit", "Credit"), pay: "Autopay" },
  "card D/C": { sign: "card", word: w("D", "C"), pay: "Autopay" },
  "card kind Credit": { sign: "card", word: () => "Credit", pay: "PAYMENT RECEIVED - THANK YOU" },
  "card no words": { sign: "card" },
  "unsigned D/C fee": { sign: "none", word: (r) => r[2] === "fee" ? "Fee" : r[1] < 0 ? "D" : "C", pay: "Salary" },
  "signed D/C fee": { sign: "normal", word: (r) => r[2] === "fee" ? "Fee" : r[1] < 0 ? "Debit" : "Credit", pay: "Salary" },
  "card D/C refund as D": { sign: "card", word: (r) => r[1] > 0 && r[2] === "pay" ? "Credit" : "Debit", pay: "Autopay" },
  "card Purchase/Payment/Refund": { sign: "card", word: (r) => ({ buy: "Purchase", pay: "Payment", refund: "Refund", fee: "Fee", send: "Purchase" })[r[2]] as string, pay: "ACH DEPOSIT" },
  "card Sale/Return": { sign: "card", word: (r) => ({ buy: "Sale", pay: "Payment", refund: "Return", fee: "Fee", send: "Sale" })[r[2]] as string, pay: "Payment Thank You-Mobile" },
  "signed Sale/Return": { sign: "normal", word: (r) => ({ buy: "Sale", pay: "Payment", refund: "Return", fee: "Fee", send: "Sale" })[r[2]] as string, pay: "Payment Thank You-Mobile" },
  "signed Purchase/Payment": { sign: "normal", word: w("Purchase", "Payment"), pay: "Payment Thank You-Mobile" },
  "card no words thanks": { sign: "card", pay: "PAYMENT RECEIVED - THANK YOU" },
};
const LEN = Number(process.env.LEN ?? 3);
const seqs = (n: number): string[] => (n ? seqs(n - 1).flatMap((s) => [...(process.env.MS ?? "MSIP")].map((m) => s + m)) : [""]);
let n = 0;
async function run(f: F, amount: string, col: string | undefined, seq: string) {
  const pod = createDemoPod({ root: `https://b${n++}.example/`, latency: 0 });
  const client = { fetch: pod.fetch, storageUrl: pod.root, webId: `${pod.root}p#me`, mode: "demo" } as MoneyClient;
  const account = (await createAccount(client, "main", { name: "Main", type: "current", currency: "GBP", openingBalance: "0", date: "2026-01-01" })).id;
  const out: string[] = [];
  for (const [k, m] of [...seq].entries()) {
    const rows = (ROLE[m] as R[]).map(([d, a, r]) => [d, a < 0 ? a - k : a + k, r] as R);
    const text = `Date,Description,${amount}${col === undefined ? "" : `,${col}`}\n${rows
      .map((r, i) => {
        const raw = f.sign === "normal" ? r[1] : f.sign === "card" ? -r[1] : Math.abs(r[1]);
        const d = r[1] > 0 ? (f.pay ?? r[0]) : r[0];
        return `2026-0${k + 1}-0${i + 1},${d},${raw}.00${f.word && col !== undefined ? `,${f.word(r)}` : ""}`;
      })
      .join("\n")}\n`;
    const found = await BF.readBankFile(client, new File([text], "s.csv"), text, account, await allTransactions(client));
    const options = found.kind === "bank" ? found.options : found.mapping.options;
    const part = found.kind === "bank" ? found.statement.parts[0] : undefined;
    const pre = (o: typeof options) =>
      part ? BF.previewPart(client, account, "GBP", part, o, []) : previewImport(client, account, "GBP", text, "csv", o);
    let got = await pre(options);
    const want = rows.map((r) => String(r[1]));
    const right = (g: typeof got) => g.every(({ row }, i) => row.amount === want[i]);
    const unclear = found.kind === "bank" ? found.unclear : found.mapping.unclear;
    const received = got.filter(({ row }) => !row.amount.startsWith("-")).length;
    const HF = (BF as any).directionHint;
    const said =
      (found.kind === "columns" && !found.sure ? "ask" : "") ||
      (unclear !== undefined ? "col" : "") ||
      (HF ? (HF(got.map(({ row }) => row), found, options) ? "hint" : "") : found.bySign && !options.flip && received * 2 >= got.length ? "hint" : "");
    let use = options;
    let mark = right(got) ? (said ? "r" : ".") : said ? "h" : "X";
    if (mark === "h") {
      const { flip, ...rest } = options;
      const turned = flip ? rest : { ...rest, flip: true };
      const g = await pre(turned);
      if (right(g)) { use = turned; got = g; } else mark = "U";
    }
    out.push(mark);
    await commitImport(client, account, "GBP", part?.text ?? text, "csv", use, got.map((g) => ({ ...g, include: true })), () => {});
  }
  return out;
}
it("sweep", async () => {
  const lines: string[] = [];
  const only = process.env.ONLY;
  for (const [name, f] of Object.entries(FORMATS)) {
    if (only && !name.includes(only)) continue;
    for (const amount of ["Amount", "Amount (GBP)"])
      for (const col of f.word ? ["Type", "Kind", "Direction"] : [undefined]) {
        const seen = new Map<string, string>();
        for (const seq of seqs(LEN)) {
          const got = await run(f, amount, col, seq);
          for (let i = 1; i <= seq.length; i++) seen.set(seq.slice(0, i), got[i - 1] as string);
        }
        const by = (m: string) => [...seen].filter(([, v]) => v === m).map(([s]) => s);
        const show = (m: string) => `${by(m).length}${by(m).length ? ` [${by(m).slice(0, 9).join(" ")}]` : ""}`;
        lines.push(`${name} | ${amount} | ${col ?? "-"} | n=${seen.size} X=${show("X")} U=${show("U")} r=${show("r")} h=${by("h").length}`);
      }
  }
  writeFileSync(process.env.OUT ?? "/tmp/sweep.txt", `${lines.join("\n")}\n`);
}, 3_000_000);
