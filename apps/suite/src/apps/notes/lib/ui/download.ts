// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";
import { saveMimeType } from "@/lib/native/save-file";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";

type Account = Pick<PodSession, "active"> | undefined;

/** The account a file is saved for, where the page has one. */
export function useSavingAccount(): Account {
  const state = usePodSessionState();
  return state.status === "ready" ? state.session : undefined;
}

/** Hands the person a file made on this page. */
export function downloadFile(name: string, type: string, text: string, account: Account): void {
  downloadBlob(name, new Blob([text], { type }), account);
}

/** Nothing of an account that has closed is handed over, however late the file is ready. */
export function downloadBlob(name: string, file: Blob, account: Account): void {
  const open = () => account?.active?.() !== false;
  if (!open()) return;
  if (process.env.NEXT_PUBLIC_SUITE_TARGET === "native") {
    void openFileSheet(name, file, open).catch(() => {
      if (open()) toast.error("Couldn't save the file. Try again.");
    });
    return;
  }
  const url = downloadBlobUrl(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** As `saveNatively` does it. Preparing a long recording takes a while, so ask again at the end. */
async function openFileSheet(name: string, file: Blob, open: () => boolean): Promise<void> {
  const [{ shareStagingPlugin, sharePlugin }, { shareFiles }] = await Promise.all([
    import("@jeswr/suite-native/capacitor"),
    import("@jeswr/suite-native"),
  ]);
  await shareFiles(
    [{ blob: file, name, mimeType: saveMimeType(file.type) }],
    { title: name },
    {
      staging: shareStagingPlugin,
      native: {
        canShare: () => sharePlugin.canShare(),
        share: async (content) => {
          if (!open()) throw new Error("This account has closed.");
          return sharePlugin.share(content);
        },
      },
    },
  );
}
