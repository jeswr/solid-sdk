// AUTHORED-BY Claude Opus 5.6
"use client";
/** An app's main "New ..." action: a full-width button at the top of the sidebar on desktop, and
 * a floating + on phones, where the sidebar is behind a menu. An app mounts one of each. */
import { Button } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import Link from "next/link";
import "./create-button.css";

type CreateButtonProps = {
  /** What it makes, such as "New event". The floating button has this as its accessible name. */
  label: string;
  place: "sidebar" | "phone";
  disabled?: boolean;
} & ({ href: string; onClick?: () => void } | { href?: undefined; onClick: () => void });

export function CreateButton({ label, place, href, onClick, disabled }: CreateButtonProps) {
  const phone = place === "phone";
  const className = phone ? "create-button-phone" : "create-button-sidebar";
  const name = phone ? label : undefined;
  const content = (
    <>
      <Plus aria-hidden="true" size={phone ? 24 : 16} />
      {phone ? null : label}
    </>
  );
  return href !== undefined && !disabled ? (
    <Button asChild className={className} aria-label={name}>
      <Link href={href} onClick={onClick}>
        {content}
      </Link>
    </Button>
  ) : (
    <Button className={className} aria-label={name} disabled={disabled} onClick={onClick}>
      {content}
    </Button>
  );
}
