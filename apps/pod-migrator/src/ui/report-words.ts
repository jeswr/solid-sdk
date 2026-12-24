// AUTHORED-BY Claude Opus 5.6
// What the plan says to a person. The engine's own explanations are precise but technical, so
// they stay in each item's details; nothing here changes what a choice does.
import type { OptionId, ReportKind } from "../App.js";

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
export const widerFolder =
  "The new pod’s folder may let people do more than the old pod’s folder does. They could see the names of the files copied into it, or change what is in it if they can edit it. The files keep their own permissions.";
export const emptyFile =
  "The file in the new pod is empty. An earlier migration may have stopped before copying it.";

const leaveOutAccess: Words = {
  label: "Leave out this access",
  effect: "The people in the rule lose it. No one gains access.",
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
  skip: { label: "Leave it out", effect: "It is not part of the migration." },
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
    effect: "Some people may lose access. No one gains any.",
  },
  abort: { label: "Stop the migration", effect: "Nothing is written to the new pod." },
  acknowledge: { label: "Understood", effect: "There is nothing to choose." },
};

export const kindWords: Record<ReportKind, KindWords> = {
  "target-exists": {
    title: "Already in your new pod",
    about: "The new pod has something at the same address.",
    options: {
      skip: {
        label: "Keep what is already there",
        effect: "The old pod’s version and its permissions are not copied.",
      },
      "per-resource": {
        label: "Copy into the folder that is there",
        effect: "The folder keeps its own permissions. Each copied file gets its own.",
      },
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
    },
  },
  "group-unsupported": {
    title: "Access through groups",
    about: "The new pod can’t follow a group as its members change.",
    options: { skip: { label: "Leave out the group", effect: "Its members lose this access." } },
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
    title: "Unrecognized permission system",
    about: "How one of the pods controls access could not be confirmed.",
  },
  "name-conflict": {
    title: "Names the new pod can’t hold",
    about:
      "The new pod can’t have a file and a folder with the same name side by side, or a slash inside a name. Rename them in the old pod and plan again, or leave them out.",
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
  "metadata-skipped": {
    title: "Server settings and descriptions are not copied",
    about:
      "Permissions are set up separately in the new pod. Descriptions the old server kept beside a file are left behind.",
  },
};

export function optionWords(kind: ReportKind, option: OptionId, folder = false): Words {
  if (folder && kind === "target-exists" && option === "skip") return leaveOutFolder;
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
