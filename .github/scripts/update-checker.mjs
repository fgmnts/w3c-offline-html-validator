// Raises vnu-jar in package.json, the lock file, the version and the changelog,
// when there is a release to move to. It runs nothing from that release: npm only
// reads its description. Prints what happened as lines for $GITHUB_OUTPUT.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const GRACE_DAYS = 7;
const REPO = "fgmnts/w3c-offline-html-validator";
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const readPackage = () => JSON.parse(readFileSync("package.json", "utf8"));
const isVersion = (text) => /^\d+\.\d+\.\d+$/.test(text);
const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });

async function getJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    throw new Error(`${url} answered ${response.status}`);
  }
  return response.json();
}

/** The version that fixes every known vulnerability of `current`, with links to them. */
async function findFix(current) {
  const token = process.env.GH_TOKEN;
  const advisories = await getJson(
    `https://api.github.com/advisories?ecosystem=npm&affects=vnu-jar@${current}&per_page=100`,
    token ? { Authorization: `Bearer ${token}` } : {}
  );
  const fixes = advisories
    .map(({ ghsa_id: id, vulnerabilities }) => ({
      id,
      version: vulnerabilities.find(({ package: { ecosystem, name } }) => ecosystem === "npm" && name === "vnu-jar")
        ?.first_patched_version,
    }))
    .filter(({ id, version }) => /^GHSA(-\w{4}){3}$/.test(id) && isVersion(version ?? "") && compare(version, current) > 0);
  return {
    version: fixes.map(({ version }) => version).sort(compare).at(-1),
    links: fixes.map(({ id }) => `[${id}](https://github.com/advisories/${id})`).join(", "),
  };
}

/** The newest release that has been out for a week, so a broken or withdrawn one is never picked up. */
async function findRelease(current) {
  const { time, versions } = await getJson("https://registry.npmjs.org/vnu-jar");
  const latestDate = Date.now() - GRACE_DAYS * 24 * 60 * 60_000;
  return Object.keys(versions)
    .filter((version) => isVersion(version) && compare(version, current) > 0 && !versions[version].deprecated)
    .filter((version) => Date.parse(time[version]) <= latestDate)
    .sort(compare)
    .at(-1);
}

/** Adds the update to the section of `version`, which takes over an [Unreleased] one. */
export function addToChangelog(changelog, version, from, to, links) {
  const start = changelog.search(/^## \[/m);
  const heading = `## [${version}]\n`;
  let rest = changelog.slice(start).replace(/^## \[Unreleased\].*\n/i, heading);
  if (!rest.startsWith(heading)) {
    rest = `${heading}\n${rest}`;
  }
  const end = rest.indexOf("\n## [") + 1 || rest.length;
  let section = rest.slice(0, end);

  const plain = /^- The bundled checker goes from version (\S+) to \d+\.\d+\.\d+\.\n/m;
  if (!links && plain.test(section)) {
    // A second update before the release: one line that covers both.
    section = section.replace(plain, (_, first) => `- The bundled checker goes from version ${first} to ${to}.\n`);
  } else {
    const kind = `### ${links ? "Security" : "Changed"}\n\n`;
    const line = `- The bundled checker goes from version ${from} to ${to}${links && `, which fixes ${links}`}.\n`;
    section = section.includes(kind)
      ? section.replace(kind, () => kind + line)
      : `${section.trimEnd()}\n\n${kind}${line}\n`;
  }
  return changelog.slice(0, start) + section + rest.slice(end);
}

async function main() {
  const from = readPackage().devDependencies["vnu-jar"];
  const [fix, release] = await Promise.all([findFix(from), findRelease(from)]);
  const to = [fix.version, release].filter(Boolean).sort(compare).at(-1);
  if (!to) {
    console.error(`vnu-jar ${from} is up to date.`);
    return;
  }

  run("npm", "install", "--package-lock-only", "--ignore-scripts", "--save-dev", "--save-exact", `vnu-jar@${to}`);
  // A version that is not released yet takes the update along.
  if (run("git", "ls-remote", "--tags", `https://github.com/${REPO}`, `refs/tags/v${readPackage().version}`)) {
    run("npm", "version", "patch", "--no-git-tag-version", "--ignore-scripts");
  }
  const { version } = readPackage();
  writeFileSync("CHANGELOG.md", addToChangelog(readFileSync("CHANGELOG.md", "utf8"), version, from, to, fix.links));
  console.log(`checker=${to}\nversion=${version}\ntitle=Bundled checker ${to}${fix.links && " (security update)"}`);
}

if (import.meta.filename === process.argv[1]) {
  await main();
}
