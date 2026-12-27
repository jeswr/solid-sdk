// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { useId } from "react";
import styles from "./share.module.css";
import type { ShareRole } from "./types";

/** What the people being added may do, one press each beside the button that shares. */
export function RoleChoice({
  label,
  value,
  roles,
  onChange,
  onEnter,
}: {
  label: string;
  value: ShareRole;
  roles: readonly ShareRole[];
  onChange: (role: ShareRole) => void;
  /** Enter on the chosen role, which does what the button that shares does. */
  onEnter?: (pressedAt: number) => void;
}) {
  const t = useT();
  const id = useId();
  return (
    <div className={styles.roles} role="radiogroup" aria-label={label}>
      <p aria-hidden="true">{label}</p>
      {roles.map((role) => (
        <label key={role} className={styles.role}>
          <input
            type="radio"
            name={id}
            value={role}
            checked={role === value}
            onChange={() => onChange(role)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || !onEnter) return;
              event.preventDefault();
              // A held Enter is one press, as it is on the button.
              if (!event.repeat) onEnter(event.timeStamp);
            }}
            aria-label={t(`sharing.${role}`)}
            aria-describedby={`${id}-${role}`}
          />
          {t(`sharing.${role}`)}
          <span id={`${id}-${role}`}>{t(`sharing.${role}Help`)}</span>
        </label>
      ))}
    </div>
  );
}
