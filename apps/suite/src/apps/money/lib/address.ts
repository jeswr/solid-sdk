// AUTHORED-BY Claude Opus 5.6
import { encodeRef } from "@/lib/refs";

const LIST = "/money/transactions";
/** Asks for one transaction's sheet; it leaves the address once that is open. */
export const OPEN_PARAM = "open";
const listHref = (params: Record<string, string>) => `${LIST}?${new URLSearchParams(params)}`;

export const accountHref = (id: string) => `/money/a/${encodeRef(id)}`;
/** What is filed under a category, or under one below it. */
export const categoryHref = (id: string) => listHref({ category: id });
/** What was paid to somebody, or came from them. */
export const payeeHref = (name: string) => listHref({ q: name });
/** One transaction, open over the others that `query` finds. */
export const transactionHref = (id: string, query: string) =>
  listHref({ q: query, [OPEN_PARAM]: encodeRef(id) });
