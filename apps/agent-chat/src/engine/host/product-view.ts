// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
export function selectVariant(variants: readonly string[], variant?: string): string {
  const selected = variant ?? variants[0];
  if (!selected || !variants.includes(selected)) throw new Error("invalid variant");
  return selected;
}
