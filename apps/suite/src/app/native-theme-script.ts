// AUTHORED-BY Claude Opus 5.5

/**
 * On native, the startup gate renders the whole app on the client only, so next-themes' bootstrap
 * script is never in the exported HTML and its hash cannot be in the hash-locked CSP. React would
 * insert it at runtime, which the CSP refuses (a script-src violation on every launch). As an
 * inert data block it never runs; next-themes applies the theme from its effects instead.
 */
export function themeScriptProps(target: string | undefined): { type?: string } {
  return target === "native" ? { type: "text/plain" } : {};
}

export const nativeThemeScript = themeScriptProps(process.env.NEXT_PUBLIC_SUITE_TARGET);
