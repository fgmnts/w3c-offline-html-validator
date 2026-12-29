import * as fs from "fs";
import * as path from "path";

/** Older ones let anyone who can reach their server run commands (CVE-2026-161211). */
const SAFE_SERVER_VERSION = "26.12.22";

/** The version of the checker in this package, the only one that is ever used. */
export function bundledVersion(extensionPath: string): string {
  return versionIn(path.join(extensionPath, "validator"));
}

function versionIn(folder: string): string {
  return JSON.parse(fs.readFileSync(path.join(folder, "vnu.json"), "utf8")).version;
}

/** Throws unless the server of this checker is safe to run. */
export function assertSafeServer(jar: string): void {
  let version = "unknown";
  try {
    version = versionIn(path.dirname(jar));
  } catch {
    // Without a version it does not count as safe.
  }
  if (!/^\d+\.\d+\.\d+$/.test(version) || version.localeCompare(SAFE_SERVER_VERSION, "en", { numeric: true }) < 0) {
    throw new Error(
      `Checker ${version} has a known security problem in its server, which needs ${SAFE_SERVER_VERSION} or newer. Update the extension.`
    );
  }
}

/** Versions 0.2.0 to 0.2.2 of the extension downloaded newer checkers into its storage folder. */
export async function removeOldDownloads(storage: string): Promise<void> {
  try {
    await fs.promises.rm(path.join(storage, "vnu"), { recursive: true, force: true });
  } catch {
    // Windows keeps a jar locked while a server uses it. Nothing uses it here, so next time then.
  }
}
