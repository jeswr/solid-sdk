// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { presenceColour, presenceInitials } from "../components/atoms/presence-avatars.js";
import { Avatar, AvatarFallback, AvatarImage } from "../components/ui/avatar.js";
import { Button } from "../components/ui/button.js";
import { type PanelOverlayProps, PanelPopover, usePanelRows, withVisibleLabel } from "./shared.js";

export interface SwitcherAccount {
  id: string;
  name: string;
  host?: string;
  image?: string;
}

export interface AccountSwitcherProps extends PanelOverlayProps {
  accounts: readonly SwitcherAccount[];
  currentId?: string;
  onSwitch: (id: string) => void;
  onAdd?: () => void;
  onRemove?: (id: string) => void;
  onSignOut?: (id: string) => void;
  onSignOutAll?: () => void;
  onCopyId?: (id: string) => void;
  /** Host links for account settings, help and feedback. */
  footer?: ReactNode;
}

function AccountAvatar({
  account,
  decorative = true,
}: {
  account: SwitcherAccount;
  decorative?: boolean;
}) {
  return (
    <Avatar
      aria-hidden={decorative || undefined}
      className="suite-panel-avatar"
      style={{ outlineColor: presenceColour(account.id) }}
    >
      {account.image && <AvatarImage src={account.image} alt="" />}
      <AvatarFallback>{presenceInitials(account.name)}</AvatarFallback>
    </Avatar>
  );
}

export function AccountSwitcher(props: AccountSwitcherProps) {
  const t = useT();
  const {
    currentId,
    accounts,
    onSwitch,
    onAdd,
    onCopyId,
    onRemove,
    onSignOut,
    onSignOutAll,
    readOnly,
  } = props;
  const current =
    (!props.state || props.state.status === "ready") &&
    accounts.find((account) => account.id === currentId);
  const others = accounts.filter((account) => account.id !== currentId);
  const row = usePanelRows(others.map((account) => account.id));
  const triggerLabel = current
    ? withVisibleLabel(t("account.trigger", { name: current.name }), presenceInitials(current.name))
    : t("account.menu");
  return (
    <PanelPopover
      panel={props}
      title={t("account.menu")}
      className="suite-account"
      trigger={
        <Button variant="ghost" aria-label={triggerLabel}>
          {current ? <AccountAvatar account={current} /> : <UserRound aria-hidden="true" />}
        </Button>
      }
    >
      {current && (
        <div className="suite-panel-card">
          <div className="suite-panel-actions">
            <AccountAvatar account={current} />
            <strong>
              <bdi>{current.name}</bdi>
            </strong>
          </div>
          <div className="suite-panel-meta">
            {t("account.id")} <bdi>{current.id}</bdi>
          </div>
          {current.host && <span>{t("account.storedAt", { host: current.host })}</span>}
          {onCopyId && (
            <Button variant="outline" onClick={() => onCopyId(current.id)}>
              {t("account.copyId")}
            </Button>
          )}
        </div>
      )}
      {accounts.length === 0 && <p role="status">{t("account.empty")}</p>}
      {others.length > 0 && (
        <ul className="suite-panel-list" aria-label={t("account.switch")}>
          {others.map((account) => (
            <li className="suite-panel-actions" key={account.id}>
              <button
                type="button"
                {...row(account.id)}
                disabled={!!readOnly}
                aria-description={t("account.switchTo", { name: account.name })}
                onClick={() => onSwitch(account.id)}
              >
                <AccountAvatar account={account} decorative={false} /> <bdi>{account.name}</bdi>
                {account.host && (
                  <>
                    {" "}
                    <small>{t("account.storedAt", { host: account.host })}</small>
                  </>
                )}
              </button>
              {onRemove && !readOnly && (
                <Button variant="outline" size="sm" onClick={() => onRemove(account.id)}>
                  {t("common.remove", { name: account.name })}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <div className="suite-panel-actions">
          {onAdd && (
            <Button variant="outline" onClick={onAdd}>
              {t("account.add")}
            </Button>
          )}
          {current && onSignOut && (
            <Button variant="outline" onClick={() => onSignOut(current.id)}>
              {t("account.signOut")}
            </Button>
          )}
          {accounts.length > 0 && onSignOutAll && (
            <Button variant="outline" onClick={onSignOutAll}>
              {t("account.signOutAll")}
            </Button>
          )}
        </div>
      )}
      {props.footer}
    </PanelPopover>
  );
}
