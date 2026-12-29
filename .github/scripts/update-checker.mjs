// Raises vnu-jar in package.json, the lock file, the version and the changelog,
// when there is a release to move to. It runs nothing from that release: npm only
// reads its description. Prints what happened as lines for $GITHUB_OUTPUT.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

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

/** What npm says about every version of vnu-jar. */
const getRegistry = () => getJson("https://registry.npmjs.org/vnu-jar");

/** The known vulnerabilities of this version. */
function getAdvisories(version) {
  const token = process.env.GH_TOKEN;
  return getJson(
    `https://api.github.com/advisories?ecosystem=npm&affects=vnu-jar@${version}&per_page=100`,
    token ? { Authorization: `Bearer ${token}` } : {}
  );
}

/**
 * The newest release that has been out for a week, so others have had time to
 * notice a hijacked or broken one. A security fix has to wait as well. Until it
 * is old enough there is no update at all, as any other would still be vulnerable.
 */
export function chooseUpdate(current, { time, versions }, advisories, now = Date.now()) {
  const readyAt = (version) => Date.parse(time[version]) + GRACE_DAYS * 24 * 60 * 60_000;
  // Without a valid publication time, readyAt is NaN.
  const usable = Object.keys(versions)
    .filter((version) => isVersion(version) && compare(version, current) > 0)
    .filter((version) => !versions[version].deprecated && !Number.isNaN(readyAt(version)))
    .sort(compare);
  const version = usable.filter((candidate) => readyAt(candidate) <= now).at(-1);

  const fixes = advisories
    .map(({ ghsa_id: id, vulnerabilities }) => ({
      link: `[${id}](https://github.com/advisories/${id})`,
      id,
      fixedIn: vulnerabilities.find(({ package: { ecosystem, name } }) => ecosystem === "npm" && name === "vnu-jar")
        ?.first_patched_version,
    }))
    .filter(({ id, fixedIn }) => /^GHSA(-\w{4}){3}$/.test(id) && isVersion(fixedIn ?? "") && compare(fixedIn, current) > 0);
  const waiting = fixes
    .filter(({ fixedIn }) => !version || compare(version, fixedIn) < 0)
    .map(({ link, fixedIn }) => {
      const next = usable
        .filter((candidate) => compare(candidate, fixedIn) >= 0)
        .sort((a, b) => readyAt(a) - readyAt(b))[0];
      if (!next) {
        return `${fixedIn} should fix ${link}, but npm has no usable version of it: it is missing, deprecated or without a publication time.`;
      }
      const until = new Date(readyAt(next)).toISOString().slice(0, 16).replace("T", " ");
      return `${next} fixes ${link}, but is not ${GRACE_DAYS} days old yet. It waits until ${until} UTC.`;
    });
  return waiting.length
    ? { version: undefined, links: "", waiting }
    : { version, links: fixes.map(({ link }) => link).join(", "), waiting };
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
  const { version: to, links, waiting } = chooseUpdate(from, ...(await Promise.all([getRegistry(), getAdvisories(from)])));
  if (!to) {
    const report = waiting.length
      ? `**A security fix is waiting**\n\n${waiting.map((line) => `- ${line}`).join("\n")}`
      : `There is no newer version than ${from} that is at least ${GRACE_DAYS} days old.`;
    console.error(report);
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
    }
    return;
  }

  run("npm", "install", "--package-lock-only", "--ignore-scripts", "--save-dev", "--save-exact", `vnu-jar@${to}`);
  // A version that is not released yet takes the update along.
  if (run("git", "ls-remote", "--tags", `https://github.com/${REPO}`, `refs/tags/v${readPackage().version}`)) {
    run("npm", "version", "patch", "--no-git-tag-version", "--ignore-scripts");
  }
  const { version } = readPackage();
  writeFileSync("CHANGELOG.md", addToChangelog(readFileSync("CHANGELOG.md", "utf8"), version, from, to, links));
  console.log(`checker=${to}\nversion=${version}\ntitle=Bundled checker ${to}${links && " (security update)"}`);
}

if (import.meta.filename === process.argv[1]) {
  await main();
}
