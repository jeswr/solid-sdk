// AUTHORED-BY GPT-6.3 Astra
/** Answers that say nothing about the request, only that it can't be dealt with now. */
export const PASSING = new Set([408, 425, 429, 500, 502, 503, 504]);
export const isRefusal = (error: unknown) => {
  const status = (error as { status?: unknown } | undefined)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && !PASSING.has(status);
};
