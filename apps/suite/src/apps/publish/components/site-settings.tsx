// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type SiteData,
  type StoredPage,
  type StoredSite,
  THEMES,
  uniqueSlug,
  validateSite,
} from "@jeswr/solid-publish";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@jeswr/suite-ui";
import { type FormEvent, useDeferredValue, useMemo, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { siteKeyOf, siteUrlFor } from "../lib/address";
import { languages, ownLanguage } from "../lib/languages";
import { previewPages } from "../lib/preview";
import { usePublish } from "../state/publish-context";
import { SiteThumbnail } from "./site-preview";

const LOOKS: Record<SiteData["theme"], { name: string; words: string }> = {
  paper: { name: "Paper", words: "Clean and quiet" },
  journal: { name: "Journal", words: "Warm, like a book" },
  garden: { name: "Garden", words: "Green, with cards" },
};
export function SiteDialog({
  open,
  close,
  created,
  site,
  pages = [],
}: {
  open: boolean;
  close: () => void;
  created?: (url: string) => void;
  site?: StoredSite;
  pages?: readonly StoredPage[];
}) {
  const { session, snapshot, workspace } = usePublish();
  const initial = useMemo<SiteData>(() => {
    const now = new Date();
    return (
      site?.data ?? {
        name: "",
        description: "",
        author: session.displayName,
        theme: "paper",
        inLanguage: ownLanguage(),
        created: now,
        modified: now,
      }
    );
  }, [site, session.displayName]);
  return (
    <Dialog open={open} onOpenChange={(show) => !show && close()}>
      <DialogContent className="pub-settings">
        <DialogHeader>
          <DialogTitle>{site ? "Site settings" : "Create a site"}</DialogTitle>
          <DialogDescription>
            {site
              ? site.data.publicUrl && !snapshot.closed.includes(site.url)
                ? "Your public site changes as soon as you save."
                : "Nothing is public until you publish a page."
              : "Pick a name and a look. You can change both later, and nothing is public yet."}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <SiteFields
            initial={initial}
            pages={pages}
            created={Boolean(site)}
            siteUrl={site?.url ?? siteUrlFor(session.storageUrl, "new-site")}
            label={site ? "Save settings" : "Create site"}
            cancel={close}
            submit={(data) => {
              if (site) {
                void workspace.settings(site.url, data);
                close();
              } else {
                const used = [...snapshot.sites, ...snapshot.trash.sites].map((entry) =>
                  siteKeyOf(entry.url),
                );
                created?.(workspace.createSite(uniqueSlug(data.name, used), data).url);
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
function SiteFields({
  initial,
  pages,
  siteUrl,
  submit,
  label,
  cancel,
  created,
}: {
  /** What can wait is only asked about a site that is there already. */
  created: boolean;
  initial: SiteData;
  pages: readonly StoredPage[];
  siteUrl: string;
  submit: (value: SiteData) => void;
  label: string;
  cancel: () => void;
}) {
  const { repository } = usePublish();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  const online = useConnectionState() === "online";
  const shown = useDeferredValue(value);
  const content = useMemo(() => previewPages(pages), [pages]);
  const publicUrl = useMemo(
    () => repository.publicUrl({ url: siteUrl, etag: "", data: initial }),
    [repository, siteUrl, initial],
  );
  const choices = useMemo(
    () => languages([initial.inLanguage, ownLanguage()]),
    [initial.inLanguage],
  );
  const set = (fields: Partial<SiteData>) => {
    setValue((last) => ({ ...last, ...fields }));
    setError("");
  };
  function save(event: FormEvent) {
    event.preventDefault();
    if (!value.name.trim()) {
      setError("Give your site a name.");
      return;
    }
    try {
      submit(validateSite({ ...value, name: value.name.trim(), modified: new Date() }));
    } catch {
      setError("Check the name and who it is written by, then try again.");
    }
  }
  const preview = (theme: SiteData["theme"], width: number) => (
    <SiteThumbnail
      siteUrl={siteUrl}
      publicUrl={publicUrl}
      site={{ ...shown, name: shown.name || "Your site", theme }}
      pages={content}
      width={width}
    />
  );
  return (
    <form onSubmit={save} className="pub-settings-form" noValidate>
      <div className="pub-settings-fields">
        <div className="pub-field">
          <Label htmlFor="pub-site-name">Site name</Label>
          <Input
            id="pub-site-name"
            value={value.name}
            required
            maxLength={160}
            autoComplete="off"
            placeholder="The garden notebook"
            onChange={(event) => set({ name: event.target.value })}
          />
        </div>
        <div className="pub-field">
          <Label htmlFor="pub-site-tagline">Tagline</Label>
          <Input
            id="pub-site-tagline"
            value={value.description}
            maxLength={300}
            autoComplete="off"
            placeholder="A few words about it"
            onChange={(event) => set({ description: event.target.value })}
          />
        </div>
        <fieldset className="pub-looks">
          <legend>Look</legend>
          {THEMES.map((theme) => (
            <label
              key={theme}
              className="pub-look"
              data-chosen={value.theme === theme || undefined}
            >
              {preview(theme, 760)}
              <input
                type="radio"
                name="pub-theme"
                value={theme}
                checked={value.theme === theme}
                onChange={() => set({ theme })}
              />
              <span className="pub-look-name">{LOOKS[theme].name}</span>
              <span className="pub-muted">{LOOKS[theme].words}</span>
            </label>
          ))}
        </fieldset>
        <div className="pub-field-pair">
          <div className="pub-field">
            <Label htmlFor="pub-site-author">Written by</Label>
            <Input
              id="pub-site-author"
              value={value.author}
              required
              maxLength={160}
              onChange={(event) => set({ author: event.target.value })}
            />
          </div>
          {created && (
            <div className="pub-field">
              <Label htmlFor="pub-site-language">Language</Label>
              <Select value={value.inLanguage} onValueChange={(code) => set({ inLanguage: code })}>
                <SelectTrigger id="pub-site-language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {choices.map(({ code, name }) => (
                    <SelectItem key={code} value={code}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="pub-error">
            {error}
          </p>
        )}
        <div className="pub-actions pub-actions-end">
          <Button type="button" variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!online}>
            {label}
          </Button>
        </div>
      </div>
      <div className="pub-settings-preview">
        {preview(value.theme, 900)}
        <p className="pub-muted">
          {pages.length ? "Your site in this look." : "An example in this look."}
        </p>
      </div>
    </form>
  );
}
