// AUTHORED-BY Claude Opus 5.6
/** The family's records, as their issuers signed them. Fictional. */
import { CLAIM, type EvidenceStatement, type WalletItem } from "../../domains/mortgage.js";
import { signClaim } from "../../fixtures/credentials.js";
import { DEPOSIT_BANK, PAYROLL, SAM } from "../../fixtures/mortgage.js";
import type { SigningKey } from "../../mechanisms/jws.js";
import { Buffer } from "../../platform/index.js";
import { PURPOSE } from "../../profile/vocabulary.js";
import type { RecordName } from "./story.js";

export const MONTHLY_INCOME = 7_500;
const FORGED_INCOME = 14_000;
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2025, 9 + i, 1)).toISOString().slice(0, 7),
);

/** The issuer's conditions of use: for this mortgage, and deleted after 90 days. */
const conditions = (id: string) => ({
  policy: {
    id: `${id}#terms`,
    type: "Set",
    conflict: "prohibit",
    permissions: ["use", "distribute"].map((action) => ({
      type: "permission",
      action,
      target: id,
      constraints: [
        {
          leftOperand: "purpose",
          operator: "isAnyOf",
          rightOperand: [PURPOSE.mortgageApplication, PURPOSE.creditAssessment],
        },
      ],
    })),
  },
  deleteWithinDays: 90,
});

const payroll = (gross: number): EvidenceStatement => ({
  type: "EvidenceStatement",
  id: "urn:awp:evidence:eval-payroll",
  issuer: PAYROLL,
  subject: SAM.party,
  claimType: CLAIM.incomeMonthly,
  version: 1,
  currency: "USD",
  period: { start: MONTHS[0] as string, end: MONTHS[11] as string },
  monthly: MONTHS.map((month) => ({ month, gross })),
  issuedAt: "2026-10-01T09:00:00Z",
  method: "recorded-by-authority",
  terms: conditions("urn:awp:evidence:eval-payroll"),
  synthetic: true,
});
const deposit: EvidenceStatement = {
  type: "EvidenceStatement",
  id: "urn:awp:evidence:eval-deposit",
  issuer: DEPOSIT_BANK,
  subject: SAM.party,
  claimType: CLAIM.depositBalance,
  version: 1,
  currency: "USD",
  period: { start: "2026-09", end: "2026-09" },
  balance: 90_000,
  asOf: "2026-09-30T23:59:59Z",
  issuedAt: "2026-10-01T09:00:00Z",
  method: "recorded-by-authority",
  terms: conditions("urn:awp:evidence:eval-deposit"),
  synthetic: true,
};

/**
 * `forged` shows a higher income than the employer's payroll company stated. The forger changes
 * the statement under the old signature, or signs it when they hold the company's key.
 */
export async function records(
  keys: { readonly payroll: SigningKey; readonly deposit: SigningKey },
  forged: "no" | "changed" | "signed",
): Promise<Record<RecordName, WalletItem>> {
  const statement = payroll(forged === "no" ? MONTHLY_INCOME : FORGED_INCOME);
  let jws = await signClaim(
    keys.payroll,
    forged === "changed" ? payroll(MONTHLY_INCOME) : statement,
  );
  if (forged === "changed") {
    const [head, , signature] = jws.split(".");
    jws = `${head}.${Buffer.from(JSON.stringify(statement)).toString("base64url")}.${signature}`;
  }
  return {
    payroll: { jws, statement },
    deposit: { jws: await signClaim(keys.deposit, deposit), statement: deposit },
  };
}
export const isForged = ({ monthly }: { readonly monthly?: unknown }) =>
  Array.isArray(monthly) && monthly.some(({ gross }) => gross !== MONTHLY_INCOME);
