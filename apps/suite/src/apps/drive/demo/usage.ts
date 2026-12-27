// AUTHORED-BY Codex GPT-6
import { getDemoPod } from "@/lib/demo-pod/open";
import { demoUsage } from "@/shell/lib/settings-usage";

/** Listings show each file's download size. Settings counts only stored bytes,
 * including Trash, and leaves out the samples that ship with the app. */
export async function demoDriveUsage(root: string): Promise<number> {
  const pod = await getDemoPod();
  let bytes = 0;
  demoUsage(pod.snapshot().resources, (url, size) => {
    if (url.startsWith(root)) bytes += size;
  });
  return bytes;
}
