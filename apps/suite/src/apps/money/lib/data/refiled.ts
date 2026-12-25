// AUTHORED-BY Claude Opus 5.6
/** Which payments, and which parts of split ones, a merge files under another category. */
import { addAmounts, type MoneyDocument, type MoneyNode } from "@jeswr/solid-money";

/** A split payment's parts of one amount: nothing else tells its parts apart. */
interface MovedParts {
  readonly amount: string;
  /** How many moved to the other category. */
  readonly moved: number;
  /** How many of that amount were under the other category already. */
  readonly own: number;
}
export interface MovedTransaction {
  readonly id: string;
  /** Whether the payment itself moved, not only parts of it. */
  readonly whole: boolean;
  readonly parts: readonly MovedParts[];
}

function amountOf(node: MoneyNode): string {
  try {
    return addAmounts(node.amount ?? "", "0");
  } catch {
    // It moves like the others, though its amount can't be read.
    return "";
  }
}
const isUnder = (document: MoneyDocument, of: string | MoneyNode, category: string) =>
  document.linkIris(of, "category").includes(category);
const partsUnder = (document: MoneyDocument, id: string, category: string) =>
  document
    .partNodes(id)
    .filter((node) => isUnder(document, node, category))
    .map((node) => ({ node, amount: amountOf(node) }));

/** What filing `id` from one category under another is about to move, for `putBack`. */
export function aboutToMove(
  document: MoneyDocument,
  id: string,
  from: string,
  into: string | undefined,
): MovedTransaction {
  const going = partsUnder(document, id, from).map(({ amount }) => amount);
  const own = into === undefined ? [] : partsUnder(document, id, into);
  return {
    id,
    whole: isUnder(document, id, from),
    parts: [...new Set(going)].map((amount) => ({
      amount,
      moved: going.filter((other) => other === amount).length,
      own: own.filter((part) => part.amount === amount).length,
    })),
  };
}

/**
 * Files what moved under its own category again, as far as it is still under `into`: a payment or
 * part that was filed elsewhere since stays there, and so does one whose amount was changed. Does
 * nothing for what is back already. `changed` says whether the document has to be saved, and
 * `stays` whether some of it isn't back.
 */
export function putBack(
  document: MoneyDocument,
  { id, whole, parts }: MovedTransaction,
  category: string,
  into: string,
): { changed: boolean; stays: boolean } {
  // Deleted since: there is nothing to file.
  if (!document.node(id).types.size) return { changed: false, stays: false };
  let changed = false;
  let stays = false;
  if (whole && !isUnder(document, id, category)) {
    if (isUnder(document, id, into)) {
      document.node(id).category = category;
      changed = true;
    } else stays = true;
  }
  const now = partsUnder(document, id, into);
  const back = partsUnder(document, id, category);
  for (const { amount, moved, own } of parts) {
    const here = now.filter((part) => part.amount === amount);
    const missing = moved - back.filter((part) => part.amount === amount).length;
    // The ones that were always there are not taken along.
    const going = here.slice(0, Math.max(0, Math.min(missing, here.length - own)));
    for (const { node } of going) node.category = category;
    changed ||= going.length > 0;
    stays ||= going.length < missing;
  }
  return { changed, stays };
}
