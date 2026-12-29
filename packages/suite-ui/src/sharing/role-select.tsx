// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { en } from "@jeswr/suite-i18n";
import { useT } from "@jeswr/suite-i18n/react";

import { Check, ChevronDown } from "lucide-react";
import { Select } from "radix-ui";
import { useId, useState } from "react";
import { useBackLayerRoot } from "../lib/back-layer.js";
import { InertOutside } from "../lib/inert-outside.js";
import { screenEdges } from "../lib/screen-edges.js";

export type SharingRole = "viewer" | "commenter" | "editor" | "manager";
export const sharingRoles = [
  { value: "viewer", label: en.sharing.viewer, description: en.sharing.viewerHelp },
  { value: "commenter", label: en.sharing.commenter, description: en.sharing.commenterHelp },
  { value: "editor", label: en.sharing.editor, description: en.sharing.editorHelp },
  { value: "manager", label: en.sharing.manager, description: en.sharing.managerHelp },
] as const;
export type DisabledReason =
  | { disabled: true; reason: string }
  | { disabled?: false; reason?: never };

export interface RoleSelectProps {
  value: SharingRole;
  onChange: (role: SharingRole) => void;
  options?: Partial<Record<SharingRole, DisabledReason>>;
  roles?: readonly SharingRole[];
  disabled?: boolean;
  label?: string;
  onRemove?: () => void;
}

export function RoleSelect({
  value,
  onChange,
  options = {},
  roles,
  disabled = false,
  label,
  onRemove,
}: RoleSelectProps) {
  const t = useT();
  const id = useId();
  // The menu is portalled outside any disabled fieldset. Close it on disable
  // without replacing the trigger or reopening when the save completes.
  const [open, setOpen] = useState(false);
  if (disabled && open) setOpen(false);
  const layer = useBackLayerRoot({ open, onOpenChange: setOpen });
  return (
    <div className="su-stack">
      <label className="su-label" htmlFor={id}>
        {label ?? t("sharing.role")}
      </label>
      <Select.Root
        {...layer}
        disabled={disabled}
        value={value}
        onValueChange={(next) =>
          next === "remove-access" ? onRemove?.() : onChange(next as SharingRole)
        }
      >
        <Select.Trigger className="su-input su-role-trigger" id={id}>
          <Select.Value>{t(`sharing.${value}`)}</Select.Value>
          <Select.Icon>
            <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content
            className="su-role-menu"
            position="popper"
            sideOffset={4}
            collisionPadding={screenEdges()}
          >
            <InertOutside />
            <Select.Viewport>
              {sharingRoles
                .filter(({ value }) => !roles || roles.includes(value))
                .map(({ value: role }) => {
                  const option = options[role];
                  return (
                    <Select.Item
                      className="su-role-option"
                      value={role}
                      key={role}
                      disabled={option?.disabled ?? false}
                      title={option?.disabled ? option.reason : undefined}
                      aria-label={t(`sharing.${role}`)}
                      aria-describedby={`${id}-${role}-description`}
                    >
                      <Select.ItemText>{t(`sharing.${role}`)}</Select.ItemText>
                      <span className="su-muted" id={`${id}-${role}-description`}>
                        {t(`sharing.${role}Help`)}
                        {option?.disabled && <> · {option.reason}</>}
                      </span>
                      <Select.ItemIndicator className="su-role-indicator">
                        <Check size={16} strokeWidth={1.75} aria-hidden="true" />
                      </Select.ItemIndicator>
                    </Select.Item>
                  );
                })}
              {onRemove && (
                <Select.Item className="su-role-option su-error" value="remove-access">
                  <Select.ItemText>{t("sharing.remove")}</Select.ItemText>
                </Select.Item>
              )}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
