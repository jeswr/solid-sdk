// AUTHORED-BY Claude Opus 5.6
"use client";
/** A choice of exactly one, where the chosen one is plain to see. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string; name?: string }[];
  value: NoInfer<T>;
  onChange: (value: NoInfer<T>) => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset brings its own layout and a visible legend.
    <div className="mus-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === value}
          aria-label={option.name}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
