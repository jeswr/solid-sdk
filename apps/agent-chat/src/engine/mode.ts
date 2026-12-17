// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
export type AppMode = "standard" | "demo" | "test-real";

export function sessionMode({ mode, demoMode }: { mode?: AppMode; demoMode?: boolean }): AppMode {
  if (import.meta.env.MODE === "real" && mode === "test-real") return mode;
  if (mode === "demo" || (mode === undefined && demoMode)) return "demo";
  return "standard";
}
