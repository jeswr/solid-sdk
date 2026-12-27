// AUTHORED-BY Claude Opus 5.6

/** The demo's own usage, as Settings counts it: every file at the size its listing reports. */
export async function demoStorageUsage(): Promise<number | undefined> {
  try {
    const [{ getDemoPod }, { demoUsage }] = await Promise.all([
      import("@/lib/demo-pod/browser"),
      import("@/shell/lib/settings-usage"),
    ]);
    const report = demoUsage((await getDemoPod()).snapshot().resources, () => {});
    return report.status === "known" ? report.used : undefined;
  } catch {
    return undefined;
  }
}
