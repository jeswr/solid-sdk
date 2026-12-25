// AUTHORED-BY GPT-6.3 Astra
/** Both the session and the storage client may report that access was refused. */
export const turnedAway = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  (("code" in error && (error.code === "unauthenticated" || error.code === "forbidden")) ||
    ("status" in error && (error.status === 401 || error.status === 403)));
