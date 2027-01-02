/** The version whose rules apply when no version is given: the pinned Java of tools/servers.json (tools/version-series.test.ts). */
export const newestJava = "26.4.1";

export function isEarlierJavaRelease(version: string, boundary: string): boolean {
  const parts = version.split(".").map(Number);
  const target = boundary.split(".").map(Number);
  for (let index = 0; index < Math.max(parts.length, target.length); index++) {
    const part = parts[index] ?? 0;
    const other = target[index] ?? 0;
    if (part !== other) return part < other;
  }
  return false;
}
