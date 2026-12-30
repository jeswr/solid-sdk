// AUTHORED-BY GPT-6.3 Astra
/** Only what the person typed, in this tab. The account and address include
 * the assignment. Older turns stay available for comparison or copying. */
export type TypedFields = Record<string, string>;
export function hostingDrafts(webId: string, address: string) {
  const prefix = `events:form:${webId}\0hosting\0${address}\0`;
  function read() {
    const kept: { turn: string; fields: TypedFields }[] = [];
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (!key?.startsWith(prefix)) continue;
        try {
          const fields = JSON.parse(sessionStorage.getItem(key) as string);
          if (
            fields &&
            typeof fields === "object" &&
            !Array.isArray(fields) &&
            Object.values(fields).every((v) => typeof v === "string")
          )
            kept.push({ turn: key.slice(prefix.length), fields });
        } catch {
          /* One unreadable draft cannot hide the rest. */
        }
      }
    } catch {
      /* Web storage may be disabled. */
    }
    return kept;
  }
  function write(turn: string, fields: TypedFields | undefined) {
    try {
      if (fields) sessionStorage.setItem(prefix + turn, JSON.stringify(fields));
      else sessionStorage.removeItem(prefix + turn);
      return true;
    } catch {
      return false;
    }
  }
  return { read, write };
}
