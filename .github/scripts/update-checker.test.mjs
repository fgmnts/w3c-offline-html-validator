// Run with: node --test .github/scripts/update-checker.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chooseUpdate } from "./update-checker.mjs";

const NOW = Date.parse("2027-01-20T12:00:00Z");
const OLD = "2027-01-13T11:59:00Z";
const YOUNG = "2027-01-13T12:01:00Z"; // a minute too young
const ID = "GHSA-aaaa-bbbb-cccc";
const LINK = `[${ID}](https://github.com/advisories/${ID})`;

/** An npm answer; a version is given as its publication time, or as [time, deprecated]. */
function registry(releases) {
  const entries = Object.entries(releases).map(([version, value]) => [version, [value].flat()]);
  return {
    time: Object.fromEntries(entries.filter(([, [time]]) => time).map(([version, [time]]) => [version, time])),
    versions: Object.fromEntries(entries.map(([version, [, deprecated]]) => [version, { deprecated }])),
  };
}

const advisory = (version, id = ID) => ({
  ghsa_id: id,
  vulnerabilities: [{ package: { ecosystem: "npm", name: "vnu-jar" }, first_patched_version: version }],
});
const choose = (releases, ...advisories) => chooseUpdate("27.1.1", registry(releases), advisories, NOW);

test("takes an old normal release", () => {
  assert.deepEqual(choose({ "27.1.1": OLD, "27.1.2": OLD }), { version: "27.1.2", links: "", waiting: [] });
});

test("leaves a young normal release, and takes the older one before it", () => {
  assert.equal(choose({ "27.1.2": YOUNG }).version, undefined);
  assert.equal(choose({ "27.1.2": OLD, "27.1.3": YOUNG }).version, "27.1.2");
});

test("takes an old security fix and names the advisory", () => {
  assert.deepEqual(choose({ "27.1.2": OLD }, advisory("27.1.2")), { version: "27.1.2", links: LINK, waiting: [] });
});

test("lets a young security fix wait, and says until when", () => {
  const { version, waiting } = choose({ "27.1.2": YOUNG }, advisory("27.1.2"));
  assert.equal(version, undefined);
  assert.equal(waiting.length, 1);
  assert.match(waiting[0], /27\.1\.2 .*GHSA-aaaa-bbbb-cccc.* 2027-01-20 12:01 UTC/);
});

test("takes nothing else while a security fix waits", () => {
  const { version, waiting } = choose({ "27.1.2": OLD, "27.1.3": YOUNG }, advisory("27.1.3"));
  assert.equal(version, undefined);
  assert.match(waiting[0], /27\.1\.3/);
});

test("takes nothing while one of two security fixes waits", () => {
  const second = advisory("27.1.3", "GHSA-dddd-eeee-ffff");
  const { version, waiting } = choose({ "27.1.2": OLD, "27.1.3": YOUNG }, advisory("27.1.2"), second);
  assert.equal(version, undefined);
  assert.equal(waiting.length, 1);
  assert.match(waiting[0], /27\.1\.3 .*GHSA-dddd-eeee-ffff/);
});

test("never takes a deprecated version, also not as a security fix", () => {
  assert.equal(choose({ "27.1.2": [OLD, "broken"] }).version, undefined);
  const { version, waiting } = choose({ "27.1.2": [OLD, "broken"] }, advisory("27.1.2"));
  assert.equal(version, undefined);
  assert.match(waiting[0], /27\.1\.2.*no usable version/);
  assert.equal(choose({ "27.1.2": [OLD, "broken"], "27.1.3": OLD }, advisory("27.1.2")).version, "27.1.3");
});

test("never takes a version without a valid publication time, also not as a security fix", () => {
  for (const time of [undefined, "unknown"]) {
    assert.equal(choose({ "27.1.2": time }).version, undefined);
    const { version, waiting } = choose({ "27.1.2": time }, advisory("27.1.2"));
    assert.equal(version, undefined);
    assert.match(waiting[0], /27\.1\.2.*no usable version/);
  }
});

test("never takes a security fix that is not in the registry", () => {
  const { version, waiting } = choose({ "27.1.1": OLD }, advisory("27.1.2"));
  assert.equal(version, undefined);
  assert.match(waiting[0], /27\.1\.2.*no usable version/);
});

test("changes nothing and tells the summary when a security fix waits", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "update-checker-"));
  const file = (name) => path.join(folder, name);
  const soon = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const manifest = JSON.stringify({ version: "1.0.0", devDependencies: { "vnu-jar": "27.1.1" } });
  writeFileSync(file("package.json"), manifest);
  writeFileSync(file("answers.mjs"), `
    const registry = ${JSON.stringify(registry({ "27.1.1": OLD, "27.1.2": soon }))};
    const advisories = ${JSON.stringify([advisory("27.1.2")])};
    globalThis.fetch = async (url) => Response.json(url.startsWith("https://registry.npmjs.org/") ? registry : advisories);
  `);
  const script = path.join(import.meta.dirname, "update-checker.mjs");
  const output = execFileSync(process.execPath, ["--import", file("answers.mjs"), script], {
    cwd: folder,
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: file("summary.md") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(output, "");
  assert.equal(readFileSync(file("package.json"), "utf8"), manifest);
  assert.match(readFileSync(file("summary.md"), "utf8"), /27\.1\.2 .*GHSA-aaaa-bbbb-cccc/);
});
