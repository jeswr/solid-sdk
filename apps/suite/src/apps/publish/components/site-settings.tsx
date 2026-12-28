// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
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
import { type LookDraft, lookValue, SiteLookFields, startLook } from "./site-look";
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
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const busy = saving || uploading;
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
    <Dialog open={open} onOpenChange={(show) => !show && !busy && close()}>
      <DialogContent
        className="pub-settings"
        showCloseButton={!busy}
        onPointerDownOutside={(e) => e.preventDefault()}
      >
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
            site={site}
            saving={saving}
            setSaving={setSaving}
            uploading={uploading}
            setUploading={setUploading}
            siteUrl={site?.url ?? siteUrlFor(session.storageUrl, "new-site")}
            label={site ? "Save settings" : "Create site"}
            cancel={close}
            submit={async (data) => {
              const used = [...snapshot.sites, ...snapshot.trash.sites].map((entry) =>
                siteKeyOf(entry.url),
              );
              const site = workspace.createSite(uniqueSlug(data.name, used), data);
              if (!(await site.saved)) return false;
              created?.(site.url);
              return true;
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
  site,
  saving,
  setSaving,
  uploading,
  setUploading,
}: {
  /** What can wait is only asked about a site that is there already. */
  site: StoredSite | undefined;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  uploading: boolean;
  setUploading: (uploading: boolean) => void;
  initial: SiteData;
  pages: readonly StoredPage[];
  siteUrl: string;
  submit: (value: SiteData) => Promise<boolean>;
  label: string;
  cancel: () => void;
}) {
  const { repository, workspace } = usePublish();
  const [from] = useState(() => site && { ...site });
  const [draft, setDraft] = useState(() => startLook(from?.look?.data));
  const [edited, setEdited] = useState(false);
  const [attention, setAttention] = useState<string>();
  const { look, problem } = useMemo(() => lookValue(draft), [draft]);
  const previewLook = useDeferredValue(look);
  function changeLook(fields: Partial<LookDraft>) {
    setEdited(true);
    setError("");
    setAttention(undefined);
    setDraft((current) => ({ ...current, ...fields, modified: new Date() }));
  }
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
  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || uploading || !online) return;
    if (!value.name.trim()) {
      setError("Give your site a name.");
      return;
    }
    if (problem) {
      setError(
        problem.endsWith("-label")
          ? "Give this link some text."
          : "Enter a secure web address, an email address or a phone number.",
      );
      setAttention(problem);
      document.getElementById("pub-custom-look")?.setAttribute("open", "");
      document.getElementById(problem)?.focus();
      return;
    }
    try {
      const data = validateSite({ ...value, name: value.name.trim(), modified: new Date() });
      setSaving(true);
      if (!from) {
        if (!(await submit(data)))
          setError("Couldn't create the site. Your settings are still here.");
      } else if (await workspace.settings(siteUrl, data, { from, ...(edited && { look }) }))
        cancel();
      else setError("Couldn't save all your settings. Your changes are still here.");
    } catch {
      setError("Check the name and who it is written by, then try again.");
    } finally {
      setSaving(false);
    }
  }
  const preview = (theme: SiteData["theme"], width: number) => (
    <SiteThumbnail
      siteUrl={siteUrl}
      publicUrl={publicUrl}
      site={{ ...shown, name: shown.name || "Your site", theme, look: previewLook }}
      pages={content}
      width={width}
    />
  );
  return (
    <form onSubmit={save} className="pub-settings-form" noValidate>
      <fieldset className="pub-settings-fields" disabled={saving}>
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
          {from && (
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
        {from &&
          (from.look === null ? (
            <p className="pub-muted">
              The saved appearance couldn’t be read. It will stay as it is.
            </p>
          ) : (
            <SiteLookFields
              siteUrl={siteUrl}
              draft={draft}
              change={changeLook}
              uploading={uploading}
              setUploading={setUploading}
              online={online}
              problem={attention}
            />
          ))}
        {error && (
          <p role="alert" className="pub-error" id="pub-settings-error">
            {error}
          </p>
        )}
        <div className="pub-actions pub-actions-end pub-settings-actions">
          <Button type="button" variant="outline" disabled={uploading} onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!online || uploading || saving}>
            {saving ? "Saving…" : label}
          </Button>
        </div>
      </fieldset>
      <div className="pub-settings-preview">
        {preview(value.theme, 900)}
        <p className="pub-muted">
          {pages.length ? "Your site in this look." : "An example in this look."}
        </p>
      </div>
    </form>
  );
}
