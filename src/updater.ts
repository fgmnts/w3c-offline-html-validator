import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { promisify } from "util";
import { gunzip } from "zlib";
import { runJava, runOnce } from "./cli";
import { Runtime } from "./runtime";
import { parseReport } from "./vnu";

const REGISTRY = "https://registry.npmjs.org/";
const PACKAGE_URL = `${REGISTRY}vnu-jar`;
const JAR_IN_PACKAGE = "package/build/dist/vnu.jar";

/** A release must be out this long, so a broken or withdrawn one is never installed. */
export const GRACE_DAYS = 7;

export interface Release {
  version: string;
  tarball: string;
  integrity: string;
}

/** The parts of the npm registry's answer that are used here. */
export interface PackageInfo {
  time: Record<string, string>;
  versions: Record<string, { deprecated?: string; dist: { tarball: string; integrity?: string } }>;
}

export type Download = (url: string) => Promise<Buffer>;

export interface Validator {
  version: string;
  jar: string;
}

const download: Download = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(5 * 60_000) });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

/** Compares versions such as 26.12.9 and 26.12.12; positive when `a` is newer. */
export function compareVersions(a: string, b: string): number {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** Older ones let anyone who can reach their server run commands (CVE-2026-161211). */
const SAFE_SERVER_VERSION = "26.12.22";

/** Throws unless the server of this checker is safe to run. */
export function assertSafeServer(jar: string): void {
  const folder = path.dirname(jar);
  const file = path.join(folder, "vnu.json");
  // A downloaded checker is in a folder named after its version.
  const version = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).version : path.basename(folder);
  if (!isVersion(version) || compareVersions(version, SAFE_SERVER_VERSION) < 0) {
    throw new Error(
      `Checker ${version} has a known security problem in its server, which needs ${SAFE_SERVER_VERSION} or newer. Run “W3C: Update Validator Now”.`
    );
  }
}

const isVersion = (name: string) => /^\d+\.\d+\.\d+$/.test(name);

/** The newest release that is newer than `current` and has passed the grace period. */
export function pickRelease(info: PackageInfo, current: string, now = Date.now()): Release | undefined {
  const latestDate = now - GRACE_DAYS * 24 * 60 * 60_000;
  return Object.entries(info.versions)
    .filter(
      ([version, { deprecated, dist }]) =>
        isVersion(version) &&
        compareVersions(version, current) > 0 &&
        Date.parse(info.time[version]) <= latestDate &&
        !deprecated &&
        dist.integrity?.startsWith("sha512-") &&
        dist.tarball.startsWith(REGISTRY)
    )
    .map(([version, { dist }]) => ({ version, tarball: dist.tarball, integrity: dist.integrity! }))
    .sort((a, b) => compareVersions(b.version, a.version))[0];
}

/** Knows the bundled validator and newer ones that were downloaded into `storage`. */
export class ValidatorStore {
  private readonly bundled: Validator;

  constructor(
    extensionPath: string,
    private readonly storage: string,
    private readonly fetchUrl: Download = download
  ) {
    const folder = path.join(extensionPath, "validator");
    const { version } = JSON.parse(fs.readFileSync(path.join(folder, "vnu.json"), "utf8"));
    this.bundled = { version, jar: path.join(folder, "vnu.jar") };
  }

  /** The newest validator there is. Looks every time, as another window may have updated it. */
  current(): Validator {
    return this.downloaded().reduce(
      (best, item) => (compareVersions(item.version, best.version) > 0 ? item : best),
      this.bundled
    );
  }

  /** Installs a newer release when there is one. Resolves with its version. */
  async update(runtime: Runtime): Promise<string | undefined> {
    const info: PackageInfo = JSON.parse((await this.fetchUrl(PACKAGE_URL)).toString("utf8"));
    const release = pickRelease(info, this.current().version);
    if (!release) {
      return undefined;
    }
    const archive = await this.fetchUrl(release.tarball);
    const checksum = `sha512-${createHash("sha512").update(archive).digest("base64")}`;
    if (checksum !== release.integrity) {
      throw new Error(`The checksum of vnu ${release.version} is wrong`);
    }

    // Only a validator that has proven to work gets its final name.
    fs.mkdirSync(this.storage, { recursive: true });
    const temporary = fs.mkdtempSync(path.join(this.storage, "new-"));
    try {
      const jar = path.join(temporary, "vnu.jar");
      fs.writeFileSync(jar, await extractFile(archive, JAR_IN_PACKAGE));
      await tryOut({ ...runtime, jar }, release.version);
      const folder = path.join(this.storage, release.version);
      if (!fs.existsSync(folder)) {
        fs.renameSync(temporary, folder);
      }
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
    return release.version;
  }

  /** Removes validators that a newer one replaced. */
  cleanUp(): void {
    const { jar } = this.current();
    for (const item of this.downloaded().filter((item) => item.jar !== jar)) {
      try {
        fs.rmSync(path.dirname(item.jar), { recursive: true, force: true });
      } catch {
        // Windows keeps a jar locked while a server uses it; next time then.
      }
    }
  }

  private downloaded(): Validator[] {
    if (!fs.existsSync(this.storage)) {
      return [];
    }
    return fs
      .readdirSync(this.storage)
      .filter(isVersion)
      .map((version) => ({ version, jar: path.join(this.storage, version, "vnu.jar") }))
      .filter(({ jar }) => fs.existsSync(jar));
  }
}

/** Throws unless this validator runs with this Java and finds a known mistake. */
async function tryOut(runtime: Runtime, version: string): Promise<void> {
  const { signal } = new AbortController();
  const reported = await runJava(runtime, ["-jar", runtime.jar, "--version"], signal);
  const text = '<!DOCTYPE html><html lang="en"><title>x</title><img src="a.png"></html>';
  const output = await runOnce(runtime, { text, contentType: "text/html", noStream: true, noLangDetect: true, signal });
  const { issues } = parseReport(output, text);
  if (!reported.startsWith(version) || !issues.some(({ severity }) => severity === "error")) {
    throw new Error(`vnu ${version} does not work as expected`);
  }
}

/** Reads one file from a .tgz. */
export async function extractFile(archive: Buffer, name: string): Promise<Buffer> {
  const tar = await promisify(gunzip)(archive);
  const text = (from: number, length: number) => tar.toString("utf8", from, from + length).replace(/\0.*$/s, "");
  for (let header = 0; header + 512 <= tar.length && tar[header] !== 0; ) {
    const size = parseInt(text(header + 124, 12), 8);
    if (text(header, 100) === name) {
      return tar.subarray(header + 512, header + 512 + size);
    }
    // A header block, then the contents padded to whole blocks.
    header += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} is not in the package`);
}
