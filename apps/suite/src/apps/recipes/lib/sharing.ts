// AUTHORED-BY Claude Opus 5.6
import { wacView } from "../../../lib/wac-view";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import { ShareError, type SharingAdapter, type SharingState } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter, wacOnlyFetch } from "../../../shell/share/verified-wac-adapter";
import { WacSharingAdapter } from "../../../shell/share/wac-adapter";

type Session = ConstructorParameters<typeof VerifiedWacSharingAdapter>[0];

/** Who may open a file besides its owner, from the file's own access rules. */
export interface Access {
  people: readonly Pick<SharingState["people"][number], "webId" | "role">[];
  groups: readonly string[];
  /** Anyone with the link. */
  link: boolean;
  /** The rules as they were read, to put them back after an undone deletion. */
  rules: { url: string; body: string; type: string };
}
type Readers = Pick<Access, "people" | "link">;
export const isShared = ({ people, groups, link }: Access) =>
  link || people.length > 0 || groups.length > 0;

const signal = () => new AbortController().signal;
/** The folder pictures are kept in, beside the recipe at `url`. */
const picturesBeside = (url: string) => new URL("pictures/", url).href;
/** Whether a picture was added to this recipe box, and so is shared together with a recipe. */
export function isRecipePicture(recipe: string, image: string | undefined): image is string {
  const folder = picturesBeside(recipe);
  return !!image?.startsWith(folder) && /^[^/?#]+$/.test(image.slice(folder.length));
}

/**
 * A file's own access rules, read without changing anything. Undefined when it has none: it then
 * follows its folder, which only the owner may open. Rejects when they can't be read.
 */
export async function readAccess(session: Session, url: string): Promise<Access | undefined> {
  const http = wacOnlyFetch(wacView(session.fetch, session.storageUrl));
  /** The file, or its own rules, isn't there. */
  let missing = false;
  let rules: Access["rules"] | undefined;
  const files = new WacSharingAdapter({
    ...session,
    async fetch(input, init) {
      const response = await http(input, init);
      const address = String(input);
      missing = response.status === 404 || response.status === 410;
      if (response.ok && address !== url)
        rules = {
          url: address,
          body: await response.clone().text(),
          type: response.headers.get("content-type") as string,
        };
      return response;
    },
  });
  try {
    const { people, groups = [], general } = await files.load(url, signal());
    return {
      people: people
        .filter(({ webId }) => webId !== session.webId)
        .map(({ webId, role }) => ({ webId, role })),
      groups,
      link: general.mode !== "restricted",
      rules: rules as Access["rules"],
    };
  } catch (error) {
    if (missing) return undefined;
    throw error;
  }
}
type ReadAccess = (url: string) => Promise<Access | undefined>;

/** Everyone who may open at least one of these recipes. A deleted one has no rules left. */
async function readersOf(read: ReadAccess, recipes: readonly string[]): Promise<Readers> {
  const found = await Promise.all(recipes.map(read));
  return {
    people: found.flatMap((access) => access?.people ?? []),
    link: found.some((access) => access?.link),
  };
}

/**
 * A picture's access as it concerns one recipe. Readers that another shared recipe brings to the
 * same picture don't show, so that ending this recipe's sharing leaves them alone.
 */
export class PictureView implements SharingAdapter {
  constructor(
    private readonly files: SharingAdapter,
    private readonly picture: string | undefined,
    /** The other recipes that show the picture. */
    private readonly others: () => readonly string[] | Promise<readonly string[]>,
    private readonly read: ReadAccess,
  ) {}
  async load(url: string, abort: AbortSignal): Promise<SharingState> {
    const state = await this.files.load(url, abort);
    if (url !== this.picture) return state;
    const kept = await readersOf(this.read, await this.others());
    return {
      ...state,
      people: state.people.filter(
        ({ webId, role }) =>
          role === "owner" || !kept.people.some((reader) => reader.webId === webId),
      ),
      general: kept.link ? { mode: "restricted" } : state.general,
    };
  }
  async setPerson(...change: Parameters<SharingAdapter["setPerson"]>) {
    const [url, webId, , options] = change;
    if (url === this.picture && !options?.narrowOnly) {
      // Someone who can open it already keeps the access they have.
      const { people } = await this.files.load(url, signal());
      if (people.some((person) => person.webId === webId)) return;
    }
    await this.files.setPerson(...change);
  }
  async setGeneral(...change: Parameters<SharingAdapter["setGeneral"]>) {
    await this.files.setGeneral(...change);
  }
}

/** Shares one recipe and, when it was added to this box, its picture. */
export class RecipeSharingAdapter extends DependentSharingAdapter {
  constructor(
    session: Session,
    recipe: { url: string; image: string | undefined },
    others: () => readonly string[] | Promise<readonly string[]>,
    files: SharingAdapter = new VerifiedWacSharingAdapter(session),
    read: ReadAccess = (url) => readAccess(session, url),
  ) {
    const { url, image } = recipe;
    super(
      {
        target: url,
        dependents: image ? [image] : [],
        storage: session.storageUrl,
        targetAllowed: (target) => !target.endsWith("/"),
        dependentAllowed: (picture) => isRecipePicture(url, picture),
        noun: "Picture",
        unavailable: "images-unavailable",
      },
      new PictureView(files, image, others, read),
    );
  }
}

/** Whether a recipe's readers and its picture's readers agree. */
export interface PictureFit {
  /** Some people who can open the recipe can't see its picture. */
  hidden: boolean;
  /** Some people can open the picture though no recipe that shows it is shared with them. */
  exposed: boolean;
}
export function fitPicture(
  recipe: Readers,
  others: Readers,
  picture: Readers | undefined,
): PictureFit {
  const has = (readers: Readers, webId: string) =>
    readers.people.some((person) => person.webId === webId);
  const people = picture?.people ?? [];
  const link = picture?.link ?? false;
  return {
    hidden:
      !link &&
      (recipe.link || recipe.people.some(({ webId }) => !people.some((p) => p.webId === webId))),
    exposed:
      !recipe.link &&
      !others.link &&
      (link || people.some(({ webId }) => !has(recipe, webId) && !has(others, webId))),
  };
}

export interface RecipeAccess {
  /** Undefined when the recipe has no access rules of its own, so only its owner can open it. */
  access: Access | undefined;
  picture: PictureFit;
}
/** What Recipes does with the access of recipes and pictures outside the share dialog. */
export interface RecipeSharing {
  read: ReadAccess;
  /** Read a recipe's access and compare it with its picture's. `others` also show the picture. */
  check(
    recipe: { url: string; image: string | undefined },
    others: readonly string[],
  ): Promise<RecipeAccess>;
  /** Let these readers of a recipe see its picture too. */
  lend(picture: string, readers: Readers): Promise<void>;
  /** Take these readers off a picture, except for those of the recipes that still show it. */
  withdraw(picture: string, readers: Readers, recipes: readonly string[]): Promise<void>;
  /** Give a recipe that was put back at its old address the access it had. */
  restore(recipe: string, access: Access): Promise<void>;
}
export function createRecipeSharing(session: Session): RecipeSharing {
  const read: ReadAccess = (url) => readAccess(session, url);
  const summary = ({ people, groups, link }: Access) =>
    JSON.stringify([
      people.map(({ webId, role }) => `${role} ${webId}`).sort(),
      [...groups].sort(),
      link,
    ]);
  return {
    read,
    async check({ url, image }, others) {
      const access = await read(url);
      if (!isRecipePicture(url, image))
        return { access, picture: { hidden: false, exposed: false } };
      const [picture, shown] = await Promise.all([read(image), readersOf(read, others)]);
      return { access, picture: fitPicture(access ?? { people: [], link: false }, shown, picture) };
    },
    async lend(picture, readers) {
      const files = new VerifiedWacSharingAdapter(session);
      const state = await files.load(picture, signal());
      for (const { webId } of readers.people)
        if (!state.people.some((person) => person.webId === webId))
          await files.setPerson(picture, webId, "viewer");
      if (readers.link && state.general.mode === "restricted")
        await files.setGeneral(picture, { mode: "link", role: "viewer" });
    },
    async withdraw(picture, readers, recipes) {
      if (!(await read(picture))) return;
      const files = new PictureView(
        new VerifiedWacSharingAdapter(session),
        picture,
        () => recipes,
        read,
      );
      const state = await files.load(picture, signal());
      for (const { webId, role } of state.people)
        if (role !== "owner" && readers.people.some((person) => person.webId === webId))
          await files.setPerson(picture, webId, null, { narrowOnly: true });
      if (readers.link && state.general.mode !== "restricted")
        await files.setGeneral(picture, { mode: "restricted" }, { narrowOnly: true });
    },
    async restore(recipe, access) {
      const { url, body, type } = access.rules;
      const current = await read(recipe);
      if (!current) {
        const http = wacOnlyFetch(wacView(session.fetch, session.storageUrl));
        await http(url, {
          method: "PUT",
          headers: { "content-type": type, "if-none-match": "*" },
          body,
        });
      }
      // What the pod holds now decides, whatever it answered.
      const restored = current ?? (await read(recipe));
      if (!restored || summary(restored) !== summary(access)) throw new ShareError("conflict");
    },
  };
}
