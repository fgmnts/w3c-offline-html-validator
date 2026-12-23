import * as assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { resolveRuntime } from "../../runtime";
import { PackageInfo, ValidatorStore, compareVersions, pickRelease } from "../../updater";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const root = path.join(__dirname, "..", "..", "..");
const bundled = JSON.parse(fs.readFileSync(path.join(root, "validator", "vnu.json"), "utf8")).version;

function packageInfo(releases: Record<string, string>, integrity = "sha512-x"): PackageInfo {
  const versions = Object.keys(releases).map((version) => [
    version,
    { dist: { tarball: `https://registry.npmjs.org/vnu-jar/-/vnu-jar-${version}.tgz`, integrity } },
  ]);
  return { time: { created: "2015-01-01", ...releases }, versions: Object.fromEntries(versions) };
}

test("compares versions by number", () => {
  assert.ok(compareVersions("26.12.12", "26.12.9") > 0);
  assert.ok(compareVersions("27.1.1", "26.12.31") > 0);
  assert.equal(compareVersions("26.12.9", "26.12.9"), 0);
});

test("picks the newest release that is at least 7 days old", () => {
  const info = packageInfo({
    "26.12.9": "2026-12-09T10:00:00Z",
    "26.12.16": "2026-12-16T11:59:00Z",
    "26.12.17": "2026-12-16T12:01:00Z", // a minute too young
    "26.12.22": "2026-12-22T09:00:00Z",
  });
  assert.equal(pickRelease(info, "26.12.1", NOW)?.version, "26.12.16");
  assert.equal(pickRelease(info, "26.12.16", NOW), undefined);
});

test("skips releases that are deprecated, odd, without checksum or from elsewhere", () => {
  const old = "2026-01-01T00:00:00Z";
  const info = packageInfo({ "26.1.1": old, "26.1.2": old, "26.1.3": old, "26.1.4": old, "26.1.5-beta": old });
  info.versions["26.1.2"].deprecated = "broken";
  info.versions["26.1.3"].dist.integrity = undefined;
  info.versions["26.1.4"].dist.tarball = "https://example.com/vnu.tgz";
  assert.equal(pickRelease(info, "25.1.1", NOW)?.version, "26.1.1");
});

/** Packs a jar like npm does. */
function pack(jar: Buffer): Buffer {
  const entry = (name: string, contents: Buffer) => {
    const header = Buffer.alloc(512);
    header.write(name);
    header.write(contents.length.toString(8).padStart(11, "0"), 124);
    return Buffer.concat([header, contents, Buffer.alloc((512 - (contents.length % 512)) % 512)]);
  };
  return gzipSync(
    Buffer.concat([entry("package/package.json", Buffer.from("{}")), entry("package/build/dist/vnu.jar", jar), Buffer.alloc(1024)]),
    { level: 1 }
  );
}

/** An extension folder that claims to bundle an old version, and a registry that has the real one. */
function setUp(jar: Buffer, integrity?: string) {
  const extension = fs.mkdtempSync(path.join(os.tmpdir(), "extension-"));
  const storage = path.join(extension, "storage");
  fs.mkdirSync(path.join(extension, "validator"));
  fs.writeFileSync(path.join(extension, "validator", "vnu.json"), '{"version":"20.6.30"}');
  const archive = pack(jar);
  const checksum = integrity ?? `sha512-${createHash("sha512").update(archive).digest("base64")}`;
  const info = packageInfo({ [bundled]: "2020-01-01T00:00:00Z" }, checksum);
  const requested: string[] = [];
  const store = new ValidatorStore(extension, storage, async (url) => {
    requested.push(url);
    return url.endsWith(".tgz") ? archive : Buffer.from(JSON.stringify(info));
  });
  return { store, storage, requested };
}

const runtime = resolveRuntime(root, "");

test("installs a release that works, once, and cleans up older ones", async () => {
  const { store, storage, requested } = setUp(fs.readFileSync(path.join(root, "validator", "vnu.jar")));
  fs.mkdirSync(path.join(storage, "21.1.1"), { recursive: true });
  fs.writeFileSync(path.join(storage, "21.1.1", "vnu.jar"), "");
  assert.equal(store.current().version, "21.1.1");

  assert.equal(await store.update(runtime), bundled);
  assert.deepEqual(store.current(), { version: bundled, jar: path.join(storage, bundled, "vnu.jar") });
  store.cleanUp();
  assert.deepEqual(fs.readdirSync(storage), [bundled]);

  assert.equal(await store.update(runtime), undefined);
  assert.equal(requested.filter((url) => url.endsWith(".tgz")).length, 1);
});

test("refuses a wrong checksum and a jar that does not work", async () => {
  for (const [integrity, reason] of [["sha512-wrong", /checksum/], [undefined, /stopped with code/]] as const) {
    const { store, storage } = setUp(Buffer.from("not a jar"), integrity);
    await assert.rejects(store.update(runtime), reason);
    assert.equal(store.current().version, "20.6.30");
    assert.deepEqual(fs.existsSync(storage) ? fs.readdirSync(storage) : [], []);
  }
});
