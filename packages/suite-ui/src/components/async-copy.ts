// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { en } from "@jeswr/suite-i18n";

/** Categories returned by the façade's classifyError; never inspect raw errors in UI code. */
export const errorStateCopy = {
  reauth: { title: en.errors.reauth, actions: ["signIn"] },
  forbidden: {
    title: en.errors.forbidden,
    actions: ["requestAccess", "switchAccount"],
  },
  "not-found": { title: en.errors["not-found"], actions: ["goToParent", "home"] },
  conflict: { title: en.errors.conflict, actions: ["resolveConflict"] },
  "name-taken": { title: en.errors["name-taken"], actions: [] },
  quota: { title: en.errors.quota, actions: ["manageStorage", "retry"] },
  "too-large": { title: en.errors["too-large"], actions: [] },
  offline: { title: en.errors.offline, actions: ["retry"] },
  unreachable: { title: en.errors.unreachable, actions: ["retry", "showSavedCopies"] },
  unsupported: { title: en.errors.unsupported, actions: [] },
  unknown: { title: en.errors.unknown, actions: ["reload", "report"] },
} as const;

export type ErrorCategory = keyof typeof errorStateCopy;
export type ErrorAction = (typeof errorStateCopy)[ErrorCategory]["actions"][number];
export const errorActionLabels: Record<ErrorAction, string> = {
  signIn: en.signin.signIn,
  requestAccess: en.recovery.requestAccess,
  switchAccount: en.account.switch,
  goToParent: en.recovery.goToParent,
  home: en.apps.home,
  resolveConflict: en.recovery.resolveConflict,
  manageStorage: en.recovery.manageStorage,
  retry: en.common.retry,
  showSavedCopies: en.recovery.showSavedCopies,
  reload: en.recovery.reload,
  report: en.account.report,
};
