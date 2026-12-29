// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { type ReactElement, useId, useLayoutEffect, useRef } from "react";
import { FileTypeIcon } from "../components/atoms/file-type-icon.js";
import { presenceInitials } from "../components/atoms/presence-avatars.js";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { Textarea } from "../components/ui/textarea.js";
import { PanelContent, PanelDialog, type PanelOverlayProps } from "../panels/shared.js";
import { safeHref } from "../sign-in/model.js";
import { DurationChips, type DurationChipsProps } from "./duration-chips.js";
import type { SharingGeneralAccess } from "./grant-policy.js";
import { PeoplePicker, type PeoplePickerProps } from "./people-picker.js";
import { CheckField } from "./primitives.js";
import {
  type DisabledReason,
  RoleSelect,
  type RoleSelectProps,
  type SharingRole,
} from "./role-select.js";

interface TextField {
  value: string;
  onChange: (value: string) => void;
}

export interface ShareInvitation {
  picker: PeoplePickerProps;
  role: RoleSelectProps;
  duration?: DurationChipsProps;
  notify?: { checked: boolean; onChange: (checked: boolean) => void; message?: TextField };
  purpose?: TextField;
  disabledReason?: string;
  /** Submit the current host-owned draft. */
  onSubmit: () => void;
}

export interface ShareAccessRow {
  id: string;
  name: string;
  role: SharingRole | "owner";
  expires?: string;
  inheritedFrom?: { name: string; href?: string };
  /** Omit for a noneditable grant. Owners and inherited grants are always static. */
  editor?: Omit<RoleSelectProps, "label" | "value">;
  duration?: DurationChipsProps;
}

type Audience = SharingGeneralAccess["mode"];
type AudienceRole = NonNullable<SharingGeneralAccess["role"]>;
export interface ShareAudience {
  value: SharingGeneralAccess;
  modes: readonly ({ mode: Audience } & DisabledReason)[];
  onModeChange: (mode: Audience) => void;
  roles: readonly AudienceRole[];
  roleOptions?: RoleSelectProps["options"];
  onRoleChange?: (role: AudienceRole) => void;
}

export interface ShareDialogProps extends PanelOverlayProps {
  trigger?: ReactElement;
  name: string;
  contentType?: string;
  /** Host-computed visibility summary, including public access when applicable. */
  summary: string;
  people: readonly ShareAccessRow[];
  invitation?: ShareInvitation;
  general?: ShareAudience;
  saving?: boolean;
  onCopyLink: () => void;
}

function Invite({ draft, saving }: { draft: ShareInvitation; saving: boolean }) {
  const t = useT();
  const id = useId();
  const { picker, role, duration, notify, purpose, disabledReason, onSubmit } = draft;
  return (
    <section className="su-stack" aria-label={t("sharing.addPeople")}>
      <PeoplePicker {...picker} />
      <RoleSelect {...role} disabled={saving || !!role.disabled} />
      {duration && <DurationChips {...duration} />}
      {purpose && (
        <label htmlFor={`${id}-purpose`}>
          {t("sharing.purpose")}
          <Input
            id={`${id}-purpose`}
            value={purpose.value}
            onChange={(e) => purpose.onChange(e.target.value)}
          />
        </label>
      )}
      {notify && (
        <CheckField checked={notify.checked} onChange={notify.onChange}>
          {t("sharing.notify")}
        </CheckField>
      )}
      {notify?.checked && notify.message && (
        <label htmlFor={`${id}-message`}>
          {t("sharing.message")}
          <Textarea
            id={`${id}-message`}
            value={notify.message.value}
            onChange={(e) => notify.message?.onChange(e.target.value)}
          />
        </label>
      )}
      {disabledReason && <p className="suite-panel-meta">{disabledReason}</p>}
      <Button disabled={!!disabledReason || !picker.value.length} onClick={onSubmit}>
        {notify?.checked ? t("sharing.send") : t("sharing.add")}
      </Button>
    </section>
  );
}

interface AccessControls {
  readOnly: boolean;
  saving: boolean;
}

function AccessRow({ person, readOnly, saving }: AccessControls & { person: ShareAccessRow }) {
  const t = useT();
  const { id, name, role, expires, inheritedFrom, editor, duration } = person;
  const editable = !readOnly && !inheritedFrom && role !== "owner";
  const parent = safeHref(inheritedFrom?.href, true);
  const inherited = inheritedFrom && t("sharing.inherited", { parent: inheritedFrom.name });
  return (
    <li className="suite-panel-card">
      <div className="suite-panel-actions">
        <span className="su-avatar" aria-hidden="true">
          {presenceInitials(name)}
        </span>
        <strong>
          <bdi>{name}</bdi>
        </strong>
        {expires && <span className="suite-panel-tag">{expires}</span>}
      </div>
      <span className="suite-panel-meta">
        {t("account.id")} <bdi>{id}</bdi>
      </span>
      {parent ? (
        <a href={parent} rel="noopener noreferrer">
          {inherited}
        </a>
      ) : (
        inherited
      )}
      {editable && editor ? (
        <RoleSelect
          {...editor}
          disabled={saving || !!editor.disabled}
          value={role}
          label={t("sharing.roleFor", { name })}
        />
      ) : (
        <span>{t(`sharing.${role}`)}</span>
      )}
      {editable && duration && <DurationChips {...duration} />}
    </li>
  );
}

function General({ general, readOnly, saving }: AccessControls & { general: ShareAudience }) {
  const t = useT();
  const {
    modes,
    value: { mode, role },
    roles,
    roleOptions,
    onModeChange,
    onRoleChange,
  } = general;
  const label = t("sharing.general");
  return (
    <section className="su-stack" aria-label={label}>
      <label>
        {label}
        <select
          className="su-input"
          value={mode}
          disabled={readOnly}
          onChange={(event) => {
            const option = modes.find((o) => o.mode === event.target.value);
            if (option && !option.disabled) onModeChange(option.mode);
          }}
        >
          {modes.map((o) => (
            <option key={o.mode} value={o.mode} disabled={o.disabled} title={o.reason}>
              {t(`sharing.${o.mode}`)}
              {o.disabled && ` · ${o.reason}`}
            </option>
          ))}
        </select>
      </label>
      {mode !== "restricted" &&
        role &&
        (readOnly || !onRoleChange ? (
          <span>{t(`sharing.${role}`)}</span>
        ) : (
          <RoleSelect
            disabled={saving}
            label={t("sharing.roleFor", { name: label })}
            value={role}
            roles={roles}
            options={roleOptions ?? {}}
            onChange={(next) => {
              if (next !== "manager") onRoleChange(next);
            }}
          />
        ))}
    </section>
  );
}

export function ShareDialog(props: ShareDialogProps) {
  const t = useT();
  const {
    name,
    people,
    summary,
    contentType,
    invitation,
    general,
    readOnly,
    saving = false,
    onCopyLink,
  } = props;
  const lastControl = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    // Browsers can blur a focused control when its fieldset becomes inert. Don't
    // take focus back if the user moved to Copy link or Done during the save.
    const control = lastControl.current;
    if (saving || !props.open || !control?.isConnected) return;
    const { activeElement, body } = control.ownerDocument;
    if (activeElement === body || activeElement === control.closest('[role="dialog"]'))
      control.focus();
  }, [saving, props.open]);
  const ordered = [...people].sort(
    (a, b) => Number(b.role === "owner") - Number(a.role === "owner"),
  );
  return (
    <PanelDialog
      panel={props}
      trigger={props.trigger}
      className="suite-share"
      title={t("sharing.title", { name })}
      description={!props.state || props.state.status === "ready" ? summary : undefined}
      icon={<FileTypeIcon name={name} contentType={contentType ?? ""} decorative />}
    >
      <PanelContent panel={props}>
        {saving && <p role="status">{t("navigation.saving")}</p>}
        <fieldset
          className="su-fieldset su-stack"
          disabled={saving}
          inert={saving}
          onFocusCapture={(event) => {
            if (event.currentTarget.contains(event.target)) lastControl.current = event.target;
          }}
        >
          {!readOnly && invitation && <Invite draft={invitation} saving={saving} />}
          <section aria-label={t("sharing.people")}>
            <h3>{t("sharing.people")}</h3>
            {people.length === 0 ? (
              <p role="status">{t("sharing.noPeople")}</p>
            ) : (
              <ul className="suite-panel-list">
                {ordered.map((person) => (
                  <AccessRow
                    key={person.id}
                    person={person}
                    readOnly={!!readOnly}
                    saving={saving}
                  />
                ))}
              </ul>
            )}
          </section>
          {general && <General general={general} readOnly={!!readOnly} saving={saving} />}
        </fieldset>
      </PanelContent>
      <div className="suite-panel-actions">
        <Button variant="outline" onClick={onCopyLink}>
          {t("common.copyLink")}
        </Button>
        <Button onClick={() => props.onOpenChange(false)}>{t("common.done")}</Button>
      </div>
    </PanelDialog>
  );
}
