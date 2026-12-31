// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { type Deck, isUploadedTo, newDeck, newSlide, slidePictures } from "@jeswr/solid-slides";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import type { SharingAdapter, SharingState } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];
/**
 * Shares a presentation, and the pictures uploaded to it, through each file's own access rules.
 *
 * Only pictures uploaded to this presentation are shared with it. A slide can point at any file in
 * the pod, and someone who can edit the presentation could otherwise have its owner share a file
 * they never meant to. Removing access also covers uploads that no slide shows any more.
 */
export class DeckSharingAdapter extends DependentSharingAdapter {
  /** The pictures that are shared with the presentation. */
  readonly pictures: readonly string[];
  /** Pictures uploaded to the presentation that have since left it. */
  private former: readonly string[] | undefined;
  /** Former pictures whose access couldn't be confirmed, by the change that left them. */
  private readonly unsettled = new Map<string, readonly string[]>();
  constructor(
    session: Session & { storageUrl: string },
    url: string,
    deck: Deck,
    /** Every picture ever uploaded to the presentation. */
    private readonly uploads?: () => Promise<readonly string[]>,
    private readonly files: SharingAdapter = new VerifiedWacSharingAdapter(session),
  ) {
    super(
      {
        target: url,
        dependents: deckImages(deck, session.storageUrl),
        storage: session.storageUrl,
        targetAllowed: (target) => !target.endsWith("/"),
        dependentAllowed: (picture) => isUploadedTo(url, picture),
        noun: "Picture",
        unavailable: "images-unavailable",
      },
      files,
    );
    this.pictures = this.dependents;
  }
  override async load(url: string, signal: AbortSignal): Promise<SharingState> {
    const state = await super.load(url, signal);
    await this.formerPictures();
    const left = new Set([...this.unsettled.values()].flat());
    if (!left.size) return state;
    const warning = `Access to pictures that are no longer on a slide couldn't be confirmed: ${[...left].join(", ")}`;
    return {
      ...state,
      updateWarning: [state.updateWarning, warning].filter(Boolean).join(" "),
    };
  }
  /** The same uploads the adapter will check when taking access away. */
  async formerPictures(): Promise<readonly string[]> {
    this.former ??= ((await this.uploads?.()) ?? []).filter(
      (picture) => !this.pictures.includes(picture),
    );
    return this.former;
  }
  override async setPerson(...change: Parameters<DependentSharingAdapter["setPerson"]>) {
    await super.setPerson(...change);
    const [, webId, role] = change;
    if (role === null)
      await this.withdraw(
        webId,
        (state) => !state.people.some((person) => person.webId === webId),
        (picture) => this.files.setPerson(picture, webId, null, { narrowOnly: true }),
      );
  }
  override async setGeneral(...change: Parameters<DependentSharingAdapter["setGeneral"]>) {
    await super.setGeneral(...change);
    if (change[1].mode === "restricted")
      await this.withdraw(
        "general",
        (state) => state.general.mode === "restricted",
        (picture) => this.files.setGeneral(picture, { mode: "restricted" }, { narrowOnly: true }),
      );
  }
  override async setGroup(...change: Parameters<DependentSharingAdapter["setGroup"]>) {
    await super.setGroup(...change);
    const [, id, role] = change;
    const write = this.files.setGroup?.bind(this.files);
    if (role === null && write)
      await this.withdraw(
        `group:${id}`,
        (state) => !state.groups?.includes(id),
        (picture) => write(picture, id, null, { narrowOnly: true }),
      );
  }
  private async withdraw(
    key: string,
    gone: (state: SharingState) => boolean,
    remove: (picture: string) => Promise<void>,
  ) {
    const left: string[] = [];
    const check = async (picture: string) =>
      gone(await this.files.load(picture, new AbortController().signal));
    for (const picture of await this.formerPictures()) {
      try {
        if (await check(picture)) continue;
        await remove(picture);
        if (!(await check(picture))) left.push(picture);
      } catch {
        left.push(picture);
      }
    }
    this.unsettled.set(key, left);
  }
}
/**
 * Gives pictures that were just uploaded to a presentation the readers it has, so that a shared
 * slide shows them to everyone at once. Only its owner can upload to it.
 */
export async function shareNewPictures(
  session: ConstructorParameters<typeof DeckSharingAdapter>[0],
  url: string,
  pictures: readonly string[],
  files?: SharingAdapter,
): Promise<void> {
  const slides = pictures.map((image) => ({ ...newSlide(), image }));
  const added = new DeckSharingAdapter(session, url, { ...newDeck(), slides }, undefined, files);
  await added.shareDependents(new AbortController().signal);
}
/** Those of these files that are in the signed-in pod, each listed once. */
const linkedFiles = (storageUrl: string, urls: readonly string[]): string[] => [
  ...new Set(urls.filter((url) => isWithinPodScope(storageUrl, url))),
];
/** The images in the signed-in pod that a deck's slides show, each listed once, in slide order. */
export function deckImages(deck: Deck, storageUrl: string): string[] {
  return linkedFiles(storageUrl, deck.slides.flatMap(slidePictures));
}
/**
 * The drawings in the signed-in pod that a deck's slides link to, each listed once. Sharing the
 * deck does not share them, so the share dialog names them.
 */
export function deckDrawings(deck: Deck, storageUrl: string): string[] {
  return linkedFiles(
    storageUrl,
    deck.slides.flatMap(({ drawing }) => drawing || []),
  );
}
