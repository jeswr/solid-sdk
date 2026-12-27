// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// What the plan says to a person. The engine's own explanations are precise but technical, so
// they stay in each item's details; nothing here changes what a choice does.
import { PlanBlock } from "../engine/blocked.js";
import type { OptionId, ReportItem, ReportKind } from "../engine/types.js";

interface Words {
  label: string;
  effect: string;
}
interface KindWords {
  title: string;
  about: string;
  options?: Partial<Record<OptionId, Words>>;
}

const leaveOutFolder: Words = {
  label: "Leave out everything in it",
  effect: "Nothing inside is copied, whatever you choose for those files.",
};

/** Said when a folder that stays as it is lets in more people than the old pod's folder. */
export const widerFolder = (places: string) =>
  `More people can look into the new pod’s folder than into the old one: ${places}. They can see the names of the files you copy there. They may see an empty file until we lock it. We add the file’s type and contents only after that.`;
export const widerTop =
  "More people can look into the top folder of your new pod than into the old one. They can see the names of what you copy there, and may be able to add things. They may see an empty file until we lock it. We add the file’s type and contents only after that.";
export const emptyFile =
  "The file in the new pod is empty. An earlier move may have stopped before copying it.";
/** What replacing such a file does, unlike replacing one that has something in it. */
export const fillEmpty =
  "If its permissions are still as the earlier move left them, it also gets the sharing it had. Otherwise they stay as they are.";

const copyIntoFolder: Words = {
  label: "Copy into the folder that is there",
  effect: "The folder keeps its own sharing. Each copied file gets the sharing it had.",
};
const keepBoth: Words = {
  label: "Keep both",
  effect: "The old pod’s file is copied next to it, with “-from-old-pod” in its name.",
};

const leaveOutAccess: Words = {
  label: "Leave out this access",
  effect: "If the new pod can’t keep the same sharing, only you can open the copy.",
};
const unreadable: KindWords["options"] = {
  skip: {
    label: "Don’t copy it",
    effect: "For a folder inside the pod, nothing in it is copied either.",
  },
  "owner-only": {
    label: "Copy it, private to you",
    effect: "Only your new account can open it until you share it again.",
  },
};

const options: Record<OptionId, Words> = {
  skip: { label: "Leave it out", effect: "It is not copied. It stays in the old pod only." },
  expand: {
    label: "Give access to today’s members",
    effect: "People who join or leave the group later are not updated.",
  },
  "owner-only": {
    label: "Copy everything, private to you",
    effect: "Only your new account can open the files until you share them again.",
  },
  "per-resource": {
    label: "Set access on each file",
    effect: "Files you add later start private to you, except in folders the new pod already has.",
  },
  overwrite: {
    label: "Replace it with the old pod’s version",
    effect:
      "Its permissions in the new pod stay as they are. It is refused if they let in anyone extra.",
  },
  merge: {
    label: "Add the old top folder’s access",
    effect: "Everything already set in the new pod stays.",
  },
  "drop-overlapping": {
    label: "Leave out access it might block",
    effect: "If that changes who has access, the copy stays private.",
  },
  abort: { label: "Stop the move", effect: "Nothing is written to the new pod." },
  acknowledge: { label: "Understood", effect: "There is nothing to choose." },
};

export const kindWords: Record<ReportKind, KindWords> = {
  finish: {
    title: "An unfinished copy",
    about:
      "An earlier move may have left this empty. If you’re sure it belongs to that move, choose “Finish the move here” to continue. If you’re unsure, leave it as it is.",
    options: {
      "per-resource": {
        label: "Finish the move here",
        effect: "Copy what belongs here and use the sharing you choose.",
      },
      skip: {
        label: "Leave it as it is",
        effect: "Nothing changes here. Anything inside this folder stays behind too.",
      },
    },
  },
  "target-exists": {
    title: "Already in your new pod",
    about: "The new pod has something at the same address.",
    options: {
      skip: {
        label: "Keep only what is already there",
        effect: "The old pod’s version is not copied.",
      },
      "per-resource": keepBoth,
    },
  },
  "protected-target": {
    title: "Your new pod’s own settings",
    about: "Its top folder and your new profile are protected, so your new account keeps working.",
    options: {
      skip: {
        label: "Leave them as they are",
        effect: "Nothing about them changes. Your other files are still copied.",
      },
      "per-resource": keepBoth,
    },
  },
  "update-links": {
    title: "Links to files with new names",
    about:
      "If you keep both copies of a file, links to it may need to change in other files already in your new pod.",
    options: {
      skip: {
        label: "Leave the links as they are",
        effect: "A link may open the wrong copy. We’ll list the files this affects.",
      },
      overwrite: {
        label: "Update the links",
        effect: "Replace these files only if the links change. Keep their sharing as it is.",
      },
    },
  },
  "not-shared": {
    title: "Files that only you can open now",
    about:
      "These files are in your new pod already, and only you can open them there. In the old pod other people, or your old account, could open them too. This app can’t tell why: an earlier move may have stopped too soon, for example on another device, or you made them private yourself.",
    options: {
      "owner-only": {
        label: "Keep them private",
        effect: "Choose this if you made them private. You can still share them later.",
      },
      "per-resource": {
        label: "Share them again as in the old pod",
        effect:
          "Choose this to finish a move that stopped. The people who could open them in the old pod can then open them in the new one.",
      },
    },
  },
  "group-unsupported": {
    title: "Access through groups",
    about: "The new pod can’t follow a group as its members change.",
    options: {
      skip: {
        label: "Leave out the group",
        effect: "If that changes who has access, the copy stays private.",
      },
    },
  },
  "origin-unsupported": {
    title: "Access limited to certain websites",
    about: "The new pod can’t limit access to certain websites.",
    options: { skip: leaveOutAccess },
  },
  "condition-unsupported": {
    title: "Access with special conditions",
    about: "The new pod can’t check these conditions, such as which app is asking.",
    options: { skip: leaveOutAccess },
  },
  "exclusion-unsupported": {
    title: "Access with exceptions",
    about: "The new pod can’t keep the exceptions in these rules.",
    options: { skip: leaveOutAccess },
  },
  "deny-unsupported": {
    title: "Rules that block access",
    about: "The new pod can’t block access in exactly the same way.",
  },
  "inheritance-narrowed": {
    title: "How folders pass on access",
    about: "Folders pass on access differently in the new pod.",
  },
  "acl-unreadable": {
    title: "Permissions that can’t be read",
    about: "Who may open these could not be checked in one of the two pods.",
    options: unreadable,
  },
  "too-complex": {
    title: "Permissions too complex to translate",
    about: "These rules could not be translated safely.",
    options: unreadable,
  },
  "resource-unreadable": {
    title: "A file that can’t be read",
    about:
      "The plan stopped here. Check that the account for its pod can open it, then create the plan again.",
  },
  "acl-system-unknown": {
    title: "A pod this app does not know",
    about: "This app could not find out how one of the pods protects its files.",
  },
  "name-conflict": {
    title: "Names the new pod can’t hold",
    about:
      "The new pod can’t have a file and a folder with the same name side by side. It also can’t hold a name with a slash in it, one that ends like “note$.txt”, or one with a percent sign and a code such as “%2E”. Rename these in the old pod and plan again, or leave them out.",
    options: { skip: { label: "Leave it out", effect: "It stays in the old pod only." } },
  },
  "access-grants-dropped": {
    title: "Access you gave through a request is not moved",
    about:
      "In the old pod, apps and people could ask for access and you approved it. Those approvals belong to the old service. Share again in the new pod if someone still needs access.",
  },
  "inherited-access-dropped": {
    title: "Files with their own sharing keep only that",
    about:
      "These have sharing of their own in the old pod. What the folders above them shared may not have counted for them, so it is left out. Share again in the new pod if someone is missing.",
  },
  "owner-mapped": {
    title: "Your new account becomes the owner",
    about: "Access the old pod gave to its owner goes to your new account.",
  },
  "source-owner-kept": {
    title: "Your old account keeps its access to the copies",
    about:
      "It can do there what it can do in the old pod, which may include editing. Remove its access after the move if you no longer use it.",
  },
  "source-owner-dropped": {
    title: "Your old account gets no access to the copies",
    about:
      "Your new account owns everything. Like anyone, your old account can still open what is open to everyone.",
  },
  "metadata-skipped": {
    title: "Server settings and descriptions are not copied",
    about:
      "Permissions are set up separately in the new pod. Descriptions the old server kept beside a file are left behind.",
  },
};

/** What to say about something that needs no answer. */
export function noteWords({ kind, id }: Pick<ReportItem, "kind" | "id">): KindWords {
  if (kind === "target-exists" && id.endsWith(":resume"))
    return {
      title: "Folders still waiting to be shared",
      about:
        "Your earlier move stopped before sharing these folders. This move can finish sharing them if their rules stay the same.",
    };
  if (kind === "resource-unreadable")
    return {
      title: "Files that can’t be read",
      about:
        "These files are missing or the old pod refused access. The other files can still move.",
    };
  if (kind === "target-exists" && id.endsWith(":moved"))
    return {
      title: "Copied to a new folder of their own",
      about:
        "Your new pod has folders with these names, but there other people could change what is in them. So that your files stay safe, they go to a new folder next to it.",
    };
  if (kind === "name-conflict")
    return {
      title: "Copied under a new name",
      about:
        "Many services keep names that end in .acl, .acr or .meta for themselves. These are your own files, so they are copied with a longer name.",
    };
  if (kind === "target-exists")
    return {
      title: "Already in your new pod",
      about:
        "The new pod has the same files, so they are not copied again. If your last move stopped before sharing them, this move can finish sharing them.",
    };
  return kindWords[kind];
}

export function optionWords(kind: ReportKind, option: OptionId, folder = false): Words {
  if (folder && kind === "target-exists" && option === "skip") return leaveOutFolder;
  if (folder && kind === "target-exists" && option === "per-resource") return copyIntoFolder;
  return kindWords[kind].options?.[option] ?? options[option];
}

/** The path inside the pod, readable; the whole address when it is not inside it. */
export function podPath(url: string, root: string): string {
  if (!root || !url.startsWith(root)) return url;
  const path = url.slice(root.length);
  if (!path) return "Top folder";
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function blockedStart(error: unknown, source: string, target: string): string {
  if (!(error instanceof PlanBlock))
    return "We couldn’t finish checking the plan, so nothing was copied. Make a new plan.";
  const name = `“${podPath(podPath(error.resourceUrl, target), source)}”`;
  switch (error.reason) {
    case "content-version":
      return `The new pod can’t check whether ${name} has changed. Keep both files or leave this one out.`;
    case "access-version":
      return `The new pod can’t check the version of the sharing rules for ${name}. Keep its rules as they are.`;
    case "permissions":
      return `Your choices would leave ${name} open to more people. Choose a different folder or leave this item out.`;
    case "control":
      return `The rules for ${name} could lock you out. Choose a different folder.`;
    case "complex":
      return `The sharing rules for ${name} are too complex to check. Leave this item out.`;
    case "choice":
      return `Choose an answer for ${name} before you start.`;
    case "stale":
      return "The plan changed. Make a new plan before you start.";
    case "parent":
      return `The folder ${name} doesn’t exist in your new pod. Choose a folder inside one that exists.`;
  }
}

/** The last name of the copy, when it is not the name in the old pod. */
export function copyName(from: string, to: string): string | undefined {
  const last = (url: string) => {
    const name = /[^/]*\/?$/.exec(url)?.[0] as string;
    return podPath(`/${name}`, "/");
  };
  return last(from) === last(to) ? undefined : last(to);
}
