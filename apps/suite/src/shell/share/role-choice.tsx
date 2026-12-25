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
}: {
  label: string;
  value: ShareRole;
  roles: readonly ShareRole[];
  onChange: (role: ShareRole) => void;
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
