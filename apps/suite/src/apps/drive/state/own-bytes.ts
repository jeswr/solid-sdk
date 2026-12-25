// AUTHORED-BY Claude Opus 5.6
import { isDemoAddress } from "@/lib/demo-pod/constants";

/**
 * The space a folder takes, as Settings counts it. The demo's sample files come with the app and
 * use none, though its listings give them a size like any other.
 */
export async function ownBytes(root: string, listed: number): Promise<number> {
  if (!isDemoAddress(root)) return listed;
  try {
    const [{ getDemoPod }, { demoUsage }] = await Promise.all([
      import("@/lib/demo-pod/browser"),
      import("@/shell/lib/settings-usage"),
    ]);
    const { resources } = (await getDemoPod()).snapshot();
    const report = demoUsage(
      [...resources].filter(([url]) => url.startsWith(root)),
      () => {},
    );
    return report.status === "known" ? report.used : listed;
  } catch {
    return listed;
  }
}
