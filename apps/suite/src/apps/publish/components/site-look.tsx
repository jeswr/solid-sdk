// AUTHORED-BY GPT-6.3 Astra
"use client";

import {
  ACCENTS,
  type FooterLink,
  footerAddress,
  footerLinks,
  footerText,
  type LookData,
} from "@jeswr/solid-publish";
import { Button, IconButton, Input, Label } from "@jeswr/suite-ui";
import { ArrowDown, ArrowUp, Check, ImagePlus, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { typedLink } from "../lib/body/links";
import { isOwnPicture, PICTURE_ACCEPT } from "../lib/pictures";
import { usePublish } from "../state/publish-context";
import { preparePicture } from "./prepare-picture";
import { rememberPicture, usePictures } from "./private-pictures";

type LinkRow = FooterLink & { id: number };
export interface LookDraft {
  accent: LookData["accent"];
  picture: string | undefined;
  modified: Date;
  links: LinkRow[];
}

export function startLook(look?: LookData): LookDraft {
  const links = footerLinks(look?.footerLinks).map((link, id) => ({ ...link, id }));
  return {
    accent: look?.accent,
    picture: look?.picture,
    modified: look?.modified ?? new Date(),
    links,
  };
}

function address(href: string) {
  const value = href.trim();
  if (/^\+?[\d ().-]+$/.test(value)) return `tel:${value.replaceAll(" ", "")}`;
  return footerAddress(value) ? value : (typedLink(value) ?? "");
}
/** Keep the other links in the preview while one is being edited. */
export function lookValue(draft: LookDraft) {
  const { links, accent, picture, modified } = draft;
  const valid: FooterLink[] = [];
  let problem: string | undefined;
  for (const { id, label, href } of links) {
    const link = { label: label.trim(), href: address(href) };
    try {
      footerText([link]);
      valid.push(link);
    } catch {
      problem ??= `pub-link-${id}-${!link.label || /[\p{Cc}\p{Cf}]/u.test(label) ? "label" : "href"}`;
    }
  }
  const footer = footerText(valid);
  const look: LookData = { modified };
  if (accent) look.accent = accent;
  if (picture) look.picture = picture;
  if (footer) look.footerLinks = footer;
  return { look, problem };
}
const colours = Object.keys(ACCENTS) as NonNullable<LookData["accent"]>[];
const capitalise = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

export function SiteLookFields({
  siteUrl,
  draft,
  change,
  online,
  uploading,
  setUploading,
  problem,
}: {
  siteUrl: string;
  draft: LookDraft;
  change: (fields: Partial<LookDraft>) => void;
  online: boolean;
  uploading: boolean;
  setUploading: (active: boolean) => void;
  problem: string | undefined;
}) {
  const { session, workspace } = usePublish();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const { picture, links } = draft;
  const { loaded, failed } = usePictures(
    session,
    picture && isOwnPicture(picture, siteUrl) ? [picture] : [],
  );
  const src = picture && loaded.get(picture);
  const nextId = useRef(links.length);
  const [movement, setMovement] = useState("");
  async function add(file: File) {
    setError("");
    setUploading(true);
    try {
      const ready = await preparePicture(file);
      const url = await workspace.addPicture(siteUrl, ready);
      await rememberPicture(session, url, ready);
      change({ picture: url });
    } catch (error) {
      setError(
        error instanceof TypeError
          ? error.message
          : "Couldn't save this picture. Check your connection and try again.",
      );
    } finally {
      setUploading(false);
    }
  }
  const focus = (id?: number) =>
    requestAnimationFrame(() =>
      document
        .getElementById(id === undefined ? "pub-footer-add" : `pub-link-${id}-label`)
        ?.focus(),
    );
  function update(id: number, fields: Partial<FooterLink>) {
    change({ links: links.map((link) => (link.id === id ? { ...link, ...fields } : link)) });
  }
  function move(index: number, step: number) {
    const next = links.slice();
    const row = next.splice(index, 1)[0] as LinkRow;
    next.splice(index + step, 0, row);
    change({ links: next });
    setMovement(`Link moved to position ${index + step + 1} of ${links.length}.`);
    focus(row.id);
  }
  return (
    <details className="pub-custom-look" id="pub-custom-look">
      <summary>Accent, header and footer</summary>
      <div className="pub-custom-fields">
        <fieldset>
          <legend className="pub-label">Accent colour</legend>
          <div className="pub-accents">
            {[undefined, ...colours].map((colour) => {
              const name = colour ? capitalise(colour) : "Theme colour";
              return (
                <label
                  key={name}
                  title={name}
                  className="pub-swatch"
                  data-default={!colour || undefined}
                >
                  <input
                    type="radio"
                    name="pub-accent"
                    value={colour ?? ""}
                    aria-label={name}
                    checked={draft.accent === colour}
                    onChange={() => change({ accent: colour })}
                  />
                  <span style={colour ? { backgroundColor: ACCENTS[colour][0] } : undefined}>
                    {draft.accent === colour && (
                      <Check size={16} strokeWidth={3} aria-hidden="true" />
                    )}
                  </span>
                </label>
              );
            })}
          </div>
          <p className="pub-muted">
            {draft.accent ? capitalise(draft.accent) : "Theme colour"} for links and buttons
          </p>
        </fieldset>
        <div className="pub-field">
          <span className="pub-label">Header picture</span>
          {picture &&
            (src ? (
              // biome-ignore lint/performance/noImgElement: private bytes read as their owner
              <img className="pub-header-img" alt="Site header" src={src} />
            ) : (
              <p role="status">{failed ? "Couldn't load this picture." : "Loading picture…"}</p>
            ))}
          <div className="pub-actions">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploading || !online}
              onClick={() => input.current?.click()}
            >
              <ImagePlus size={16} aria-hidden="true" />
              {picture ? "Replace header" : "Add a header picture"}
            </Button>
            {picture && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={uploading}
                onClick={() => {
                  change({ picture: undefined });
                  setError("");
                }}
              >
                Remove header
              </Button>
            )}
          </div>
          <input
            type="file"
            hidden
            ref={input}
            accept={PICTURE_ACCEPT}
            aria-label="Choose a header picture"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void add(file);
            }}
          />
          <p className="pub-muted" role="status">
            {uploading
              ? "Adding picture…"
              : "A wide, decorative picture above the name on every page."}
          </p>
          {error && (
            <p role="alert" className="pub-error">
              {error}
            </p>
          )}
        </div>
        <fieldset className="pub-footer-fields">
          <legend className="pub-label">Footer links</legend>
          <p className="pub-muted">
            Link to a website, email address or phone number at the foot of every page.
          </p>
          {links.map(({ label, href, id }, index) => {
            const title = `pub-link-${id}-label`;
            const url = `pub-link-${id}-href`;
            return (
              <fieldset key={id} className="pub-footer-link">
                <legend className="sr-only">Link {index + 1}</legend>
                <div className="pub-link-row">
                  <div className="pub-field">
                    <Label htmlFor={title}>Link text</Label>
                    <Input
                      id={title}
                      value={label}
                      autoComplete="off"
                      placeholder="Contact"
                      aria-invalid={problem === title || undefined}
                      aria-describedby={problem === title ? "pub-settings-error" : undefined}
                      onChange={(event) => update(id, { label: event.target.value })}
                    />
                  </div>
                  <div className="pub-actions">
                    {links.length > 1 && (
                      <>
                        <IconButton
                          type="button"
                          variant="ghost"
                          label={`Move link ${index + 1} up`}
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp size={16} aria-hidden="true" />
                        </IconButton>
                        <IconButton
                          type="button"
                          variant="ghost"
                          label={`Move link ${index + 1} down`}
                          disabled={index === links.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown size={16} aria-hidden="true" />
                        </IconButton>
                      </>
                    )}
                    <IconButton
                      type="button"
                      variant="ghost"
                      label={`Remove link ${index + 1}`}
                      onClick={() => {
                        change({ links: links.filter((link) => link.id !== id) });
                        focus(links[index + 1]?.id ?? links[index - 1]?.id);
                      }}
                    >
                      <X size={16} aria-hidden="true" />
                    </IconButton>
                  </div>
                </div>
                <div className="pub-field">
                  <Label htmlFor={url}>Address</Label>
                  <Input
                    id={url}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={href}
                    placeholder="https://example.org"
                    aria-invalid={problem === url || undefined}
                    aria-describedby={problem === url ? "pub-settings-error" : undefined}
                    onChange={(event) => update(id, { href: event.target.value })}
                  />
                </div>
              </fieldset>
            );
          })}
          <p className="sr-only" role="status">
            {movement}
          </p>
          <Button
            type="button"
            variant="outline"
            id="pub-footer-add"
            size="sm"
            onClick={() => {
              const id = nextId.current++;
              change({ links: [...links, { id, label: "", href: "" }] });
              focus(id);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Add a footer link
          </Button>
        </fieldset>
      </div>
    </details>
  );
}
